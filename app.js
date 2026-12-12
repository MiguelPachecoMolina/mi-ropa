/* Mi Ropa · v1
   Una sola página: Mi ropa, Agregar, Empacar y Lavar.
   Datos y fotos en Supabase (tablas prendas / tipos_prenda, bucket fotos-prendas). */
'use strict';

const BUCKET = 'fotos-prendas';
const LUGARES = [['cdmx', 'CDMX'], ['edomex', 'Edo Mex'], ['mochila', 'Mochila'], ['prestada', 'Prestada'], ['perdida', 'Perdida']];
const L = Object.fromEntries(LUGARES);
const CASAS = ['cdmx', 'edomex'];
const ESTADOS = [['limpia', 'Limpia'], ['usada', 'Usada'], ['sucia', 'Sucia'], ['lavando', 'Lavando']];
const E = Object.fromEntries(ESTADOS);
const ESTILOS = ['deportivo', 'casual', 'business casual', 'aesthetic'];
const CLIMAS = [['frio', 'Frío'], ['templado', 'Templado'], ['calor', 'Calor']];
const DIAS_PRESTADA = 14;

const S = {
  sb: null, user: null, tipos: [], prendas: [], urls: {},
  view: 'ropa',
  aqui: localStorage.getItem('aqui') || 'cdmx',
  f: { lugar: null, estado: '', tipo: '', q: '' },
  sel: new Set(),
  dest: null,
  sheet: null,           // { id, mode }
  add: null,
  quick: localStorage.getItem('quick') === '1',
  autoFondo: localStorage.getItem('autoFondo') !== '0',
  added: 0,
  busy: false,
  modo: localStorage.getItem('modo') === 'perchero' ? 'perchero' : 'grid',
};
S.f.lugar = S.aqui;

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const otra = (c) => (c === 'cdmx' ? 'edomex' : 'cdmx');
const tipo = (clave) => S.tipos.find((t) => t.clave === clave) || { clave, nombre: clave, usos_antes_de_lavar: 1 };
const maxUsos = (p) => p.usos_max || tipo(p.tipo).usos_antes_de_lavar;
const titulo = (p) => p.nombre || tipo(p.tipo).nombre;
const dias = (iso) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
const byId = (id) => S.prendas.find((p) => p.id === id);
const foto = (p) => (S.urls[p.foto_path] ? S.urls[p.foto_path].u : '');
const fotoAtras = (p) => (p.foto_atras_path && S.urls[p.foto_atras_path] ? S.urls[p.foto_atras_path].u : '');
const LADO = { frente: 'foto_path', atras: 'foto_atras_path' };
const fecha = (iso) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });

function lugarTexto(p) {
  if (p.lugar === 'mochila') return `Mochila → ${L[p.destino] || '?'}`;
  if (p.lugar === 'prestada') return `Prestada a ${p.prestada_a}`;
  return L[p.lugar];
}

let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, ms);
}

function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.error)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión. Revisa tu internet.';
  if (/JWT|session/i.test(m)) return 'Tu sesión venció. Vuelve a entrar.';
  if (/exceeded the maximum allowed size|Payload too large/i.test(m)) return 'La foto pesa demasiado.';
  return 'Algo falló: ' + m;
}

/* ---------- arranque ---------- */
function cfg() {
  const c = window.APP_CONFIG || {};
  return {
    url: (c.SUPABASE_URL || localStorage.getItem('sb_url') || '').trim().replace(/\/(rest\/v1\/?)?$/, '').replace(/\/+$/, ''),
    key: (c.SUPABASE_KEY || localStorage.getItem('sb_key') || '').trim(),
  };
}

async function boot() {
  const { url, key } = cfg();
  if (!url || !key) return renderSetup();
  S.sb = supabase.createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  S.sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT') { S.user = null; cerrarHoja(); renderLogin(); }
  });
  const { data } = await S.sb.auth.getSession();
  if (!data.session) return renderLogin();
  S.user = data.session.user;
  await cargar();
}

async function cargar(silencioso) {
  try {
    const [t, p] = await Promise.all([
      S.sb.from('tipos_prenda').select('*').order('orden'),
      S.sb.from('prendas').select('*').order('creado_en', { ascending: false }),
    ]);
    if (t.error) throw t.error;
    if (p.error) throw p.error;
    S.tipos = t.data;
    S.prendas = p.data;
    if (S.atrasOk === undefined) {
      const r = await S.sb.from('prendas').select('foto_atras_path').limit(1);
      S.atrasOk = !r.error;
    }
    await firmar(S.prendas.flatMap((x) => [x.foto_path, x.foto_atras_path]));
    render();
  } catch (e) {
    if (!silencioso) {
      $('#app').innerHTML = `<div class="center"><p>${esc(errMsg(e))}</p><button class="btn" data-a="reintentar">Reintentar</button></div>`;
    }
  }
}

async function firmar(paths) {
  const ahora = Date.now();
  const faltan = [...new Set(paths)].filter((p) => p && !(S.urls[p] && S.urls[p].exp > ahora + 5 * 60000));
  for (let i = 0; i < faltan.length; i += 100) {
    const lote = faltan.slice(i, i + 100);
    const { data, error } = await S.sb.storage.from(BUCKET).createSignedUrls(lote, 6 * 3600);
    if (error) { console.warn(error); continue; }
    data.forEach((d) => { if (d.signedUrl) S.urls[d.path] = { u: d.signedUrl, exp: ahora + 6 * 3600 * 1000 }; });
  }
}

/* ---------- pantallas sin sesión ---------- */
function renderSetup() {
  $('#app').innerHTML = `
  <div class="login">
    ${titulo1('Mi ropa', 'bienvenido')}
    <p class="muted">Falta conectar la app con tu proyecto de Supabase. Copia estos dos datos de Supabase › Project Settings › API Keys.</p>
    <label class="field">Project URL</label>
    <input id="s-url" placeholder="https://xxxx.supabase.co" autocapitalize="off" autocorrect="off">
    <label class="field">Publishable key</label>
    <input id="s-key" placeholder="sb_publishable_…" autocapitalize="off" autocorrect="off">
    <button class="btn" data-a="setup">Guardar</button>
    <p class="muted small">Nunca pegues aquí la secret key.</p>
  </div>`;
}

function renderLogin() {
  $('#app').innerHTML = `
  <form class="login" id="login">
    ${titulo1('Mi ropa', 'tu estilo')}
    <p class="muted">Entra con el correo y la contraseña de tu usuario de Supabase.</p>
    <label class="field">Correo</label>
    <input id="l-mail" type="email" autocomplete="username" autocapitalize="off" required>
    <label class="field">Contraseña</label>
    <input id="l-pass" type="password" autocomplete="current-password" required>
    <button class="btn" type="submit">Entrar</button>
    <div class="err" id="l-err"></div>
  </form>`;
  $('#login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector('button');
    btn.disabled = true;
    $('#l-err').textContent = '';
    const { data, error } = await S.sb.auth.signInWithPassword({ email: $('#l-mail').value.trim(), password: $('#l-pass').value });
    btn.disabled = false;
    if (error) { $('#l-err').textContent = errMsg(error); return; }
    S.user = data.user;
    $('#app').innerHTML = '<div class="center muted">Cargando tu ropa…</div>';
    await cargar();
  });
}

/* ---------- estructura general ---------- */
const ICON = {
  ropa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M8 3 4 6l2 4 2-1v12h8V9l2 1 2-4-4-3c-1 2-2.5 3-4 3S9 5 8 3z"/></svg>',
  outfit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="12" width="16" height="9" rx="2"/></svg>',
  agregar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  empacar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0v12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2M9 14h6"/></svg>',
  lavar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="3" width="16" height="18" rx="3"/><circle cx="12" cy="13" r="4.5"/><path d="M7 6.5h2"/></svg>',
  perchero: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7a2 2 0 1 1 2-2M12 7v1l9 6H3l9-6"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></svg>',
  mas: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  azar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h3c5 0 7 10 12 10h3M3 17h3c2 0 3.5-1.6 4.7-3.6M13.3 9.6C14.5 7.6 16 7 18 7h3M18 4l3 3-3 3M18 14l3 3-3 3"/></svg>',
  lupa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
  filtro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  camara: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};
