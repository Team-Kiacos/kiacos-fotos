/* Utilidades comunes de las pruebas. Sin dependencias más allá de Playwright:
   el servidor estático va incluido para que no haga falta levantar nada. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');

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
