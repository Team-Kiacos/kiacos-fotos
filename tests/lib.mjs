/* Utilidades comunes de las pruebas. Sin dependencias más allá de Playwright:
   el servidor estático va incluido para que no haga falta levantar nada. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* Playwright se carga solo cuando hace falta: content.mjs no lo necesita y
   así corre en CI sin instalar nada. */
export function getChromium() {
  try {
    return require('playwright').chromium;
  } catch {
    console.error('Falta Playwright. Instálalo con:  npm i -D playwright && npx playwright install chromium');
    process.exit(2);
  }
}

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
};

/* Sirve el sitio imitando a Firebase: cleanUrls y sin barra final. */
export function serve() {
  const server = createServer(async (req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const rel = normalize(url).replace(/^(\.\.[/\\])+/, '');
    const candidates = [join(ROOT, rel), join(ROOT, rel, 'index.html'), join(ROOT, rel + '.html')];
    for (const file of candidates) {
      try {
        if (!(await stat(file)).isFile()) continue;
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
        res.end(body);
        return;
      } catch { /* siguiente candidato */ }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404');
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ base: `http://127.0.0.1:${port}`, close: () => new Promise(r => server.close(r)) });
    });
  });
}

/* Marcador de resultado. Devuelve el número de fallos acumulados. */
export function reporter() {
  let fails = 0;
  return {
    ok(cond, msg) {
      console.log((cond ? '  \x1b[32mOK\x1b[0m   ' : '  \x1b[31mFALLA\x1b[0m ') + msg);
      if (!cond) fails++;
    },
    section(name) { console.log(`\n\x1b[1m${name}\x1b[0m`); },
    get fails() { return fails; },
  };
}

/* Genera una imagen de prueba dentro de la propia página (sin ficheros
   binarios en el repo). `alpha` deja la mitad inferior transparente. */
export async function makeImage(page, { w = 300, h = 300, type = 'image/png', alpha = false } = {}) {
  const bytes = await page.evaluate(async ([w, h, type, alpha]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#2b6cb0'); g.addColorStop(1, '#c05621');
    x.fillStyle = g;
    x.fillRect(0, 0, w, alpha ? Math.round(h / 2) : h);
    const blob = await new Promise(r => c.toBlob(r, type, 0.92));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, [w, h, type, alpha]);
  return Buffer.from(bytes);
}

export const upload = (page, id, name, buffer, mimeType) =>
  page.setInputFiles(`#${id}`, [{ name, mimeType, buffer }]);

/* Cuenta píxeles del lienzo del editor por color: sirve para afirmar que algo
   se ha dibujado o borrado sin depender del estado interno del módulo.
   `bright` = texto blanco · `accent` = naranja del marco de selección. */
const countPixels = (page, kind) => page.evaluate((k) => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
    if (k === 'bright' ? (r > 200 && g > 200 && b > 200)
                       : (r > 200 && g > 80 && g < 170 && b < 110)) n++;
  }
  return n;
}, kind);

export const brightPixels = (page) => countPixels(page, 'bright');
export const accentPixels = (page) => countPixels(page, 'accent');

/* Contraste WCAG AA del texto visible. Devuelve solo lo que no llega al mínimo,
   saltándose lo que la norma exime: controles deshabilitados y lo marcado como
   decorativo (aria-hidden o los separadores del pie). */
export const contrastFailures = (page) => page.evaluate(() => {
  const chan = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = ([r, g, b]) => 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  const parse = c => (c.match(/[\d.]+/g) || []).slice(0, 4).map(Number);
  const fondo = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c.length === 3 || (c[3] ?? 1) > 0.9) return c.slice(0, 3);
    }
    return [26, 26, 26];
  };
  const exento = (el) => el.closest('[aria-hidden="true"], .ads-slot, .sep') ||
                         el.closest(':disabled, [disabled]');
  const out = [];
  const vistos = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent || exento(el)) continue;
    const texto = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
    if (!texto) continue;
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const bg = fondo(el);
    const fg0 = parse(cs.color);
    const a = fg0[3] ?? 1;
    const fg = [0, 1, 2].map(i => Math.round(fg0[i] * a + bg[i] * (1 - a)));
    const [hi, lo] = [lum(fg), lum(bg)].sort((m, n) => n - m);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const grande = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const minimo = grande ? 3 : 4.5;
    const clave = el.tagName + (el.className || '') + size;
    if (ratio < minimo && !vistos.has(clave)) {
      vistos.add(clave);
      out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} ${size}px ` +
               `${ratio.toFixed(2)}:1 (mín. ${minimo}) — "${texto.slice(0, 40)}"`);
    }
  }
  return out;
});

/* ¿Se puede pinchar cada asa del recorte, o hay algo encima? Es justo lo que
   fallaba: el velo del diálogo y el overflow del lienzo las tapaban. */
export const cropHandlesReachable = (page) => page.evaluate(() => {
  const asas = [...document.querySelectorAll('.crop-overlay__handle')];
  const tapadas = asas.filter(el => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== el;
  }).map(el => el.dataset.h);
  return { total: asas.length, tapadas };
});

/* Mete un segmento APP1 con EXIF (mínimo pero válido) justo detrás del SOI de
   un JPEG. Sirve para comprobar de verdad que el anti-duplicado lo borra:
   canvas.toBlob no conserva metadatos, pero eso hay que demostrarlo. */
export function withFakeExif(jpeg) {
  const tiff = Buffer.concat([
    Buffer.from('II', 'latin1'), Buffer.from([0x2a, 0x00]),   // little endian, magic 42
    Buffer.from([0x08, 0x00, 0x00, 0x00]),                    // offset del IFD0
    Buffer.from([0x00, 0x00]),                                // 0 entradas
    Buffer.from([0x00, 0x00, 0x00, 0x00]),                    // sin IFD siguiente
  ]);
  const cuerpo = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const cab = Buffer.alloc(4);
  cab.writeUInt16BE(0xffe1, 0);
  cab.writeUInt16BE(cuerpo.length + 2, 2);                    // la longitud se incluye a sí misma
  return Buffer.concat([jpeg.subarray(0, 2), cab, cuerpo, jpeg.subarray(2)]);
}

export const tieneExif = (buf) => buf.includes(Buffer.from('Exif\0\0', 'latin1'));

/* Decodifica dos imágenes en la página y devuelve qué fracción de píxeles
   difiere y cuánto, para distinguir «cambió el hash» de «se ve distinta». */
export const compararPixeles = (page, a, b) => page.evaluate(async ([ba, bb]) => {
  const pintar = async (bytes, tipo) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: tipo }));
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    return c.getContext('2d').getImageData(0, 0, c.width, c.height);
  };
  const A = await pintar(ba, 'image/jpeg');
  const B = await pintar(bb, 'image/jpeg');
  const w = Math.min(A.width, B.width), h = Math.min(A.height, B.height);
  let distintos = 0, suma = 0, total = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const ia = (y * A.width + x) * 4, ib = (y * B.width + x) * 4;
      const d = Math.abs(A.data[ia] - B.data[ib]) + Math.abs(A.data[ia + 1] - B.data[ib + 1]) +
                Math.abs(A.data[ia + 2] - B.data[ib + 2]);
      if (d > 0) distintos++;
      suma += d / 3;
      total++;
    }
  }
  return { fraccionDistinta: distintos / total, diferenciaMedia: suma / total,
           dims: [[A.width, A.height], [B.width, B.height]] };
}, [Array.from(a), Array.from(b)]);