const SWASH = '<svg viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true"><path d="M2 10 Q90 2 198 4" stroke="currentColor" stroke-width="3.5" fill="none" stroke-linecap="round"/></svg>';
const BRUSH = { ropa: 'tu estilo', perchero: 'desliza', outfit: 'daily fit', agregar: 'new drop', empacar: 'on the go', lavar: 'fresh' };

function oscuro() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}
function titulo1(t, brocha) {
  return `<div class="ttl"><h1>${t}</h1>${brocha ? `<span class="brush" aria-hidden="true">${brocha}${SWASH}</span>` : ''}</div>`;
}

function render() {
  if (!S.user) return;
  const vistas = { ropa: vRopa, outfit: vOutfit, agregar: vAgregar, empacar: vEmpacar, lavar: vLavar };
  const tabs = [['ropa', 'Clóset'], ['outfit', 'Outfit'], ['agregar', 'Agregar'], ['empacar', 'Empacar'], ['lavar', 'Lavar']];
  $('#app').innerHTML = vistas[S.view]() + `
  <nav class="tabs">${tabs.map(([v, t]) => `<button data-a="nav" data-v="${v}" class="${S.view === v ? 'on' : ''}">${ICON[v]}${t}</button>`).join('')}</nav>`;
  if (S.view === 'ropa' && S.modo === 'perchero') initRack();
  if (S.view === 'outfit') initStrips();
  if (S.sheet) renderSheet();
}

function segAqui() {
  return `<div class="seg">${CASAS.map((c) => `<button data-a="aqui" data-v="${c}" class="${S.aqui === c ? 'on' : ''}">${L[c]}</button>`).join('')}</div>`;
}

function header(t, brocha) {
  return `<header class="top"><div class="brand">Mi Ropa<small>Clóset personal</small></div>
  <div class="tr">${segAqui()}<button class="iconbtn" data-a="tema" aria-label="Cambiar a modo ${oscuro() ? 'claro' : 'negro'}">${oscuro() ? ICON.sun : ICON.moon}</button><button class="iconbtn" data-a="menu" aria-label="Opciones">${ICON.mas}</button></div></header>
  ${titulo1(t, brocha)}`;
}

function estadoTxt(p) {
  return E[p.estado] + (p.estado === 'usada' ? ` ${p.usos_actuales}/${maxUsos(p)}` : '');
}

function tarjeta(p, opts = {}) {
  const url = foto(p);
  return `<button class="card ${opts.sel ? 'sel' : ''}" data-a="${opts.a || 'open'}" data-id="${p.id}">
    ${url ? `<img class="ph" src="${esc(url)}" loading="lazy" alt="">` : '<div class="ph"></div>'}
    <span class="dot"><i class="bg-${p.estado}"></i>${estadoTxt(p)}</span>
    ${p.foto_atras_path ? '<span class="flipb" title="Tiene foto de atrás">↻</span>' : ''}
    ${opts.check ? `<span class="check">${opts.sel ? '✓' : ''}</span>` : ''}
    <div class="cap"><div class="t">${esc(titulo(p))}</div><div class="muted">${esc(opts.sub ?? lugarTexto(p))}</div></div>
  </button>`;
}

function fila(p, accion, texto, sub) {
  const url = foto(p);
  return `<button class="item" data-a="${accion}" data-id="${p.id}">
    ${url ? `<img src="${esc(url)}" loading="lazy" alt="">` : '<img alt="">'}
    <div class="txt"><div class="t">${esc(titulo(p))}</div><div class="muted small">${esc(sub ?? (tipo(p.tipo).nombre + ' · ' + E[p.estado]))}</div></div>
    <span class="go">${texto}</span>
  </button>`;
}

/* ---------- Mi ropa ---------- */
function filtrar(sinLugar) {
  const f = S.f;
  const q = f.q.trim().toLowerCase();
  return S.prendas.filter((p) =>
    (sinLugar || f.lugar === 'todas' || p.lugar === f.lugar) &&
    (!f.estado || p.estado === f.estado) &&
    (!f.tipo || p.tipo === f.tipo) &&
    (!q || [p.nombre, p.color, p.notas, tipo(p.tipo).nombre, p.prestada_a].some((x) => x && x.toLowerCase().includes(q))));
}
// Filtros extra activos (el lugar de siempre es "donde estoy", no cuenta).
const nFiltros = () => (S.f.lugar !== S.aqui ? 1 : 0) + (S.f.estado ? 1 : 0) + (S.f.tipo ? 1 : 0);

function vRopa() {
  const f = S.f;
  const lista = filtrar();
  const n = nFiltros();
  const avisos = S.prendas
    .filter((p) => p.lugar === 'prestada' && dias(p.lugar_desde) > DIAS_PRESTADA)
    .map((p) => `<button class="aviso" data-a="open" data-id="${p.id}"><i class="bg-usada"></i><span><b>${esc(prestadaA(p))}</b> tiene tu ${esc(titulo(p).toLowerCase())} · ${dias(p.lugar_desde)} días</span></button>`)
    .join('');
  const resumen = [
    f.lugar === 'todas' ? 'En todos lados' : `En ${L[f.lugar]}`,
    f.estado && ESTADOS.find(([v]) => v === f.estado)[1],
    f.tipo && tipo(f.tipo).nombre,
  ].filter(Boolean).join(' · ');

  const barra = `<div class="toolbar">
    <label class="buscar">${ICON.lupa}<input id="f-q" type="search" placeholder="Buscar" value="${esc(f.q)}" autocomplete="off"></label>
    <button class="tbtn ${n ? 'on' : ''}" data-a="filtros" aria-label="Filtros">${ICON.filtro}${n ? `<b>${n}</b>` : ''}</button>
    <button class="tbtn" data-a="modo" data-v="${S.modo === 'perchero' ? 'grid' : 'perchero'}" aria-label="${S.modo === 'perchero' ? 'Ver en cuadrícula' : 'Ver en perchero'}">${S.modo === 'perchero' ? ICON.grid : ICON.perchero}</button>
  </div>`;

  const cuerpo = !lista.length
    ? `<div class="empty">${S.prendas.length ? `Nada con estos filtros.<br><br><button class="chip" data-a="flimpiar">Quitar filtros</button>` : 'Aún no registras ropa.<br><br><button class="btn" data-a="nav" data-v="agregar">Agregar mi primera prenda</button>'}</div>`
    : S.modo === 'perchero' ? perchero(lista)
    : `<div class="grid">${lista.map((p, i) => tarjeta(p, CASAS.includes(f.lugar) ? { sub: tipo(p.tipo).nombre } : {}).replace('class="card ', `style="animation-delay:${Math.min(i, 12) * 40}ms" class="card `)).join('')}</div>`;

  return header('Mi clóset', BRUSH[S.modo === 'perchero' ? 'perchero' : 'ropa']) + `
  <div class="kicker"><span>${esc(resumen)}</span><span>${lista.length} prenda${lista.length === 1 ? '' : 's'}</span></div>
  ${avisos}${barra}${cuerpo}`;
}

