/* Comprobaciones estáticas, sin navegador. El sitio mantiene cinco idiomas a
   mano; esto vigila que no se descuelguen entre sí ni queden enlaces rotos.

   Uso:  node tests/content.mjs
*/
import { readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, reporter } from './lib.mjs';

const LANGS = ['es', 'en', 'fr', 'de', 'eu'];
const PAGES = [
  ...LANGS.map(l => `${l}/index.html`),
  ...['es/terminos', 'en/terms', 'fr/conditions', 'de/agb', 'eu/baldintzak',
      'es/privacidad', 'en/privacy', 'fr/confidentialite', 'de/datenschutz',
      'eu/pribatutasuna'].map(p => `${p}/index.html`),
  'index.html', '404.html',
];
const BASE = 'https://fotos.kiacos.com';
const r = reporter();
const read = (p) => readFile(join(ROOT, p), 'utf8');
const exists = async (p) => { try { await access(join(ROOT, p)); return true; } catch { return false; } };

/* Igual que sirve Firebase: cleanUrls y sin barra final. */
async function resolves(url) {
  const rel = url.replace(/^\//, '');
  if (rel === '') return exists('index.html');
  return (await exists(rel)) || (await exists(`${rel}/index.html`)) || (await exists(`${rel}.html`));
}

const html = Object.fromEntries(await Promise.all(PAGES.map(async p => [p, await read(p)])));

/* ---------------- 1. Enlaces y recursos internos ---------------- */
r.section('Enlaces y recursos internos');
const rotos = [];
for (const [page, t] of Object.entries(html)) {
  for (const m of t.matchAll(/(?:href|src)="(\/[^"#?]*)"/g)) {
    if (!(await resolves(m[1]))) rotos.push(`${page} → ${m[1]}`);
  }
}
r.ok(rotos.length === 0, `todos los enlaces internos existen${rotos.length ? '\n     ' + rotos.join('\n     ') : ''}`);

const conBarra = Object.entries(html)
  .flatMap(([page, t]) => [...t.matchAll(/href="(\/[a-z]{2}(?:\/[a-z]+)?\/)"/g)].map(m => `${page} → ${m[1]}`));
r.ok(conBarra.length === 0,
     `sin barra final (Firebase la redirige con un 301)${conBarra.length ? '\n     ' + conBarra.join('\n     ') : ''}`);

const terceros = Object.entries(html)
  .filter(([, t]) => /(?:href|src)="https:\/\/fonts\.(?:googleapis|gstatic)\.com|url\(https:\/\/fonts\./.test(t))
  .map(([p]) => p);
r.ok(terceros.length === 0, `nadie carga tipografías de terceros${terceros.length ? ' — ' + terceros : ''}`);

/* ---------------- 1b. Etiquetas equilibradas ---------------- */
r.section('Estructura del HTML');
const VACIAS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
                        'link', 'meta', 'param', 'source', 'track', 'wbr']);
function desequilibrios(t) {
  const limpio = t.replace(/<!--[\s\S]*?-->/g, '')
                  .replace(/<script[\s\S]*?<\/script>/gi, '')
                  .replace(/<style[\s\S]*?<\/style>/gi, '')
                  .replace(/<svg[\s\S]*?<\/svg>/gi, '');
  const pila = [], fallos = [];
  for (const m of limpio.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    const [, cierre, tag, attrs, auto] = m;
    const t2 = tag.toLowerCase();
    if (VACIAS.has(t2) || auto === '/' || t2 === '!doctype') continue;
    if (cierre) {
      const abierto = pila.pop();
      if (abierto !== t2) fallos.push(`</${t2}> cierra <${abierto || 'nada'}>`);
    } else pila.push(t2);
  }
  return fallos.concat(pila.filter(x => !['html', 'head', 'body'].includes(x)).map(x => `<${x}> sin cerrar`));
}
for (const [page, t] of Object.entries(html)) {
  const fallos = desequilibrios(t);
  r.ok(fallos.length === 0, `${page} · etiquetas equilibradas${fallos.length ? ' — ' + fallos.slice(0, 3) : ''}`);
}
// Un único <main>, que es lo que ancla el resto del contenido.
for (const [page, t] of Object.entries(html)) {
  if (page === 'index.html') continue;   // la raíz solo redirige
  r.ok((t.match(/<main[\s>]/g) || []).length === 1, `${page} · tiene un solo <main>`);
}

/* ---------------- 2. JSON-LD ---------------- */
r.section('Datos estructurados');
const unescape = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');

for (const lang of LANGS) {
  const t = html[`${lang}/index.html`];
  const bloques = [...t.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => m[1]);
  let faq = null, valido = true;
  for (const b of bloques) {
    try { const d = JSON.parse(b); if (d['@type'] === 'FAQPage') faq = d; }
    catch { valido = false; }
  }
  r.ok(valido && bloques.length === 2, `/${lang} · los dos bloques JSON-LD son válidos`);
  if (!faq) { r.ok(false, `/${lang} · falta el FAQPage`); continue; }

  const seccion = t.match(/<section class="content-section faq[^"]*"[^>]*>([\s\S]*?)<\/section>/)[1];
  const visible = [...seccion.matchAll(/<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)]
    .map(m => [unescape(m[1].trim()), unescape(m[2].trim())]);
  const desajustes = faq.mainEntity.filter((e, i) =>
    !visible[i] || unescape(e.name) !== visible[i][0] ||
    unescape(e.acceptedAnswer.text) !== visible[i][1]);
  r.ok(desajustes.length === 0,
       `/${lang} · el FAQPage coincide con la FAQ visible${desajustes.length ? ' — falla la ' + (faq.mainEntity.indexOf(desajustes[0]) + 1) + 'ª' : ''}`);
}

/* ---------------- 3. Paridad entre idiomas ---------------- */
r.section('Paridad entre los cinco idiomas');
const claves = (t) => new Set([...t.matchAll(/\n\s+(data-(?:toast|ad|cv|ed)-[a-z-]+)=/g)].map(m => m[1]));
const ref = claves(html['es/index.html']);
for (const lang of LANGS.slice(1)) {
  const k = claves(html[`${lang}/index.html`]);
  const faltan = [...ref].filter(x => !k.has(x));
  const sobran = [...k].filter(x => !ref.has(x));
  r.ok(faltan.length === 0 && sobran.length === 0,
       `/${lang} · mismas cadenas que /es${faltan.length ? ' · faltan ' + faltan : ''}${sobran.length ? ' · sobran ' + sobran : ''}`);
}
const todosLosIds = (t) => [...t.matchAll(/\sid="([A-Za-z0-9_-]+)"/g)].map(m => m[1]);
const ids = (t) => new Set(todosLosIds(t));
for (const [page, t] of Object.entries(html)) {
  const lista = todosLosIds(t);
  const repes = [...new Set(lista.filter((x, i) => lista.indexOf(x) !== i))];
  r.ok(repes.length === 0, `${page} · sin identificadores repetidos${repes.length ? ' — ' + repes : ''}`);
}
const refIds = ids(html['es/index.html']);
for (const lang of LANGS.slice(1)) {
  const d = [...refIds].filter(x => !ids(html[`${lang}/index.html`]).has(x));
  r.ok(d.length === 0, `/${lang} · mismos identificadores que /es${d.length ? ' · faltan ' + d : ''}`);
}

/* ---------------- 4. hreflang y canonical ---------------- */
r.section('hreflang y canonical');
for (const [page, t] of Object.entries(html)) {
  if (page === 'index.html' || page === '404.html') continue;
  const canon = t.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  const alts = [...t.matchAll(/<link rel="alternate" hreflang="([a-z-]+)" href="([^"]+)"/g)];
  // Contar coincidencias no basta: cinco etiquetas pueden ser cuatro idiomas y
  // uno repetido, y entonces una traducción se queda sin alternate sin que nada
  // avise. Se compara el juego de idiomas con LANGS.
  const idiomas = alts.map(m => m[1]).filter(l => l !== 'x-default');
  const juego = new Set(idiomas);
  const faltan = LANGS.filter(l => !juego.has(l));
  const repetidos = [...new Set(idiomas.filter((l, i) => idiomas.indexOf(l) !== i))];
  const sobran = [...juego].filter(l => !LANGS.includes(l));
  const queja = [faltan.length ? 'faltan ' + faltan : '', repetidos.length ? 'repetidos ' + repetidos : '',
                 sobran.length ? 'sobran ' + sobran : ''].filter(Boolean).join(', ');
  r.ok(!!canon && faltan.length === 0 && repetidos.length === 0 && sobran.length === 0 &&
       alts.some(m => m[1] === 'x-default'),
       `${page} · canonical + hreflang a los cinco idiomas + x-default${queja ? ' — ' + queja : ''}`);
  r.ok(alts.some(m => m[2] === canon), `${page} · el canonical aparece entre sus alternates`);
}

/* ---------------- 5. Sitemap ---------------- */
r.section('Sitemap');
const sitemap = await read('sitemap.xml');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
r.ok(locs.length === 15, `las 15 URL públicas están listadas (${locs.length})`);
const malas = [];
for (const loc of locs) {
  if (!loc.startsWith(BASE)) { malas.push(loc); continue; }
  if (!(await resolves(loc.slice(BASE.length)))) malas.push(loc);
}
r.ok(malas.length === 0, `todas apuntan a una página real${malas.length ? ' — ' + malas : ''}`);
const canonicos = new Set(Object.entries(html)
  .filter(([p]) => p !== 'index.html' && p !== '404.html')
  .map(([, t]) => t.match(/<link rel="canonical" href="([^"]+)"/)[1]));
const ausentes = [...canonicos].filter(c => !locs.includes(c));
r.ok(ausentes.length === 0, `ninguna página canónica se queda fuera${ausentes.length ? ' — ' + ausentes : ''}`);

/* ---------------- 5b. Páginas legales ---------------- */
r.section('Páginas legales');
for (const [page, t] of Object.entries(html)) {
  if (!/\/(terminos|terms|conditions|agb|baldintzak|privacidad|privacy|confidentialite|datenschutz|pribatutasuna)\//.test(page)) continue;
  const lang = page.split('/')[0];
  r.ok(t.includes(`og-image-${lang}.png`), `${page} · tarjeta social propia`);
  // El selector de idioma es un <details>, sin JS: sus cinco enlaces tienen que
  // coincidir con los hreflang de la misma página.
  const menu = t.match(/<details class="menu">([\s\S]*?)<\/details>/)?.[1] || '';
  const enlaces = [...menu.matchAll(/class="menu__item[^"]*" href="([^"]+)"/g)].map(m => m[1]);
  const alternates = [...t.matchAll(/<link rel="alternate" hreflang="(?!x-default)[a-z]+" href="https:\/\/fotos\.kiacos\.com([^"]+)"/g)]
    .map(m => m[1]);
  r.ok(enlaces.length === 5 && alternates.every(a => enlaces.includes(a)),
       `${page} · el selector lleva a las cinco traducciones`);
  r.ok((menu.match(/is-current/g) || []).length === 1, `${page} · marca el idioma actual`);
}
const p404 = html['404.html'];
r.ok(LANGS.every(l => p404.includes(`href="/${l}"`)), '404.html · enlaza los cinco idiomas');

/* ---------------- 6. Metadatos sociales ---------------- */
r.section('Metadatos sociales');
const faltanMeta = [];
for (const lang of LANGS) {
  const t = html[`${lang}/index.html`];
  const og = t.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  r.ok(og === `${BASE}/og-image-${lang}.png`, `/${lang} · og:image propio (${og})`);
  r.ok(await exists(`og-image-${lang}.png`), `/${lang} · el fichero existe`);
  for (const p of ['og:site_name', 'og:image:width', 'og:image:alt', 'twitter:image:alt']) {
    if (!t.includes(`"${p}"`)) faltanMeta.push(`${lang}:${p}`);
  }
}
r.ok(faltanMeta.length === 0,
     `og:site_name, dimensiones y textos alternativos presentes${faltanMeta.length ? ' — faltan ' + faltanMeta : ''}`);

/* ---------------- 7. Despliegue ---------------- */
r.section('Despliegue (firebase.json)');
const fb = JSON.parse(await read('firebase.json'));
const hosting = fb.hosting[0];

/* Traduce los globs que usa firebase.json (**, *, @(a|b)) a una expresión
   regular. No cubre todo el lenguaje de globs, solo lo que hay en el fichero. */
function globARegExp(patron) {
  const escapa = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let re = '';
  for (let i = 0; i < patron.length; i++) {
    if (patron[i] === '@' && patron[i + 1] === '(') {
      const cierre = patron.indexOf(')', i);
      re += '(?:' + patron.slice(i + 2, cierre).split('|').map(escapa).join('|') + ')';
      i = cierre;
    } else if (patron[i] === '*' && patron[i + 1] === '*') {
      re += '.*'; i++;
    } else if (patron[i] === '*') {
      re += '[^/]*';
    } else {
      re += escapa(patron[i]);
    }
  }
  return new RegExp(`^${re}$`);
}
const cacheDe = (ruta) => (hosting.headers || [])
  .filter(regla => globARegExp(regla.source).test(ruta))
  .flatMap(regla => regla.headers.filter(h => h.key.toLowerCase() === 'cache-control').map(h => h.value));

// Ni /js ni /css llevan hash en la ruta, así que no se pueden cachear como si
// fueran inmutables: quien tenga la hoja vieja recibe el HTML nuevo y se queda
// sin fuentes (el @font-face vive dentro de critical.css) o con módulos cuya
// API ya no casa. Tienen que revalidar.
const sinVersion = ['/js/main.js', '/js/modules/editor.js', '/css/critical.css', '/css/base.css'];
const eternas = [];
for (const ruta of sinVersion) {
  for (const valor of cacheDe(ruta)) {
    const edad = Number(valor.match(/max-age=(\d+)/)?.[1] ?? 0);
    if (/immutable/.test(valor) || edad > 300) eternas.push(`${ruta}: ${valor}`);
  }
}
r.ok(eternas.length === 0, `js y css revalidan${eternas.length ? ' — ' + eternas : ''}`);

// Las reglas de cabeceras casan contra la ruta pedida, y las URL públicas son
// limpias: /es no acaba en .html, así que la regla de los cinco minutos no las
// alcanzaba y salían sin Cache-Control ninguno.
const sinCache = locs.map(l => l.slice(BASE.length) || '/').filter(ruta => cacheDe(ruta).length === 0);
r.ok(sinCache.length === 0, `las 15 URL públicas llevan Cache-Control${sinCache.length ? ' — ' + sinCache : ''}`);

// Una rewrite comodín deja el estado de cualquier URL desconocida en manos de
// un caso especial: que el destino sea justo 404.html. Sin ella, Firebase sirve
// 404.html con estado 404 por su cuenta.
const comodines = (hosting.rewrites || []).filter(rw => rw.source === '**');
r.ok(comodines.length === 0,
     `sin rewrite comodín${comodines.length ? ' — ' + JSON.stringify(comodines) : ''}`);

/* ---------------- Cierre ---------------- */
console.log(r.fails ? `\n\x1b[31m${r.fails} comprobaciones fallidas\x1b[0m` : '\n\x1b[32mTodo correcto\x1b[0m');
process.exit(r.fails ? 1 : 0);
