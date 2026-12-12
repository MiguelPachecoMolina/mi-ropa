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

  // 3. Máscara (alfa) al tamaño de la foto; limpia halos tenues
  const mask = lienzo(RES, RES);
  const mc = mask.getContext('2d');
  const md = mc.createImageData(RES, RES);
  for (let i = 0; i < N; i++) {
    let a = salida[i];
    a = a < 0.08 ? 0 : a > 0.92 ? 1 : (a - 0.08) / 0.84;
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