function hojaFiltros() {
  const f = S.f;
  const cuenta = (l) => (l === 'todas' ? S.prendas.length : S.prendas.filter((p) => p.lugar === l).length);
  const lugares = [['todas', 'Todas'], ...LUGARES].filter(([v]) => v === 'todas' || CASAS.includes(v) || cuenta(v) || f.lugar === v);
  const tiposUsados = S.tipos.filter((t) => S.prendas.some((p) => p.tipo === t.clave));
  const total = filtrar().length;
  return `<h3>Filtros</h3>
  <div class="block"><div class="lbl">Dónde</div><div class="chips wrapchips">${lugares.map(([v, t]) => `<button class="chip ${f.lugar === v ? 'on' : ''}" data-a="flugar" data-v="${v}">${t} <b>${cuenta(v)}</b></button>`).join('')}</div></div>
  <div class="block"><div class="lbl">Cómo está</div><div class="chips wrapchips"><button class="chip ${!f.estado ? 'on' : ''}" data-a="festado" data-v="">Todas</button>${ESTADOS.map(([v, t]) => `<button class="chip ${f.estado === v ? 'on' : ''}" data-a="festado" data-v="${v}">${t}</button>`).join('')}</div></div>
  <div class="block"><div class="lbl">Tipo</div><div class="chips wrapchips"><button class="chip ${!f.tipo ? 'on' : ''}" data-a="ftipo" data-v="">Todos</button>${tiposUsados.map((t) => `<button class="chip ${f.tipo === t.clave ? 'on' : ''}" data-a="ftipo" data-v="${t.clave}">${esc(t.nombre)}</button>`).join('')}</div></div>
  <div class="btngrid" style="margin-top:18px"><button class="btn sec" data-a="flimpiar">Limpiar</button><button class="btn" data-a="cerrar">Ver ${total} prenda${total === 1 ? '' : 's'}</button></div>`;
}

/* ---------- Perchero: tu ropa colgada, se balancea al deslizar ---------- */
const GANCHO = '<svg class="hook" viewBox="0 0 150 62" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M75 30 Q75 18 84 15 Q94 12 92 2"/><path d="M75 30 L12 56 Q6 60 14 60 H136 Q144 60 138 56 L75 30"/></svg>';

function perchero(lista) {
  return `<div class="rackwrap"><div class="rail"></div>
    <div class="rack" id="rack">${lista.map((p) => {
      const url = foto(p);
      return `<button class="hang" data-a="open" data-id="${p.id}" aria-label="${esc(titulo(p))}"><span class="sw">${GANCHO}${url ? `<img src="${esc(url)}" loading="lazy" alt="">` : '<span class="noimg"></span>'}</span></button>`;
    }).join('')}</div><div class="floor"></div></div>
  <div class="rinfo" id="rinfo"></div>
  <div class="rnav"><button class="round" data-a="rpaso" data-v="-1" aria-label="Anterior">‹</button><span class="count" id="rcount"></span><button class="round" data-a="rpaso" data-v="1" aria-label="Siguiente">›</button></div>`;
}

function initRack() {
  const r = $('#rack');
  if (!r || !r.children.length) return;
  const hs = [...r.children];
  const w = hs[0].offsetWidth;
  let last = r.scrollLeft, vel = 0, cur = -1, raf = 0;
  const frame = () => {
    raf = 0;
    if (!r.isConnected) return;
    const mid = r.scrollLeft + r.clientWidth / 2;
    vel = vel * 0.85 + (r.scrollLeft - last) * 0.15;
    last = r.scrollLeft;
    const giro = Math.max(-14, Math.min(14, -vel * 1.6));
    hs.forEach((h) => {
      const d = Math.min(Math.abs((h.offsetLeft + w / 2 - mid) / w), 2);
      h.style.transform = `scale(${1 - d * 0.2}) translateY(${d * 14}px)`;
      h.style.opacity = 1 - d * 0.35;
      h.firstElementChild.style.transform = `rotate(${giro * (1 - d * 0.3)}deg)`;
    });
    const i = Math.max(0, Math.min(hs.length - 1, Math.round(r.scrollLeft / w)));
    if (i !== cur) {
      cur = i;
      const p = byId(hs[i].dataset.id);
      if (p) {
        $('#rinfo').innerHTML = `<div class="n">${esc(titulo(p))}</div><div class="m"><span class="pill"><i class="bg-${p.estado}"></i>${estadoTxt(p)}</span><span>${esc(lugarTexto(p))}</span></div>`;
        $('#rcount').textContent = `${i + 1} / ${hs.length}`;
      }
    }
    if (Math.abs(vel) > 0.05) raf = requestAnimationFrame(frame);
  };
  r.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(frame); }, { passive: true });
  r._paso = (n) => r.scrollBy({ left: n * w, behavior: 'smooth' });
  if (S.rackPos) r.scrollLeft = S.rackPos;
  r.addEventListener('scroll', () => { S.rackPos = r.scrollLeft; }, { passive: true });
  frame();
}

/* ---------- Outfit de hoy ---------- */
const GRUPOS = [
  ['Arriba', ['playera', 'camisa', 'sudadera', 'chamarra', 'ropa_deporte']],
  ['Abajo', ['pantalon', 'jeans', 'short']],
  ['Calzado', ['tenis', 'zapatos']],
];

function vOutfit() {
  const disp = S.prendas.filter((p) => p.lugar === S.aqui && (p.estado === 'limpia' || p.estado === 'usada'));
  const filas = GRUPOS.map(([t, tipos], r) => {
    const xs = disp.filter((p) => tipos.includes(p.tipo));
    return `<div class="orow"><div class="olbl"><span>${t}</span><span id="ol${r}"></span></div>
      ${xs.length ? `<div class="strip" data-row="${r}">${xs.map((p) => {
        const url = foto(p);
        return `<button class="tile" data-a="otile" data-id="${p.id}" aria-label="${esc(titulo(p))}">${url ? `<img src="${esc(url)}" loading="lazy" alt="">` : '<span class="noimg"></span>'}</button>`;
      }).join('')}</div>` : `<p class="sub">No hay ${t.toLowerCase()} limpio en ${L[S.aqui]}.</p>`}</div>`;
  }).join('');
  return header('Outfit de hoy', BRUSH.outfit) + `
  <div class="kicker"><span>Ropa limpia en ${L[S.aqui]}</span><span>Desliza cada fila</span></div>
  ${filas}
  <div class="octa"><button class="btn sec alt" data-a="oazar" aria-label="Sorpréndeme">${ICON.azar}</button>
    <button class="btn" data-a="ousar" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Guardando…' : 'Usar este outfit hoy'}</button></div>
  <p class="center small muted" style="padding:14px 20px 0"><span class="sig">Upgrade your style</span></p>`;
}

function initStrips() {
  S.outfit = S.outfit || {};
  document.querySelectorAll('.strip').forEach((s) => {
    const ts = [...s.children];
    const paso = () => ts[0].offsetWidth + 10;
    const upd = () => {
      if (!s.isConnected) return;
      const i = Math.max(0, Math.min(ts.length - 1, Math.round(s.scrollLeft / paso())));
      ts.forEach((t, j) => t.classList.toggle('on', j === i));
      const p = byId(ts[i].dataset.id);
      S.outfit[s.dataset.row] = p.id;
      $('#ol' + s.dataset.row).textContent = titulo(p);
    };
    const prev = ts.findIndex((t) => t.dataset.id === S.outfit[s.dataset.row]);
    if (prev > 0) s.scrollLeft = prev * paso();
    let raf = 0;
    s.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; upd(); }); }, { passive: true });
    upd();
  });
}

function prestadaA(p) {
  return p.prestada_a || 'Alguien';
}

/* ---------- Agregar ---------- */
function nuevoSlot() {
  return { blob: null, preview: '', ext: 'jpg', orig: null, origPrev: '', sinFondo: null, fondo: '', job: 0 };
}
const slotDe = (lado) => (lado === 'atras' ? S.add.atras : S.add);

// Botones "Sin fondo / Original" debajo de cada foto de Agregar
function chipsFoto(sl, lado) {
  if (!sl.orig) return '';
  const proc = sl.fondo === 'procesando';
  return `<div class="chips" style="justify-content:center;padding-top:0">
    ${sl.sinFondo ? `<button class="chip ${sl.ext === 'webp' ? 'on' : ''}" data-a="aver" data-lado="${lado}" data-v="webp">✨ Sin fondo</button>` : ''}
    <button class="chip ${sl.ext === 'jpg' ? 'on' : ''}" data-a="aver" data-lado="${lado}" data-v="jpg">Original</button>
    ${!sl.sinFondo && !proc ? `<button class="chip" data-a="afondo" data-lado="${lado}">✨ Quitar fondo</button>` : ''}
    ${lado === 'atras' && !proc ? '<button class="chip" data-a="aquitarAtras">Quitar</button>' : ''}
  </div>`;
}

