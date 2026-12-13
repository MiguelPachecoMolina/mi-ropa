// Quita el fondo de la foto de una prenda, todo dentro del celular (sin servidores).
// Modelo ISNet (versión "small" de IMG.LY, ~44 MB) corriendo con ONNX Runtime Web.
// El resultado es la prenda recortada, centrada en un cuadro transparente, en WebP.
import * as ort from './ort/ort.wasm.min.mjs';
import webpFactory from './webp/webp_enc.js';

const BASE = new URL('./', import.meta.url);
const MODELO = new URL('../models/isnet-small.onnx', import.meta.url).href;
const CACHE = 'mi-ropa-modelos-v1';
const RES = 1024;     // el modelo trabaja a 1024×1024
const SALIDA = 900;   // tamaño final del cuadro guardado

ort.env.wasm.wasmPaths = new URL('./ort/', BASE).href;
ort.env.wasm.numThreads = 1;        // GitHub Pages no permite hilos en Safari
ort.env.wasm.proxy = false;

let sesion = null;
let webp = null;

async function bajarModelo(progreso) {
  const cache = 'caches' in self ? await caches.open(CACHE) : null;
  let res = cache && (await cache.match(MODELO));
  if (res) return new Uint8Array(await res.arrayBuffer());
  res = await fetch(MODELO);
  if (!res.ok) throw new Error('No pude bajar el modelo (' + res.status + ')');
  const total = +res.headers.get('content-length') || 44342436;
  const lector = res.body.getReader();
  const datos = new Uint8Array(total);
  let n = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    if (n + value.length > datos.length) throw new Error('Modelo incompleto');
    datos.set(value, n);
    n += value.length;
    progreso && progreso('descarga', n / total);
  }
  const final = n === datos.length ? datos : datos.slice(0, n);
  if (cache) {
    try { await cache.put(MODELO, new Response(final, { headers: { 'content-type': 'application/octet-stream' } })); } catch (e) { /* sin espacio: se baja otra vez la próxima */ }
  }
  return final;
}

export async function modeloListo() {
  if (!('caches' in self)) return false;
  const c = await caches.open(CACHE);
  return !!(await c.match(MODELO));
}

async function prepararSesion(progreso) {
  if (sesion) return sesion;
  const bytes = await bajarModelo(progreso);
  progreso && progreso('cargando', 1);
  sesion = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return sesion;
}

async function cargarImagen(fuente) {
  if (fuente instanceof Blob) {
    const url = URL.createObjectURL(fuente);
    try { return await imgDe(url); } finally { URL.revokeObjectURL(url); }
  }
  return imgDe(fuente, true);
}
function imgDe(src, cors) {
  return new Promise((ok, mal) => {
    const i = new Image();
    if (cors) i.crossOrigin = 'anonymous';
    i.onload = () => ok(i);
    i.onerror = () => mal(new Error('No pude leer la foto'));
    i.src = src;
  });
}

