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
  // Se cuenta lo revisado: si el barrido no llega a mirar nada (la página no
  // pintó, el filtro se pasó de listo) «cero infractores» no significa nada.
  let revisados = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent || exento(el)) continue;
    const texto = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
    if (!texto) continue;
    revisados++;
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
  return { revisados, fallos: out };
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
  // La salida sale recortada por los cuatro bordes: comparar (x,y) con (x,y)
  // enfrenta trozos distintos de la foto y devuelve «difieren casi todos los
  // píxeles» aunque no se haya tocado un solo color. El recorte es centrado y
  // sin reducción (las imágenes de prueba no llegan al límite), así que se
  // compensa desplazando la entrada media diferencia de tamaño.
  const ox = Math.round((A.width - B.width) / 2);
  const oy = Math.round((A.height - B.height) / 2);
  // Los bordes llevan medio píxel de remuestreo del recorte: no se miden.
  const M = 4;
  let distintos = 0, suma = 0, total = 0;
  for (let y = M; y < B.height - M; y += 2) {
    for (let x = M; x < B.width - M; x += 2) {
      const ax = x + ox, ay = y + oy;
      if (ax < 0 || ay < 0 || ax >= A.width || ay >= A.height) continue;
      const ia = (ay * A.width + ax) * 4, ib = (y * B.width + x) * 4;
      const d = Math.abs(A.data[ia] - B.data[ib]) + Math.abs(A.data[ia + 1] - B.data[ib + 1]) +
                Math.abs(A.data[ia + 2] - B.data[ib + 2]);
      if (d > 0) distintos++;
      suma += d / 3;
      total++;
    }
  }
  return { fraccionDistinta: distintos / total, diferenciaMedia: suma / total,
           desplazamiento: [ox, oy],
           dims: [[A.width, A.height], [B.width, B.height]] };
}, [Array.from(a), Array.from(b)]);

/* Lee la cabecera de un .ico. La codificación es binaria y a mano
   (js/modules/ico.js), así que conviene comprobarla byte a byte. */
export function parseIco(buf) {
  const problemas = [];
  if (buf.readUInt16LE(0) !== 0) problemas.push('reservado != 0');
  if (buf.readUInt16LE(2) !== 1) problemas.push('tipo != 1 (ICO)');
  const n = buf.readUInt16LE(4);
  const entradas = [];
  for (let i = 0; i < n; i++) {
    const p = 6 + i * 16;
    const ancho = buf.readUInt8(p) || 256;       // 0 significa 256
    const alto = buf.readUInt8(p + 1) || 256;
    const bytes = buf.readUInt32LE(p + 8);
    const offset = buf.readUInt32LE(p + 12);
    if (offset + bytes > buf.length) problemas.push(`entrada ${i}: se sale del fichero`);
    const carga = buf.subarray(offset, offset + bytes);
    const esPng = carga.length > 8 && carga.readUInt32BE(0) === 0x89504e47;
    const esDib = carga.length > 4 && carga.readUInt32LE(0) === 40;
    if (!esPng && !esDib) problemas.push(`entrada ${i}: la carga no es ni PNG ni DIB`);
    if (ancho < 64 && !esDib) problemas.push(`entrada ${i} (${ancho}px): debería ser DIB`);
    if (ancho >= 64 && !esPng) problemas.push(`entrada ${i} (${ancho}px): debería ser PNG`);
    if (buf.readUInt16LE(p + 6) !== 32) problemas.push(`entrada ${i}: no declara 32 bits`);
    entradas.push({ ancho, alto, bytes, offset, tipo: esPng ? 'png' : 'dib', carga });
  }
  // Las cargas no pueden solaparse ni pisar la cabecera.
  const orden = [...entradas].sort((a, b) => a.offset - b.offset);
  let fin = 6 + n * 16;
  for (const e of orden) {
    if (e.offset < fin) problemas.push(`la entrada de ${e.ancho}px se solapa con lo anterior`);
    fin = e.offset + e.bytes;
  }
  return { n, entradas, problemas };
}

/* Filas totalmente transparentes de un DIB BGRA de 32 bits, contadas por arriba
   y por abajo (los datos van de abajo arriba). Delata si la imagen se estiró en
   vez de encajarse conservando la proporción. */
export function bandasTransparentes(dib, lado) {
  const px = 40;
  const vacia = (fila) => {
    for (let x = 0; x < lado; x++) if (dib[px + (fila * lado + x) * 4 + 3] !== 0) return false;
    return true;
  };
  let abajo = 0, arriba = 0;
  while (abajo < lado && vacia(abajo)) abajo++;
  while (arriba < lado - abajo && vacia(lado - 1 - arriba)) arriba++;
  return { arriba, abajo };  // «abajo» en el fichero = arriba en pantalla
}

/* Fracción del ancho que ocupa lo blanco (el texto sobreimpreso) dentro de una
   imagen. Sirve para comparar la vista previa con el fichero exportado. */
export const anchoDeLoBlanco = (page, bytes, tipo) => page.evaluate(async ([b, t]) => {
  const bmp = await createImageBitmap(new Blob([new Uint8Array(b)], { type: t }));
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const cx = c.getContext('2d');
  cx.drawImage(bmp, 0, 0);
  const d = cx.getImageData(0, 0, c.width, c.height).data;
  let min = c.width, max = 0;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) { if (x < min) min = x; if (x > max) max = x; }
    }
  }
  return max > min ? (max - min) / c.width : 0;
}, [Array.from(bytes), tipo]);

export const anchoDeLoBlancoEnLienzo = (page) => page.evaluate(() => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let min = c.width, max = 0;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) { if (x < min) min = x; if (x > max) max = x; }
    }
  }
  return max > min ? (max - min) / c.width : 0;
});

/* Finge un navegador sin ctx.filter (Safari anterior a 16.4) para ejercitar los
   caminos de respaldo a nivel de píxel. */
export const sinCtxFilter = (page) => page.addInitScript(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...a) {
    const ctx = orig.apply(this, a);
    if (ctx && 'filter' in ctx) {
      Object.defineProperty(ctx, 'filter', { get: () => 'none', set: () => {}, configurable: true });
    }
    return ctx;
  };
});

/* Color medio del lienzo del editor, muestreado. */
export const colorMedio = (page) => page.evaluate(() => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 40) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
});

/* Texto recortado por un overflow oculto (y sin elipsis, que sí es intencional).
   Es como se descubrió que las pestañas en euskera se partían por la mitad. */
export const textoCortado = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent) continue;
    const cs = getComputedStyle(el);
    if (!['hidden', 'clip'].includes(cs.overflowX) || cs.textOverflow === 'ellipsis') continue;
    // El patrón «solo para lectores de pantalla» recorta a 1×1 a propósito.
    if (el.clientWidth <= 1 && el.clientHeight <= 1) continue;
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
      out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} ` +
               `"${el.textContent.trim().slice(0, 30)}"`);
    }
  }
  return [...new Set(out)];
});

/* Simula pegar una imagen construyendo el ClipboardEvent dentro de la página:
   Playwright no puede escribir imágenes en el portapapeles del sistema. */
export const pegarImagen = (page, bytes, tipo = 'image/png') => page.evaluate(([b, t]) => {
  const dt = new DataTransfer();
  dt.items.add(new File([new Uint8Array(b)], 'image.png', { type: t }));
  document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, [Array.from(bytes), tipo]);