function nuevoAdd(prev) {
  return {
    blob: null, preview: '', ext: 'jpg', orig: null, origPrev: '', sinFondo: null, fondo: '', job: 0,
    atras: nuevoSlot(),
    tipo: prev ? prev.tipo : '',
    lugar: prev ? prev.lugar : S.aqui,
    estado: prev ? prev.estado : 'limpia',
    nombre: '', color: '', notas: '', estilos: [], clima: [],
  };
}

function vAgregar() {
  if (!S.add) S.add = nuevoAdd();
  const a = S.add;
  const procesando = a.fondo === 'procesando';
  const listo = a.blob && a.tipo && a.lugar && !procesando && a.atras.fondo !== 'procesando';
  const b = a.atras;
  return header('Agregar', BRUSH.agregar) + `
  <label class="photo-pick ${procesando ? 'busy' : ''}">
    ${a.preview ? `<img src="${a.preview}" alt="">` : `<div class="center"><div class="big">${ICON.camara}</div><div><b>Tomar foto</b></div><div class="muted small">o elegir de tus fotos</div></div>`}
    ${procesando ? `<div class="fondo-msg"><span class="spin"></span><span id="fondo-prog">Quitando el fondo…</span></div>` : ''}
    <input type="file" id="a-foto" accept="image/*" ${procesando ? 'disabled' : ''}>
  </label>
  ${chipsFoto(a, 'frente')}
  ${S.atrasOk && a.orig ? `
  <label class="photo-pick atras-pick ${b.fondo === 'procesando' ? 'busy' : ''}">
    ${b.preview ? `<img src="${b.preview}" alt="">` : `<div class="center small"><div style="font-size:26px">↻</div><b>Foto de atrás</b><div class="muted">opcional, si tiene diseño atrás</div></div>`}
    ${b.fondo === 'procesando' ? `<div class="fondo-msg"><span class="spin"></span><span id="fondo-prog-atras">Quitando el fondo…</span></div>` : ''}
    <input type="file" id="a-foto-atras" accept="image/*" ${b.fondo === 'procesando' ? 'disabled' : ''}>
  </label>
  ${chipsFoto(b, 'atras')}` : ''}
  <div class="wrap" style="padding-top:0;padding-bottom:0">
    <label class="row" style="justify-content:flex-start;gap:10px;margin:0">
      <input type="checkbox" id="a-auto" style="width:22px;height:22px;flex:0 0 auto" ${S.autoFondo ? 'checked' : ''}>
      <span style="flex:1" class="small">Quitar el fondo automáticamente al tomar la foto</span>
    </label>
  </div>
  ${S.quick && S.added ? `<p class="sub">⚡ Modo rápido: llevas <b>${S.added}</b> en esta tanda. El tipo y el lugar se quedan igual.</p>` : ''}
  <h2 class="sec">Tipo</h2>
  <div class="chips wrapchips" style="padding:8px 14px">${S.tipos.map((t) => `<button class="chip ${a.tipo === t.clave ? 'on' : ''}" data-a="atipo" data-v="${t.clave}">${esc(t.nombre)}</button>`).join('')}</div>
  <h2 class="sec">¿Dónde está?</h2>
  <div class="chips">${LUGARES.filter(([v]) => CASAS.includes(v)).map(([v, t]) => `<button class="chip ${a.lugar === v ? 'on' : ''}" data-a="alugar" data-v="${v}">${t}</button>`).join('')}</div>
  <h2 class="sec">¿Cómo está?</h2>
  <div class="chips">${ESTADOS.map(([v, t]) => `<button class="chip ${a.estado === v ? 'on' : ''}" data-a="aestado" data-v="${v}">${t}</button>`).join('')}</div>
  <div class="form">
    <label class="field">Nombre corto (opcional)</label>
    <input data-bind="nombre" value="${esc(a.nombre)}" placeholder="Sudadera gris UNAM">
  </div>
  <details class="more" id="a-mas" ${S.masAbierto ? 'open' : ''}><summary>Más datos (opcional)</summary>
    <label class="field">Color principal</label>
    <input data-bind="color" value="${esc(a.color)}" placeholder="Gris">
    <label class="field">Estilo</label>
    <div class="chips wrapchips">${ESTILOS.map((s) => `<button class="chip ${a.estilos.includes(s) ? 'on' : ''}" data-a="aestilo" data-v="${s}">${s}</button>`).join('')}</div>
    <label class="field">Clima</label>
    <div class="chips wrapchips">${CLIMAS.map(([v, t]) => `<button class="chip ${a.clima.includes(v) ? 'on' : ''}" data-a="aclima" data-v="${v}">${t}</button>`).join('')}</div>
    <label class="field">Notas</label>
    <textarea data-bind="notas" placeholder="Se destiñe, lavar aparte">${esc(a.notas)}</textarea>
  </details>
  <div class="wrap">
    <label class="row" style="justify-content:flex-start;gap:10px;margin:4px 0 12px">
      <input type="checkbox" id="a-quick" style="width:22px;height:22px;flex:0 0 auto" ${S.quick ? 'checked' : ''}>
      <span style="flex:1">⚡ Modo rápido: al guardar, sigo con la siguiente prenda</span>
    </label>
    <button class="btn" data-a="guardar" ${listo && !S.busy ? '' : 'disabled'}>${S.busy ? 'Guardando…' : 'Guardar prenda'}</button>
    ${!listo ? `<p class="muted small center" style="padding:8px">Falta: ${[!a.blob && 'foto', !a.tipo && 'tipo'].filter(Boolean).join(' y ')}</p>` : ''}
  </div>`;
}

async function comprimir(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error('No pude leer la foto'));
      i.src = url;
    });
    for (const [lado, q] of [[1080, 0.8], [900, 0.7], [720, 0.6]]) {
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
      if (blob && blob.size < 950 * 1024) return blob;
    }
    throw new Error('La foto pesa demasiado');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const MIME = { jpg: 'image/jpeg', webp: 'image/webp' };
const esRecorte = (path) => /\.webp$/.test(path || '');
let _fondo = null;
const fondoMod = () => (_fondo ||= import('./vendor/fondo.mjs').catch((e) => { _fondo = null; throw e; }));

// Quita el fondo de la foto de Agregar sin bloquear la pantalla.
async function procesarFondo(lado = 'frente') {
  if (!S.add) return;
  const a = slotDe(lado);
  const dueño = S.add;
  if (!a.orig) return;
  const job = ++a.job;
  a.fondo = 'procesando';
  render();
  try {
    const mod = await fondoMod();
    const r = await mod.quitarFondo(a.orig, (etapa, x) => {
      const el = $(lado === 'atras' ? '#fondo-prog-atras' : '#fondo-prog');
      if (!el) return;
      el.textContent = etapa === 'descarga'
        ? `Bajando el quitafondos (solo la 1ª vez, ~45 MB) ${Math.round(x * 100)}%`
        : etapa === 'cargando' ? 'Preparando…' : 'Quitando el fondo…';
    });
    if (S.add !== dueño || job !== a.job) return URL.revokeObjectURL(r.url);
    a.sinFondo = r;
    a.blob = r.blob; a.preview = r.url + '#cut'; a.ext = 'webp'; a.fondo = 'listo';
  } catch (e) {
    console.warn(e);
    if (S.add !== dueño || job !== a.job) return;
    a.fondo = 'error';
    toast(e.message === 'No encontré la prenda en la foto'
      ? 'No encontré la prenda en la foto. Se queda la foto original.'
      : 'No pude quitar el fondo. Se queda la foto original.', 4000);
  }
  if (S.view === 'agregar') render();
}

async function subirFoto(id, foto) {
  const path = `${S.user.id}/${id}-${Date.now().toString(36)}.${foto.ext}`;
  const up = await S.sb.storage.from(BUCKET).upload(path, foto.blob, { contentType: MIME[foto.ext], upsert: false });
  if (up.error) throw up.error;
  S.urls[path] = { u: URL.createObjectURL(foto.blob) + (foto.ext === 'webp' ? '#cut' : ''), exp: Infinity };
  return path;
}

