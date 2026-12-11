// Barrido de solapes, bloques pegados y desbordes, en cuatro anchos, los cinco
// idiomas y los estados que cambian la maqueta: página vacía, cola llena,
// procesado, conversor a ICO, editor con imagen y preguntas abiertas.
// Lo que flota a propósito (toasts y demás elementos fijos) no cuenta.
// Uso: node tests/solapes.mjs (necesita Playwright, como run.mjs).
import { getChromium, serve, makeImage } from './lib.mjs';

const srv = await serve();
const browser = await getChromium().launch();
const anchos = [390, 768, 1280, 1920];
const idiomas = ['es', 'en', 'fr', 'de', 'eu'];
const hallazgos = new Map();

const auditar = (page) => page.evaluate(() => {
  const out = [];
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.push(`scroll horizontal: ${document.documentElement.scrollWidth} > ${vw}`);
  const visible = (el) => {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) return false;
    if (el.closest('details:not([open])') && !el.closest('summary') && !el.matches('details')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !el.closest('[hidden],.visually-hidden,.visually-hidden-input,.modal-backdrop:not(.is-open),.menu__panel:not(.is-open)');
  };
  const nombre = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  // Cajas "pintadas": con fondo, borde, botón, campo, imagen o texto propio.
  const cajas = [...document.querySelectorAll('body *')].filter(el => {
    if (!visible(el) || ['SCRIPT', 'STYLE', 'svg', 'path', 'polyline', 'line', 'circle', 'rect', 'OPTION', 'BR'].includes(el.tagName)) return false;
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' || el.closest('.toast-stack')) return false;
    const pinta = (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') || parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0 || ['BUTTON', 'INPUT', 'SELECT', 'IMG', 'CANVAS', 'TEXTAREA'].includes(el.tagName);
    const texto = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    return pinta || texto;
  });
  const rects = cajas.map(el => [el, el.getBoundingClientRect()]);
  // Texto que no cabe en su caja.
  for (const [el, r] of rects) {
    const cs = getComputedStyle(el);
    if ([...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && cs.overflow !== 'visible' && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis')
      out.push(`texto recortado: ${nombre(el)} "${el.textContent.trim().slice(0, 40)}"`);
    if (r.right > vw + 1 && !el.closest('.tabs-nav')) out.push(`se sale por la derecha: ${nombre(el)} (${Math.round(r.right)} > ${vw})`);
  }
  // Solapes entre cajas que no se contienen y no son ancestro/descendiente.
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const [a, ra] = rects[i], [b, rb] = rects[j];
    if (a.contains(b) || b.contains(a)) continue;
    const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
    const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (ox > 2 && oy > 2) {
      const pa = getComputedStyle(a).position, pb = getComputedStyle(b).position;
      out.push(`solape: ${nombre(a)} [${pa}] con ${nombre(b)} [${pb}] (${Math.round(ox)}x${Math.round(oy)})`);
    }
  }
  // Bloques del flujo principal pegados (menos de 8 px entre uno y el siguiente).
  for (const cont of document.querySelectorAll('.tab-panel.is-active, main, .content-section')) {
    const hijos = [...cont.children].filter(visible).filter(el => getComputedStyle(el).position !== 'absolute');
    for (let k = 0; k + 1 < hijos.length; k++) {
      const caja = (el) => { const t = el.matches('.cta-row') ? el.firstElementChild : el; return t.getBoundingClientRect(); };
      const g = caja(hijos[k + 1]).top - caja(hijos[k]).bottom;
      if (g >= -1 && g < 8 && !(hijos[k].matches('.faq details') && hijos[k+1].matches('.faq details'))) out.push(`pegados (${Math.round(g)} px): ${nombre(hijos[k])} y ${nombre(hijos[k + 1])}`);
    }
  }
  return out;
});

for (const w of anchos) for (const lang of idiomas) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 } });
  const apunta = (estado, lista) => lista.forEach(x => { const k = `${estado}: ${x}`; if (!hallazgos.has(k)) hallazgos.set(k, new Set()); hallazgos.get(k).add(`${lang}@${w}`); });
  await page.goto(`${srv.base}/${lang}`); await page.waitForTimeout(400);
  apunta('vacía', await auditar(page));
  const img = await makeImage(page, { w: 1600, h: 1100, type: 'image/jpeg' });
  await page.setInputFiles('#adFileInput', [1, 2, 3].map(n => ({ name: `foto-con-un-nombre-bastante-largo-${n}.jpg`, mimeType: 'image/jpeg', buffer: img })));
  await page.waitForTimeout(700);
  apunta('cola anti-duplicado', await auditar(page));
  await page.click('#adBtnProcess'); await page.waitForTimeout(2500);
  apunta('procesado', await auditar(page));
  await page.click('#tab-converter');
  await page.setInputFiles('#cvFileInput', [{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: img }]);
  await page.selectOption('#cvFormat', 'ico'); await page.waitForTimeout(500);
  apunta('conversor ico', await auditar(page));
  await page.click('#tab-editor');
  await page.setInputFiles('#edFileInput', [{ name: 'e.jpg', mimeType: 'image/jpeg', buffer: img }]);
  await page.waitForTimeout(900);
  apunta('editor', await auditar(page));
  await page.evaluate(() => document.querySelectorAll('#faq details').forEach(d => d.open = true));
  apunta('faq abiertas', await auditar(page));
  await page.close();
}
for (const [k, v] of [...hallazgos].sort()) console.log(`${k}\n    en ${[...v].slice(0, 6).join(', ')}${v.size > 6 ? ` y ${v.size - 6} más` : ''}`);
await browser.close(); await srv.close();
if (hallazgos.size) {
  console.log(`\n\x1b[31m${hallazgos.size} problemas de maqueta\x1b[0m`);
  process.exit(1);
}
console.log('\x1b[32mSin solapes, bloques pegados ni desbordes\x1b[0m');
