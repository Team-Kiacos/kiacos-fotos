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

/* Igual que sirve Cloudflare con drop-trailing-slash: rutas limpias y sin barra final. */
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
     `sin barra final (Cloudflare la redirige)${conBarra.length ? '\n     ' + conBarra.join('\n     ') : ''}`);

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
r.section('Despliegue (_headers y .assetsignore)');

/* Lee `_headers` con la semántica de Cloudflare: cada regla que casa con la ruta suma sus
   cabeceras en orden, `! Nombre` quita lo que pusieron las anteriores y, si dos reglas ponen
   la misma, los valores se unen con coma. `*` casa con cualquier cosa, barras incluidas. */
const reglas = [];
for (const linea of (await read('_headers')).split('\n')) {
  if (!linea.trim() || linea.trimStart().startsWith('#')) continue;
  if (!/^\s/.test(linea)) { reglas.push({ patron: linea.trim(), ops: [] }); continue; }
  const t = linea.trim();
  if (t.startsWith('! ')) reglas.at(-1).ops.push({ quita: t.slice(2).trim().toLowerCase() });
  else { const i = t.indexOf(':'); reglas.at(-1).ops.push({ pon: t.slice(0, i).trim().toLowerCase(), valor: t.slice(i + 1).trim() }); }
}
const patronARegExp = (p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
function cacheDe(ruta) {
  const cab = new Map();
  for (const regla of reglas) {
    if (!patronARegExp(regla.patron).test(ruta)) continue;
    for (const op of regla.ops) {
      if (op.quita) cab.delete(op.quita);
      else cab.set(op.pon, cab.has(op.pon) ? `${cab.get(op.pon)}, ${op.valor}` : op.valor);
    }
  }
  return cab.has('cache-control') ? [cab.get('cache-control')] : [];
}

// Ni /js ni /css llevan hash en la ruta, así que no se pueden cachear como si
// fueran inmutables: quien tenga la hoja vieja recibe el HTML nuevo y se queda
// sin fuentes (el @font-face vive dentro de critical.css) o con módulos cuya
// API ya no casa. Tienen que revalidar.
const sinVersion = ['/js/main.js', '/js/modules/editor.js', '/css/critical.css', '/css/base.css'];
const eternas = [];
for (const ruta of sinVersion) {
  for (const valor of cacheDe(ruta)) {
    const edad = Number(valor.match(/max-age=(\d+)/)?.[1] ?? 0);
    if (/immutable/.test(valor) || edad > 300 || valor.includes(',  ') || /max-age=.*max-age=/.test(valor)) eternas.push(`${ruta}: ${valor}`);
  }
}
r.ok(eternas.length === 0, `js y css revalidan${eternas.length ? ': ' + eternas : ''}`);

// Las URL públicas son limpias (/es no acaba en .html): tienen que llevar igualmente
// un único Cache-Control, sin valores unidos por solaparse dos reglas.
const sinCache = locs.map(l => l.slice(BASE.length) || '/')
  .filter(ruta => cacheDe(ruta).length !== 1 || /max-age=.*max-age=/.test(cacheDe(ruta)[0]));
r.ok(sinCache.length === 0, `las 15 URL públicas llevan un Cache-Control${sinCache.length ? ': ' + sinCache : ''}`);

// Lo que no es la web no se publica.
const ignorado = (await read('.assetsignore')).split('\n').map(l => l.trim());
const faltan = ['.git', 'tests', '_source', 'README.md', 'wrangler.jsonc'].filter(x => !ignorado.includes(x));
r.ok(faltan.length === 0, `.assetsignore deja fuera repo, pruebas y fuentes${faltan.length ? ': falta ' + faltan : ''}`);

/* ---------------- 8. Las cifras del texto contra las del código ---------------- */
/* Ya han aparecido tres textos que decían un número distinto del que hace el
   código (el recorte, la calidad JPEG, el ruido). Se leen las constantes de los
   módulos y se comprueba que las cifras que ve el usuario, en los cinco idiomas
   y también dentro del JSON-LD, son esas y no otras. */
r.section('Cifras del texto contra el código');
const antidupJs = await read('js/modules/antidup.js');
const canvasJs = await read('js/modules/canvas-utils.js');

const saca = (fuente, patron, nombre) => {
  const m = fuente.match(patron);
  if (!m) { r.ok(false, `no encuentro en el código: ${nombre}`); return null; }
  return m.slice(1);
};
// Un número puede escribirse con coma o con punto según el idioma, y los
// guiones de los rangos son rayas en unos sitios y guiones en otros.
const comoSeEscribe = (n) => [n.replace('.', ','), n.replace(',', '.')];
const normaliza = (t) => t.replace(/[\u2010-\u2015]/g, '-').replace(/\u00a0/g, ' ');

const cifras = [];
const calidad = saca(antidupJs, /outMime === 'image\/png' \? undefined : ([\d.]+)/, 'calidad JPEG del anti-duplicado');
if (calidad) cifras.push({ que: 'calidad JPEG del anti-duplicado', formas: comoSeEscribe(calidad[0]) });
const recorte = saca(antidupJs, /opts\.crop \? rnd\(([\d.]+), ([\d.]+)\)/, 'recorte aleatorio');
// Sin el signo de porcentaje: en euskera va delante del número («% 1-3»).
if (recorte) cifras.push({ que: 'recorte por borde',
  formas: [`${+recorte[0] * 100}-${+recorte[1] * 100}`] });
const giro = saca(antidupJs, /opts\.rotateMin \? \(signed\(([\d.]+), ([\d.]+)\)/, 'rotación mínima');
if (giro) cifras.push({ que: 'rotación mínima',
  formas: [`${giro[0].replace('.', ',')}-${giro[1].replace('.', ',')}`, `${giro[0]}-${giro[1]}`] });
const ruido = saca(antidupJs, /const n = Math\.round\(rnd\(-(\d+), (\d+)\)\)/, 'ruido');
if (ruido) cifras.push({ que: 'ruido', formas: [`±${ruido[0]}`] });
const jitter = saca(antidupJs, /const b = 1 \+ signed\(([\d.]+), ([\d.]+)\)/, 'variación de color');
if (jitter) cifras.push({ que: 'variación de color',
  formas: [`${(+jitter[0] * 100).toString().replace('.', ',')}-${(+jitter[1] * 100).toString().replace('.', ',')}`,
           `${+jitter[0] * 100}-${+jitter[1] * 100}`] });
const mpx = saca(canvasJs, /export const MAX_PIXELS = (\d+)_?(\d*)_?(\d*)/, 'tope de megapíxeles');
if (mpx) cifras.push({ que: 'tope de megapíxeles', formas: [String(mpx[0])] });
// El lado máximo no se escribe en el HTML: el aviso lleva un %n que rellena el
// código con MAX_SIDE_SAFE. Lo que hay que vigilar es que el hueco siga ahí, o
// el usuario leería «reducida a px».
const lado = saca(canvasJs, /export const MAX_SIDE_SAFE = (\d+)/, 'lado máximo seguro');
const sinHueco = LANGS.filter(l => !/data-toast-info-downscaled="[^"]*%n[^"]*"/.test(html[`${l}/index.html`]));
r.ok(!!lado && sinHueco.length === 0,
     `el aviso de reducción deja hueco para el lado máximo (${lado ? lado[0] : '?'} px)` +
     `${sinHueco.length ? ' — sin %n en ' + sinHueco : ''}`);
// Y el tope no reduce «el lado»: reduce el LADO MÁS LARGO, porque
// computeSafeScale divide entre Math.max(ancho, alto). Decirlo a medias hace
// esperar una foto cuadrada de 4000 × 4000.
const porElLadoLargo = /MAX_SIDE_SAFE \/ Math\.max\(width, height\)/.test(canvasJs);
const DICE_EL_LADO = { es: /más largo/, en: /longest/, fr: /plus long/, de: /längsten/, eu: /luzeen/ };
const calladas = LANGS.filter(l => {
  const aviso = html[`${l}/index.html`].match(/data-toast-info-downscaled="([^"]*)"/)?.[1] || '';
  return !DICE_EL_LADO[l].test(aviso);
});
r.ok(porElLadoLargo && calladas.length === 0,
     `y dice que la reducción va por el lado más largo${calladas.length ? ' — no lo dice ' + calladas : ''}`);
// El deslizador de calidad vive en el HTML, y los cinco idiomas comparten valores.
const rango = html['es/index.html'].match(/id="edExportQuality" min="(\d+)" max="(\d+)" value="(\d+)"/);
if (!rango) r.ok(false, 'no encuentro el deslizador de calidad en el HTML');
else {
  const [, min, max, val] = rango;
  const dec = (v) => (Number(v) / 100).toFixed(2);
  cifras.push({ que: 'calidad mínima del deslizador', formas: comoSeEscribe(dec(min)) });
  cifras.push({ que: 'calidad máxima del deslizador', formas: comoSeEscribe(dec(max)) });
  cifras.push({ que: 'calidad de partida del deslizador', formas: comoSeEscribe(dec(val)) });
  // Los dos deslizadores tienen que decir lo mismo, o la FAQ solo puede acertar
  // con uno de ellos.
  const conversor = html['es/index.html'].match(/id="cvQuality" min="(\d+)" max="(\d+)" value="(\d+)"/);
  r.ok(!!conversor && conversor[1] === min && conversor[2] === max && conversor[3] === val,
       `el deslizador del conversor y el del editor coinciden (${conversor ? conversor.slice(1).join('/') : 'no está'})`);
}

for (const lang of LANGS) {
  const t = normaliza(html[`${lang}/index.html`]);
  const ausentes = cifras.filter(c => !c.formas.some(f => t.includes(normaliza(f)))).map(c => `${c.que} (${c.formas[0]})`);
  r.ok(ausentes.length === 0,
       `/${lang} · las cifras del texto son las del código${ausentes.length ? ' — no aparece ' + ausentes.join('; ') : ''}`);
}

/* ---------------- Cierre ---------------- */
console.log(r.fails ? `\n\x1b[31m${r.fails} comprobaciones fallidas\x1b[0m` : '\n\x1b[32mTodo correcto\x1b[0m');
process.exit(r.fails ? 1 : 0);