async function guardarPrenda() {
  const a = S.add;
  if (!a.blob || !a.tipo || S.busy || a.fondo === 'procesando') return;
  S.busy = true; render();
  const id = crypto.randomUUID();
  const path = `${S.user.id}/${id}.${a.ext}`;
  try {
    const up = await S.sb.storage.from(BUCKET).upload(path, a.blob, { contentType: MIME[a.ext], upsert: false });
    if (up.error) throw up.error;
    let pathAtras = null;
    if (a.atras.blob) {
      pathAtras = `${S.user.id}/${id}-atras.${a.atras.ext}`;
      const up2 = await S.sb.storage.from(BUCKET).upload(pathAtras, a.atras.blob, { contentType: MIME[a.atras.ext], upsert: false });
      if (up2.error) { await S.sb.storage.from(BUCKET).remove([path]); throw up2.error; }
    }
    const fila = {
      id, foto_path: path, tipo: a.tipo, lugar: a.lugar, estado: a.estado,
      nombre: a.nombre.trim() || null, color: a.color.trim() || null, notas: a.notas.trim() || null,
      estilos: a.estilos, clima: a.clima,
    };
    if (pathAtras) fila.foto_atras_path = pathAtras;
    const ins = await S.sb.from('prendas').insert(fila).select().single();
    if (ins.error) {
      await S.sb.storage.from(BUCKET).remove([path, pathAtras].filter(Boolean));
      throw ins.error;
    }
    S.urls[path] = { u: a.preview, exp: Infinity };
    if (pathAtras) S.urls[pathAtras] = { u: a.atras.preview, exp: Infinity };
    S.prendas.unshift(ins.data);
    S.added += 1;
    S.busy = false;
    toast(`✓ Guardada: ${titulo(ins.data)}`);
    if (S.quick) {
      S.add = nuevoAdd(a);
      render();
      window.scrollTo(0, 0);
    } else {
      S.add = null;
      S.view = 'ropa';
      S.f.lugar = ins.data.lugar;
      render();
    }
  } catch (e) {
    S.busy = false;
    render();
    toast(errMsg(e), 4000);
  }
}

/* ---------- Empacar ---------- */
function vEmpacar() {
  const dest = S.dest || otra(S.aqui);
  const origen = otra(dest);
  const enOrigen = S.prendas.filter((p) => p.lugar === origen);
  const mochila = S.prendas.filter((p) => p.lugar === 'mochila');
  const grupos = CASAS.map((c) => [c, mochila.filter((p) => p.destino === c)]).filter(([, l]) => l.length);
  const n = S.sel.size;

  return header('Empacar', BRUSH.empacar) + `
  ${grupos.map(([c, l]) => `
    <div class="alert info">
      🎒 <b>${l.length}</b> prenda${l.length === 1 ? '' : 's'} en la mochila rumbo a <b>${L[c]}</b>.
      <div style="margin-top:8px"><button class="btn" data-a="llegue" data-v="${c}">Ya llegué a ${L[c]}</button></div>
    </div>`).join('')}
  <h2 class="sec">¿A dónde vas?</h2>
  <div class="chips">${CASAS.map((c) => `<button class="chip ${dest === c ? 'on' : ''}" data-a="pdest" data-v="${c}">${L[c]}</button>`).join('')}</div>
  <h2 class="sec">Toca lo que te llevas <small>${enOrigen.length} en ${L[origen]}</small></h2>
  <p class="sub">${n ? `${n} seleccionada${n === 1 ? '' : 's'} · <a href="#" data-a="pnone">quitar todas</a>` : 'Puedes elegir varias.'}</p>
  ${enOrigen.length ? `<div class="grid">${enOrigen.map((p) => tarjeta(p, { a: 'psel', check: true, sel: S.sel.has(p.id), sub: tipo(p.tipo).nombre })).join('')}</div>`
    : `<div class="empty">No tienes ropa registrada en ${L[origen]}.</div>`}
  ${grupos.length ? `<h2 class="sec">En la mochila</h2><div class="list">${mochila.map((p) => fila(p, 'open', 'Ver', `→ ${L[p.destino]} · ${E[p.estado]}`)).join('')}</div>` : ''}
  ${n ? `<div class="sticky"><button class="btn" data-a="llevar">🎒 Me llevo ${n} a ${L[dest]}</button></div>` : ''}`;
}

/* ---------- Lavar ---------- */
function vLavar() {
  const aqui = S.aqui;
  const sucias = S.prendas.filter((p) => p.lugar === aqui && p.estado === 'sucia');
  const lavando = S.prendas.filter((p) => p.lugar === aqui && p.estado === 'lavando');
  const n = [...S.sel].filter((id) => sucias.some((p) => p.id === id)).length;
  const edo = aqui === 'edomex';
  const sucioFuera = S.prendas.filter((p) => p.lugar === otra(aqui) && p.estado === 'sucia').length;

  return header('Lavar', BRUSH.lavar) + `
  <h2 class="sec">Sucia en ${L[aqui]} <small>${sucias.length}</small></h2>
  <p class="sub">${sucias.length ? (edo ? 'Toca lo que le entregas a tu mamá.' : 'Toca lo que metes a la lavadora.') + ` <a href="#" data-a="lall">${n === sucias.length ? 'Quitar todas' : 'Todas'}</a>` : 'No hay nada sucio aquí. 🎉'}</p>
  ${sucias.length ? `<div class="grid">${sucias.map((p) => tarjeta(p, { a: 'lsel', check: true, sel: S.sel.has(p.id), sub: tipo(p.tipo).nombre })).join('')}</div>` : ''}
  ${sucioFuera ? `<p class="sub">Además tienes ${sucioFuera} sucia${sucioFuera === 1 ? '' : 's'} en ${L[otra(aqui)]}.</p>` : ''}

  ${edo ? `
    <h2 class="sec">Por recuperar <small>${lavando.length}</small></h2>
    <p class="sub">${lavando.length ? 'Lo que entregaste a lavar y no ha regresado. Toca cada prenda cuando la encuentres en la ropa limpia.' : 'No te falta recuperar nada.'}</p>
    <div class="list">${lavando.map((p) => fila(p, 'recup', 'La encontré ✓', `${tipo(p.tipo).nombre} · desde ${fecha(p.actualizado_en)}`)).join('')}</div>
  ` : `
    <h2 class="sec">Lavando <small>${lavando.length}</small></h2>
    ${lavando.length ? `<div class="list">${lavando.map((p) => fila(p, 'recup', 'Limpia ✓')).join('')}</div>
      <div class="wrap"><button class="btn sec" data-a="salio">Ya salió todo: pasar ${lavando.length} a Limpia</button></div>`
      : '<p class="sub">Nada en la lavadora.</p>'}
  `}
  ${n ? `<div class="sticky"><button class="btn" data-a="alavar">${edo ? `🧺 Entregar ${n} a lavar` : `🫧 Meter ${n} a la lavadora`}</button></div>` : ''}`;
}

/* ---------- Hoja de detalle ---------- */
function abrirHoja(id, mode = 'ver') {
  S.sheet = { id, mode };
  renderSheet();
}
function cerrarHoja() {
  S.sheet = null;
  const w = $('#sheet');
  w.hidden = true;
  w.innerHTML = '';
  document.body.style.overflow = '';
}

function renderSheet() {
  const w = $('#sheet');
  const m = S.sheet.mode;
  const p = byId(S.sheet.id);
  if (!p && m !== 'filtros') return cerrarHoja();
  let cuerpo = '';
  if (m === 'filtros') cuerpo = hojaFiltros();
  else if (m === 'ver') cuerpo = hojaVer(p);
  else if (m === 'mover') cuerpo = hojaMover(p);
  else if (m === 'prestar') cuerpo = hojaPrestar(p);
  else if (m === 'mochila') cuerpo = hojaMochila(p);
  else if (m === 'editar') cuerpo = hojaEditar(p);
  w.innerHTML = `<div class="sheet" role="dialog"><div class="grab"></div>${cuerpo}</div>`;
  w.hidden = false;
  document.body.style.overflow = 'hidden';
}

