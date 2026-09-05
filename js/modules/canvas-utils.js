/* ============================================================
   canvas-utils.js — shared image / canvas helpers.
   ============================================================ */

export const MAX_BYTES = 100 * 1024 * 1024;
export const MAX_PIXELS = 24_000_000;
export const MAX_SIDE_SAFE = 4000;
export const STREAM_THRESHOLD = 40;
export const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const JSZIP_URL = '/js/vendor/jszip-3.10.1.min.js';

export const SUPPORTS_FILTER = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d');
    c.filter = 'brightness(1.01)';
    return c.filter !== 'none' && c.filter !== '';
  } catch { return false; }
})();

export const uid = () => Math.random().toString(36).slice(2, 11);
export const rnd = (min, max) => Math.random() * (max - min) + min;
export const randInt = (min, max) => Math.floor(rnd(min, max + 1));
/* Magnitud aleatoria en [min, max] con signo al azar. A diferencia de
   rnd(-max, max), nunca devuelve ~0: garantiza que el ajuste se note en el
   hash aunque sea invisible al ojo. */
export const signed = (min, max) => rnd(min, max) * (Math.random() < 0.5 ? -1 : 1);

export function escHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Load a File as ImageBitmap (preferred) or HTMLImageElement (fallback).
 * Returns {source, width, height, dispose()} — caller MUST call dispose to free memory.
 */
export async function loadImageSource(file) {
  let bitmap = null;
  if (typeof createImageBitmap === 'function') {
    try { bitmap = await createImageBitmap(file); } catch { bitmap = null; }
  }
  if (bitmap) {
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      dispose() { if (bitmap.close) bitmap.close(); },
    };
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = () => rej(new Error('decode-error'));
    img.src = url;
  });
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    dispose() { img.src = ''; URL.revokeObjectURL(url); },
  };
}

/**
 * Compute downscale factor if image exceeds MAX_PIXELS (Safari iOS RAM guard).
 */
export function computeSafeScale(width, height) {
  if (width * height <= MAX_PIXELS) return 1;
  return MAX_SIDE_SAFE / Math.max(width, height);
}

/**
 * canvas.toBlob wrapped in a Promise.
 */
export function safeToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('toblob-null')), mime, quality);
  });
}

/**
 * Get raw PNG bytes from a canvas (Uint8Array). Used by ICO encoder.
 */
export async function canvasToPngBytes(canvas) {
  const blob = await safeToBlob(canvas, 'image/png');
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Download a Blob with a given filename.
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Carga JSZip bajo demanda desde js/vendor/ (5 s de tope). No es un CDN: el
 * fichero es propio, para no llamar a terceros al pulsar «descargar ZIP».
 */
let jszipPromise = null;
export function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (jszipPromise) return jszipPromise;
  jszipPromise = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = JSZIP_URL;
    s.async = true;
    let done = false;
    const timeout = setTimeout(() => {
      if (done) return;
      done = true;
      rej(new Error('jszip-timeout'));
    }, 5000);
    s.onload = () => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      if (window.JSZip) res(window.JSZip);
      else rej(new Error('jszip-not-global'));
    };
    s.onerror = () => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      rej(new Error('jszip-load-error'));
    };
    document.head.appendChild(s);
  }).catch(err => {
    jszipPromise = null;
    throw err;
  });
  return jszipPromise;
}

/**
 * Read text from <body data-*> attribute (replacement for i18n.js).
 * key 'success' → reads data-toast-success
 */
export function tx(key, fallback = '') {
  const ds = document.body.dataset;
  const dsKey = `toast${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  return ds[dsKey] ?? fallback ?? key;
}

/**
 * Toast helper. Reads container #toastStack.
 */
export function toast(msg, type = 'info', ttl = 4500) {
  const stack = document.getElementById('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' toast--error' :
                            type === 'warn' ? ' toast--warn' :
                            type === 'success' ? ' toast--success' : '');
  // La pila es aria-live="polite"; un error debe interrumpir al lector de
  // pantalla en vez de esperar turno.
  if (type === 'error') el.setAttribute('role', 'alert');
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 220ms ease';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 240);
  }, ttl);
}

/**
 * Imágenes dentro de un evento de pegado. Una captura de pantalla llega como
 * fichero sin nombre útil, así que se le pone uno.
 */
export function imagesFromPaste(event) {
  const items = Array.from(event.clipboardData?.items || []);
  const out = [];
  let i = 0;
  for (const item of items) {
    if (item.kind !== 'file' || !ACCEPTED_TYPES.has(item.type)) continue;
    const file = item.getAsFile();
    if (!file) continue;
    const ext = item.type.split('/')[1].replace('jpeg', 'jpg');
    out.push(file.name && file.name !== 'image.png'
      ? file
      : new File([file], `pegada_${Date.now()}${i++ ? '_' + i : ''}.${ext}`, { type: item.type }));
  }
  return out;
}

/**
 * Tamaño legible. Sin cadena que traducir: solo el separador decimal cambia,
 * y ese sale del idioma del documento.
 */
export function formatBytes(bytes) {
  const idioma = document.documentElement.lang || 'es';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${new Intl.NumberFormat(idioma, { maximumFractionDigits: 1 }).format(mb)} MB`;
}

/**
 * Swap or append extension on a filename.
 */
export function swapExt(name, newExt) {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  return `${base}.${newExt}`;
}

/**
 * Reserva un nombre de salida único dentro del lote. Dos ficheros distintos
 * pueden dar el mismo nombre al convertir (a.png y a.jpg → a.jpg); sin esto el
 * segundo pisa al primero dentro del ZIP y el usuario pierde una imagen.
 */
export function reserveName(used, name) {
  if (!used.has(name)) { used.add(name); return name; }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let i = 2;
  let candidate;
  do { candidate = `${base}-${i++}${ext}`; } while (used.has(candidate));
  used.add(candidate);
  return candidate;
}

/**
 * Generate unique random filename img_XXXXX.ext.
 */
export function uniqueName(used, ext = 'jpg') {
  let n;
  do { n = `img_${randInt(10000, 99999)}.${ext}`; } while (used.has(n));
  used.add(n);
  return n;
}