function lienzo(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function aWebp(canvas, calidad) {
  if (!webp) webp = webpFactory({ noInitialRun: true, locateFile: (f) => new URL('./webp/' + f, BASE).href });
  const mod = await webp;
  const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const opciones = {
    quality: calidad, target_size: 0, target_PSNR: 0, method: 4, sns_strength: 50, filter_strength: 60,
    filter_sharpness: 0, filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0,
    preprocessing: 0, autofilter: 0, partition_limit: 0, alpha_compression: 1, alpha_filtering: 1,
    alpha_quality: 90, lossless: 0, exact: 0, image_hint: 0, emulate_jpeg_size: 0, thread_level: 0,
    low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0,
  };
  const out = mod.encode(img.data, img.width, img.height, opciones);
  if (!out) throw new Error('No pude convertir la foto');
  return new Blob([out], { type: 'image/webp' });
}

// Devuelve un Uint8Array (1 = no es fondo) si la orilla de la foto es de un
// color parejo, o null si el fondo es variado (ahí solo manda el modelo).
function fondoLiso(px, cola) {
  const N = RES * RES, TOL = 12;
  const orilla = [];
  for (let x = 0; x < RES; x += 2) orilla.push(x, (RES - 1) * RES + x);
  for (let y = 0; y < RES; y += 2) orilla.push(y * RES, y * RES + RES - 1);
  const med = [0, 1, 2].map((c) => {
    const v = orilla.map((i) => px[i * 4 + c]).sort((p, q) => p - q);
    return v[v.length >> 1];
  });
  const lejos = (i) => Math.max(Math.abs(px[i * 4] - med[0]), Math.abs(px[i * 4 + 1] - med[1]), Math.abs(px[i * 4 + 2] - med[2]));
  const parejos = orilla.filter((i) => lejos(i) <= TOL).length / orilla.length;
  if (parejos < 0.8) return null;
  const res = new Uint8Array(N).fill(1);
  let ini = 0, tope = 0;
  const meter = (i) => { if (res[i] && lejos(i) <= TOL) { res[i] = 0; cola[tope++] = i; } };
  for (let x = 0; x < RES; x++) { meter(x); meter((RES - 1) * RES + x); }
  for (let y = 0; y < RES; y++) { meter(y * RES); meter(y * RES + RES - 1); }
  while (ini < tope) {
    const i = cola[ini++], x = i % RES;
    if (x > 0) meter(i - 1);
    if (x < RES - 1) meter(i + 1);
    if (i >= RES) meter(i - RES);
    if (i < N - RES) meter(i + RES);
  }
  // Apertura (encoge y vuelve a crecer 4 px): borra rayas y bordes delgados
  // del fondo que no son prenda, sin perder la forma de la prenda.
  return crecer(crecer(res, 4, 0), 4, 1);
}

// Cuadro (2r+1)×(2r+1): con valor 0 encoge la máscara, con valor 1 la crece.
function crecer(m, r, valor) {
  const N = RES * RES, tmp = new Uint8Array(N), out = new Uint8Array(N);
  for (const [src, dst, horizontal] of [[m, tmp, true], [tmp, out, false]]) {
    for (let a = 0; a < RES; a++) {
      let cuenta = 0;
      const at = (b) => (horizontal ? a * RES + b : b * RES + a);
      for (let b = 0; b < r && b < RES; b++) if (src[at(b)] === valor) cuenta++;
      for (let b = 0; b < RES; b++) {
        if (b + r < RES && src[at(b + r)] === valor) cuenta++;
        if (b - r - 1 >= 0 && src[at(b - r - 1)] === valor) cuenta--;
        dst[at(b)] = cuenta > 0 ? valor : 1 - valor;
      }
    }
  }
  return out;
}

/**
 * fuente: Blob/File de la foto o URL (firmada) de una foto ya guardada.
 * progreso(etapa, 0..1): 'descarga' | 'cargando' | 'procesando'
 * Devuelve { blob, url } con la prenda recortada en WebP transparente.
 */
export async function quitarFondo(fuente, progreso) {
  const s = await prepararSesion(progreso);
  progreso && progreso('procesando', 0);
  const img = await cargarImagen(fuente);

  // 1. Foto original, máximo 1600 px
  const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k);
  const orig = lienzo(W, H);
  orig.getContext('2d').drawImage(img, 0, 0, W, H);

  // 2. Entrada del modelo: 1024×1024, (valor - 128) / 256, canales separados
  const chico = lienzo(RES, RES);
  const cc = chico.getContext('2d', { willReadFrequently: true });
  cc.drawImage(orig, 0, 0, RES, RES);
  const px = cc.getImageData(0, 0, RES, RES).data;
  const N = RES * RES;
  const entrada = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) {
    entrada[i] = (px[i * 4] - 128) / 256;
    entrada[i + N] = (px[i * 4 + 1] - 128) / 256;
    entrada[i + 2 * N] = (px[i * 4 + 2] - 128) / 256;
  }
  await new Promise((r) => setTimeout(r, 30)); // deja que se pinte el aviso
  const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', entrada, [1, 3, RES, RES]) });
  const salida = res[s.outputNames[0]].data;
  progreso && progreso('procesando', 0.7);

  // 3. Máscara (alfa). La prenda tiene que quedar sólida: en ropa clara o con
  //    estampados deslavados el modelo a veces duda y deja manchas medio
  //    transparentes. Todo lo que no se conecta con la orilla de la foto se
  //    considera prenda (alfa completo); solo el borde exterior queda suave.
  const umbral = 0.5;
  const cola = new Int32Array(N);

  // 3·0. Fondo liso (foto de producto, pared, sábana): si casi toda la orilla
  //      es del mismo color, todo lo que se conecta con la orilla y tiene ese
  //      color es fondo. Esto rescata prendas del mismo tono que el fondo
  //      (playera blanca sobre blanco) que el modelo a veces se salta.
  const porColor = fondoLiso(px, cola);
  // 3a. Pedazos de "prenda" (alfa ≥ 0.5) conectados entre sí. Se quedan el más
  //     grande y los que midan al menos 10 % de él (p. ej. un par de calcetas);
  //     las manchitas sueltas del fondo se descartan.
  const etiqueta = new Int32Array(N);
  const tamaños = [0];
  const esPrenda = (i) => salida[i] >= umbral || (porColor !== null && porColor[i] === 1);
  for (let i0 = 0; i0 < N; i0++) {
    if (etiqueta[i0] || !esPrenda(i0)) continue;
    const id = tamaños.length;
    let ini = 0, tope = 0;
    etiqueta[i0] = id; cola[tope++] = i0;
    while (ini < tope) {
      const i = cola[ini++], x = i % RES;
      for (const j of [x > 0 ? i - 1 : -1, x < RES - 1 ? i + 1 : -1, i - RES, i + RES]) {
        if (j >= 0 && j < N && !etiqueta[j] && esPrenda(j)) { etiqueta[j] = id; cola[tope++] = j; }
      }
    }
    tamaños.push(tope);
  }
  const mayor = Math.max(0, ...tamaños.slice(1));
  const queda = tamaños.map((t, k) => k > 0 && t >= mayor * 0.1);
  const prenda = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (queda[etiqueta[i]]) prenda[i] = 1;

  // 3b. Rellena huecos: lo que no se conecta con la orilla de la foto es prenda.
  const fuera = new Uint8Array(N);
  {
    let ini = 0, tope = 0;
    const meter = (i) => { if (!fuera[i] && !prenda[i]) { fuera[i] = 1; cola[tope++] = i; } };
    for (let x = 0; x < RES; x++) { meter(x); meter((RES - 1) * RES + x); }
    for (let y = 0; y < RES; y++) { meter(y * RES); meter(y * RES + RES - 1); }
    while (ini < tope) {
      const i = cola[ini++], x = i % RES;
      if (x > 0) meter(i - 1);
      if (x < RES - 1) meter(i + 1);
      if (i >= RES) meter(i - RES);
      if (i < N - RES) meter(i + RES);
    }
  }

  // 3c. Borde suave solo a 2 px de la prenda.
  const cerca = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!fuera[i]) continue;
    const x = i % RES, y = (i / RES) | 0;
    search: for (let dy = -2; dy <= 2; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= RES) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < RES && !fuera[yy * RES + xx]) { cerca[i] = 1; break search; }
      }
    }
  }
  const mask = lienzo(RES, RES);
  const mc = mask.getContext('2d');
  const md = mc.createImageData(RES, RES);
  for (let i = 0; i < N; i++) {
    let a = 1;
    if (fuera[i]) {
      if (!cerca[i]) { md.data[i * 4 + 3] = 0; continue; }
      const v = salida[i];                    // borde suave: 0.15 → 0, 0.5 → 1
      a = v < 0.15 ? 0 : Math.min(1, (v - 0.15) / 0.35);
    }
    md.data[i * 4 + 3] = Math.round(a * 255);
  }
  mc.putImageData(md, 0, 0);
  const oc = orig.getContext('2d', { willReadFrequently: true });
  oc.globalCompositeOperation = 'destination-in';
  oc.drawImage(mask, 0, 0, W, H);
  oc.globalCompositeOperation = 'source-over';

  // 4. Recorte a lo que sí es prenda
  const datos = oc.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1, cuenta = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (datos[(y * W + x) * 4 + 3] > 40) {
        cuenta++;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (cuenta < W * H * 0.02) throw new Error('No encontré la prenda en la foto');

  // 5. Centrada en un cuadro transparente con aire alrededor
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const margen = 0.08 * SALIDA;
  const esc = Math.min((SALIDA - 2 * margen) / bw, (SALIDA - 2 * margen) / bh);
  const dw = bw * esc, dh = bh * esc;
  const fin = lienzo(SALIDA, SALIDA);
  const fc = fin.getContext('2d', { willReadFrequently: true });
  fc.imageSmoothingQuality = 'high';
  fc.drawImage(orig, x0, y0, bw, bh, (SALIDA - dw) / 2, (SALIDA - dh) / 2, dw, dh);
  progreso && progreso('procesando', 0.9);

  let blob = null;
  for (const q of [82, 70, 55]) {
    blob = await aWebp(fin, q);
    if (blob.size < 950 * 1024) break;
  }
  progreso && progreso('procesando', 1);
  return { blob, url: URL.createObjectURL(blob) };
}