function hojaVer(p) {
  const url = foto(p);
  const mx = maxUsos(p);
  const puedeUsar = p.estado === 'limpia' || p.estado === 'usada';
  const fuera = p.lugar === 'prestada' || p.lugar === 'perdida';
  return `
  ${url && fotoAtras(p) ? `<div class="flip" data-a="girar"><img class="hero cara" src="${esc(url)}" alt="Frente"><img class="hero cara atras" src="${esc(fotoAtras(p))}" alt="Atrás"></div>
    <div class="girar-row"><button class="chip" data-a="girar">↻ Girar</button><span class="muted small" id="lado-txt">Frente</span></div>`
    : url ? `<img class="hero" src="${esc(url)}" alt="">` : ''}
  <h3>${esc(titulo(p))}</h3>
  <dl class="kv">
    <dt>Lugar</dt><dd>${esc(lugarTexto(p))} <span class="muted small">desde ${fecha(p.lugar_desde)}</span></dd>
    <dt>Estado</dt><dd><span class="pill"><i class="bg-${p.estado}"></i>${E[p.estado]}</span> <span class="muted small">usos ${p.usos_actuales}/${mx}</span></dd>
    <dt>Tipo</dt><dd>${esc(tipo(p.tipo).nombre)}</dd>
    ${p.color ? `<dt>Color</dt><dd>${esc(p.color)}</dd>` : ''}
    ${p.estilos && p.estilos.length ? `<dt>Estilo</dt><dd>${esc(p.estilos.join(', '))}</dd>` : ''}
    ${p.notas ? `<dt>Notas</dt><dd>${esc(p.notas)}</dd>` : ''}
  </dl>
  ${puedeUsar ? `<button class="btn" data-a="use" data-id="${p.id}">👕 La usé hoy</button>` : ''}
  ${fuera ? `<button class="btn" data-a="encontre" data-id="${p.id}">🙌 La encontré (pasa a ${L[S.aqui]})</button>` : ''}
  <div class="block"><div class="lbl">Corregir estado</div>
    <div class="chips wrapchips">${ESTADOS.map(([v, t]) => `<button class="chip ${p.estado === v ? 'on' : ''}" data-a="estado" data-id="${p.id}" data-v="${v}">${t}</button>`).join('')}</div>
  </div>
  <div class="btngrid">
    <button class="btn sec" data-a="mover" data-id="${p.id}">📍 Cambiar lugar</button>
    ${p.lugar !== 'prestada' ? `<button class="btn sec" data-a="hermana" data-id="${p.id}">👧 Se la llevó mi hermana</button>` : `<button class="btn sec" data-a="prestarForm" data-id="${p.id}">✏️ Cambiar a quién</button>`}
  </div>
  <div class="btngrid" style="margin-top:8px">
    <button class="btn sec" data-a="editar" data-id="${p.id}">Editar datos</button>
    <button class="btn sec" data-a="cerrar">Cerrar</button>
  </div>`;
}

function hojaMover(p) {
  return `<h3>¿Dónde está ahora?</h3>
  <p class="muted">${esc(titulo(p))} · ahora en ${esc(lugarTexto(p))}</p>
  ${LUGARES.map(([v, t]) => `<button class="btn ${p.lugar === v ? '' : 'sec'}" data-a="lugar" data-id="${p.id}" data-v="${v}">${t}</button>`).join('')}
  <button class="btn sec" style="margin-top:14px" data-a="ver" data-id="${p.id}">← Regresar</button>`;
}

function hojaMochila(p) {
  return `<h3>¿Hacia dónde va?</h3>
  ${CASAS.map((c) => `<button class="btn sec" data-a="dest" data-id="${p.id}" data-v="${c}">${L[c]}</button>`).join('')}
  <button class="btn sec" style="margin-top:14px" data-a="ver" data-id="${p.id}">← Regresar</button>`;
}

function hojaPrestar(p) {
  return `<h3>¿Quién la tiene?</h3>
  <input id="h-quien" value="${esc(p.prestada_a || '')}" placeholder="Mi hermana">
  <div class="chips wrapchips" style="margin:8px 0">${['Mi hermana', 'Mi mamá', 'Mi papá', 'Roomie'].map((q) => `<button class="chip" data-a="quien" data-v="${q}">${q}</button>`).join('')}</div>
  <button class="btn" data-a="prestar" data-id="${p.id}">Guardar</button>
  <button class="btn sec" data-a="ver" data-id="${p.id}">← Regresar</button>`;
}

function hojaEditar(p) {
  return `<h3>Editar</h3>
  <label class="field">Nombre corto</label><input id="e-nombre" value="${esc(p.nombre || '')}">
  <label class="field">Tipo</label>
  <select id="e-tipo">${S.tipos.map((t) => `<option value="${t.clave}" ${p.tipo === t.clave ? 'selected' : ''}>${esc(t.nombre)}</option>`).join('')}</select>
  <label class="field">Color</label><input id="e-color" value="${esc(p.color || '')}">
  <label class="field">Estilo</label>
  <div class="chips wrapchips">${ESTILOS.map((s) => `<label class="chip"><input type="checkbox" name="e-estilo" value="${s}" ${p.estilos.includes(s) ? 'checked' : ''} style="width:auto;margin-right:6px">${s}</label>`).join('')}</div>
  <label class="field">Clima</label>
  <div class="chips wrapchips">${CLIMAS.map(([v, t]) => `<label class="chip"><input type="checkbox" name="e-clima" value="${v}" ${p.clima.includes(v) ? 'checked' : ''} style="width:auto;margin-right:6px">${t}</label>`).join('')}</div>
  <label class="field">Usos antes de lavar (vacío = ${tipo(p.tipo).usos_antes_de_lavar}, lo normal para ${esc(tipo(p.tipo).nombre.toLowerCase())})</label>
  <input id="e-usos" type="number" inputmode="numeric" min="1" value="${p.usos_max || ''}">
  <label class="field">Notas</label><textarea id="e-notas">${esc(p.notas || '')}</textarea>
  <label class="field">Cambiar foto ${S.autoFondo ? '(se le quita el fondo)' : ''}</label><input id="e-foto" type="file" accept="image/*">
  ${!esRecorte(p.foto_path) ? `<button class="btn sec" style="margin-top:10px" data-a="fondoEd" data-id="${p.id}" data-lado="frente">✨ Quitar el fondo a la foto actual</button>` : ''}
  ${S.atrasOk ? `<label class="field">${p.foto_atras_path ? 'Cambiar foto de atrás' : 'Agregar foto de atrás'}</label><input id="e-foto-atras" type="file" accept="image/*">
    ${p.foto_atras_path && !esRecorte(p.foto_atras_path) ? `<button class="btn sec" style="margin-top:10px" data-a="fondoEd" data-id="${p.id}" data-lado="atras">✨ Quitar el fondo a la foto de atrás</button>` : ''}
    ${p.foto_atras_path ? `<button class="btn sec" style="margin-top:10px" data-a="sinAtras" data-id="${p.id}">Quitar la foto de atrás</button>` : ''}` : ''}
  <div style="margin-top:16px"><button class="btn" data-a="guardarEd" data-id="${p.id}">Guardar cambios</button>
  <button class="btn sec" data-a="ver" data-id="${p.id}">Cancelar</button>
  <button class="btn danger" data-a="borrar" data-id="${p.id}">Borrar prenda</button></div>`;
}

/* ---------- cambios en la base ---------- */
async function actualizar(ids, cambios, msg) {
  if (!ids.length) return false;
  const { data, error } = await S.sb.from('prendas').update(cambios).in('id', ids).select();
  if (error) { toast(errMsg(error), 4000); return false; }
  const m = new Map(data.map((r) => [r.id, r]));
  S.prendas = S.prendas.map((p) => m.get(p.id) || p);
  if (msg) toast(msg);
  render();
  return true;
}

async function moverA(p, lugar, extra = {}) {
  const ok = await actualizar([p.id], { lugar, ...extra }, `📍 ${titulo(p)} → ${L[lugar]}`);
  if (ok) abrirHoja(p.id, 'ver');
}

/* ---------- acciones ---------- */
const A = {
  reintentar: () => cargar(),
  setup() {
    const u = $('#s-url').value.trim();
    const k = $('#s-key').value.trim();
    if (!/^https:\/\/.+/.test(u) || !k) return toast('Revisa los dos datos.');
    if (/^sb_secret_/.test(k)) return toast('Esa es la secret key. Usa la publishable.');
    localStorage.setItem('sb_url', u);
    localStorage.setItem('sb_key', k);
    boot();
  },
  nav(d) {
    S.view = d.v; S.sel.clear(); S.dest = null; S.rackPos = 0;
    render(); window.scrollTo(0, 0);
  },
  aqui(d) {
    if (S.f.lugar === S.aqui) S.f.lugar = d.v;
    S.aqui = d.v; localStorage.setItem('aqui', d.v);
    S.sel.clear(); S.dest = null;
    if (S.add && !S.add.blob) S.add.lugar = d.v;
    render();
  },
  async menu() {
    const sal = confirm(`Sesión: ${S.user.email}\n\n¿Cerrar sesión?`);
    if (sal) await S.sb.auth.signOut();
  },
  flugar(d) { S.f.lugar = d.v; render(); },
  ftipo(d) { S.f.tipo = d.v; render(); },
  filtros() { abrirHoja(null, 'filtros'); },
  flimpiar() { S.f.lugar = S.aqui; S.f.estado = ''; S.f.tipo = ''; S.f.q = ''; cerrarHoja(); render(); },
  tema() {
    const t = oscuro() ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    localStorage.setItem('tema', t);
    const m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = t === 'dark' ? '#151515' : '#e8e6e2';
    render();
  },
  modo(d) { S.modo = d.v; S.rackPos = 0; localStorage.setItem('modo', d.v); render(); },
  rpaso(d) { const r = $('#rack'); if (r && r._paso) r._paso(+d.v); },
  otile(d, el) {
    const s = el.parentElement;
    s.scrollTo({ left: [...s.children].indexOf(el) * (el.offsetWidth + 10), behavior: 'smooth' });
  },
  oazar() {
    document.querySelectorAll('.strip').forEach((s) => {
      const n = s.children.length;
      s.scrollTo({ left: Math.floor(Math.random() * n) * (s.children[0].offsetWidth + 10), behavior: 'smooth' });
    });
  },
  async ousar() {
    if (S.busy) return;
    const ids = Object.values(S.outfit || {}).filter((id) => byId(id));
    if (!ids.length) return toast('No hay prendas para usar.');
    S.busy = true; render();
    let ok = 0;
    for (const id of ids) {
      const { data, error } = await S.sb.rpc('la_use_hoy', { p_prenda: id });
      if (error) { toast(errMsg(error), 4000); break; }
      if (data && data.id) { S.prendas = S.prendas.map((x) => (x.id === data.id ? data : x)); ok += 1; }
    }
    S.busy = false;
    S.outfit = {};
    if (ok) toast(`Listo: ${ok} prenda${ok === 1 ? '' : 's'} marcada${ok === 1 ? '' : 's'} como usada${ok === 1 ? '' : 's'} hoy`);
    render();
  },
  festado(d) { S.f.estado = d.v; render(); },
  open(d) { abrirHoja(d.id); },
  ver(d) { abrirHoja(d.id, 'ver'); },
  cerrar() { cerrarHoja(); },

  // Agregar
  atipo(d) { S.add.tipo = d.v; render(); },
  alugar(d) { S.add.lugar = d.v; render(); },
  aestado(d) { S.add.estado = d.v; render(); },
  aestilo(d) { tog(S.add.estilos, d.v); render(); },
  aclima(d) { tog(S.add.clima, d.v); render(); },
  guardar() { guardarPrenda(); },
  aver(d) {
    const a = slotDe(d.lado);
    if (d.v === 'webp' && a.sinFondo) { a.blob = a.sinFondo.blob; a.preview = a.sinFondo.url + '#cut'; a.ext = 'webp'; }
    if (d.v === 'jpg' && a.orig) { a.blob = a.orig; a.preview = a.origPrev; a.ext = 'jpg'; }
    render();
  },
  afondo(d) { procesarFondo(d.lado); },
  aquitarAtras() { S.add.atras = nuevoSlot(); render(); },

  // Hoja
  async use(d) {
    const p = byId(d.id);
    const { data, error } = await S.sb.rpc('la_use_hoy', { p_prenda: d.id });
    if (error) return toast(errMsg(error), 4000);
    if (!data || !data.id) return toast('No se pudo: ya estaba sucia o lavando.');
    S.prendas = S.prendas.map((x) => (x.id === data.id ? data : x));
    toast(data.estado === 'sucia' ? `👕 ${titulo(p)}: pasó a Sucia` : `👕 ${titulo(p)}: uso ${data.usos_actuales} de ${maxUsos(data)}`);
    render();
  },
  async estado(d) {
    const p = byId(d.id);
    if (p.estado === d.v) return;
    const cambios = { estado: d.v };
    if (d.v === 'usada') cambios.usos_actuales = Math.max(1, Math.min(p.usos_actuales, maxUsos(p) - 1));
    await actualizar([p.id], cambios, `${titulo(p)}: ${E[d.v]}`);
  },
  mover(d) { abrirHoja(d.id, 'mover'); },
  lugar(d) {
    const p = byId(d.id);
    if (d.v === 'mochila') return abrirHoja(d.id, 'mochila');
    if (d.v === 'prestada') return abrirHoja(d.id, 'prestar');
    if (d.v === p.lugar) return abrirHoja(d.id, 'ver');
    moverA(p, d.v);
  },
  dest(d) { moverA(byId(d.id), 'mochila', { destino: d.v }); },
  prestarForm(d) { abrirHoja(d.id, 'prestar'); },
  quien(d) { $('#h-quien').value = d.v; },
  prestar(d) {
    const q = $('#h-quien').value.trim();
    if (!q) return toast('Escribe quién la tiene.');
    moverA(byId(d.id), 'prestada', { prestada_a: q });
  },
  hermana(d) { moverA(byId(d.id), 'prestada', { prestada_a: 'Mi hermana' }); },
  encontre(d) { moverA(byId(d.id), S.aqui); },
  editar(d) { abrirHoja(d.id, 'editar'); },
  async guardarEd(d) {
    const p = byId(d.id);
    const usos = parseInt($('#e-usos').value, 10);
    const cambios = {
      nombre: $('#e-nombre').value.trim() || null,
      tipo: $('#e-tipo').value,
      color: $('#e-color').value.trim() || null,
      notas: $('#e-notas').value.trim() || null,
      usos_max: usos >= 1 ? usos : null,
      estilos: [...document.querySelectorAll('input[name=e-estilo]:checked')].map((i) => i.value),
      clima: [...document.querySelectorAll('input[name=e-clima]:checked')].map((i) => i.value),
    };
    const viejos = [];
    for (const [input, col, sufijo] of [['#e-foto', 'foto_path', ''], ['#e-foto-atras', 'foto_atras_path', '-atras']]) {
      const archivo = $(input) && $(input).files[0];
      if (!archivo) continue;
      try {
        let foto = { blob: await comprimir(archivo), ext: 'jpg' };
        if (S.autoFondo) {
          toast('✨ Quitando el fondo…', 20000);
          try { foto = { blob: (await (await fondoMod()).quitarFondo(foto.blob)).blob, ext: 'webp' }; }
          catch (e) { console.warn(e); toast('No pude quitar el fondo; guardo la foto normal.', 3000); }
        }
        cambios[col] = await subirFoto(p.id + sufijo, foto);
        if (p[col]) viejos.push(p[col]);
      } catch (e) { return toast(errMsg(e), 4000); }
    }
    if (await actualizar([p.id], cambios, '✓ Cambios guardados')) {
      if (viejos.length) S.sb.storage.from(BUCKET).remove(viejos);
      abrirHoja(p.id, 'ver');
    }
  },
  async sinAtras(d) {
    const p = byId(d.id);
    const viejo = p.foto_atras_path;
    if (await actualizar([p.id], { foto_atras_path: null }, 'Foto de atrás quitada')) {
      S.sb.storage.from(BUCKET).remove([viejo]);
      abrirHoja(p.id, 'editar');
    }
  },
  girar() {
    const f = $('.flip');
    if (!f || f.classList.contains('girando')) return;
    f.classList.add('girando');
    setTimeout(() => {
      f.classList.toggle('vuelta');
      const t = $('#lado-txt');
      if (t) t.textContent = f.classList.contains('vuelta') ? 'Atrás' : 'Frente';
      f.classList.remove('girando');
    }, 200);
  },
  async fondoEd(d, el) {
    const p = byId(d.id);
    const col = LADO[d.lado || 'frente'];
    const url = S.urls[p[col]] && S.urls[p[col]].u;
    if (!url) return toast('No encuentro la foto.');
    const textoBtn = el.textContent;
    el.disabled = true;
    el.textContent = '✨ Quitando el fondo…';
    try {
      const r = await (await fondoMod()).quitarFondo(url.replace(/#cut$/, ''), (etapa, x) => {
        el.textContent = etapa === 'descarga' ? `Bajando el quitafondos (solo la 1ª vez) ${Math.round(x * 100)}%` : '✨ Quitando el fondo…';
      });
      const viejo = p[col];
      const path = await subirFoto(p.id + (col === 'foto_path' ? '' : '-atras'), { blob: r.blob, ext: 'webp' });
      if (await actualizar([p.id], { [col]: path }, '✨ Listo, foto sin fondo')) {
        S.sb.storage.from(BUCKET).remove([viejo]);
        abrirHoja(p.id, 'ver');
      }
    } catch (e) {
      console.warn(e);
      el.disabled = false;
      el.textContent = textoBtn;
      toast(e.message === 'No encontré la prenda en la foto' ? e.message : 'No pude quitar el fondo: ' + errMsg(e), 4000);
    }
  },
  async borrar(d) {
    const p = byId(d.id);
    if (!confirm(`¿Borrar "${titulo(p)}" para siempre?`)) return;
    const { error } = await S.sb.from('prendas').delete().eq('id', p.id);
    if (error) return toast(errMsg(error), 4000);
    await S.sb.storage.from(BUCKET).remove([p.foto_path, p.foto_atras_path].filter(Boolean));
    S.prendas = S.prendas.filter((x) => x.id !== p.id);
    cerrarHoja();
    toast('Prenda borrada');
    render();
  },

  // Empacar
  pdest(d) { S.dest = d.v; S.sel.clear(); render(); },
  psel(d) { togSet(S.sel, d.id); render(); },
  pnone() { S.sel.clear(); render(); },
  async llevar() {
    const dest = S.dest || otra(S.aqui);
    const ids = [...S.sel];
    if (await actualizar(ids, { lugar: 'mochila', destino: dest }, `🎒 ${ids.length} a la mochila rumbo a ${L[dest]}`)) {
      S.sel.clear(); render();
    }
  },
  async llegue(d) {
    const ids = S.prendas.filter((p) => p.lugar === 'mochila' && p.destino === d.v).map((p) => p.id);
    if (await actualizar(ids, { lugar: d.v }, `🏠 Listo: ${ids.length} en ${L[d.v]}`)) {
      S.aqui = d.v; localStorage.setItem('aqui', d.v);
      S.dest = null; S.sel.clear(); S.f.lugar = d.v;
      render();
    }
  },

  // Lavar
  lsel(d) { togSet(S.sel, d.id); render(); },
  lall() {
    const ids = S.prendas.filter((p) => p.lugar === S.aqui && p.estado === 'sucia').map((p) => p.id);
    if (ids.every((id) => S.sel.has(id))) S.sel.clear(); else ids.forEach((id) => S.sel.add(id));
    render();
  },
  async alavar() {
    const ids = [...S.sel].filter((id) => { const p = byId(id); return p && p.lugar === S.aqui && p.estado === 'sucia'; });
    if (await actualizar(ids, { estado: 'lavando' }, S.aqui === 'edomex' ? `🧺 ${ids.length} por recuperar` : `🫧 ${ids.length} lavando`)) {
      S.sel.clear(); render();
    }
  },
  async recup(d) {
    const p = byId(d.id);
    await actualizar([p.id], { estado: 'limpia' }, `✓ ${titulo(p)}: Limpia`);
  },
  async salio() {
    const ids = S.prendas.filter((p) => p.lugar === S.aqui && p.estado === 'lavando').map((p) => p.id);
    await actualizar(ids, { estado: 'limpia' }, `✨ ${ids.length} limpias`);
  },
};

function tog(arr, v) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); }
function togSet(set, v) { if (set.has(v)) set.delete(v); else set.add(v); }

/* ---------- eventos ---------- */
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-a]');
  if (!el) {
    if (ev.target.id === 'sheet') cerrarHoja();
    return;
  }
  if (el.tagName === 'A') ev.preventDefault();
  const fn = A[el.dataset.a];
  if (fn) fn(el.dataset, el, ev);
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.id === 'f-q') {
    S.f.q = t.value;
    clearTimeout(t._d);
    t._d = setTimeout(() => {
      const pos = t.selectionStart;
      render();
      const n = $('#f-q');
      if (n) { n.focus(); n.setSelectionRange(pos, pos); }
    }, 250);
  } else if (t.dataset.bind && S.add) {
    S.add[t.dataset.bind] = t.value;
  }
});

document.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t.id === 'f-tipo') { S.f.tipo = t.value; render(); }
  if (t.id === 'a-quick') { S.quick = t.checked; localStorage.setItem('quick', t.checked ? '1' : '0'); if (!t.checked) S.added = 0; }
  if (t.id === 'a-auto') { S.autoFondo = t.checked; localStorage.setItem('autoFondo', t.checked ? '1' : '0'); }
  if ((t.id === 'a-foto' || t.id === 'a-foto-atras') && t.files[0]) {
    const lado = t.id === 'a-foto' ? 'frente' : 'atras';
    try {
      const a = slotDe(lado);
      const blob = await comprimir(t.files[0]);
      if (a.origPrev) URL.revokeObjectURL(a.origPrev);
      if (a.sinFondo) URL.revokeObjectURL(a.sinFondo.url);
      a.orig = blob; a.origPrev = URL.createObjectURL(blob); a.sinFondo = null;
      a.blob = blob; a.preview = a.origPrev; a.ext = 'jpg'; a.fondo = '';
      render();
      if (S.autoFondo) procesarFondo(lado);
    } catch (e) { toast(errMsg(e), 4000); }
  }
});

// "Más datos" se queda abierto aunque la pantalla se vuelva a dibujar.
document.addEventListener('toggle', (ev) => { if (ev.target.id === 'a-mas') S.masAbierto = ev.target.open; }, true);

// Deslizar a los lados sobre la foto también la gira.
let _tx = null;
document.addEventListener('touchstart', (ev) => { _tx = ev.target.closest('.flip') ? ev.touches[0].clientX : null; }, { passive: true });
document.addEventListener('touchend', (ev) => {
  if (_tx === null) return;
  const dx = ev.changedTouches[0].clientX - _tx;
  _tx = null;
  if (Math.abs(dx) > 40) A.girar();
}, { passive: true });

// Al volver a la app, trae cambios hechos desde otro lado.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.user && !S.busy && !S.sheet && S.view !== 'agregar') cargar(true);
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

boot().catch((e) => { $('#app').innerHTML = `<div class="center">${esc(errMsg(e))}</div>`; });
