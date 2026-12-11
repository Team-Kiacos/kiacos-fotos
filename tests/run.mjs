/* Recorrido completo del sitio con un navegador real. Levanta su propio
   servidor estático (imitando cleanUrls + trailingSlash:false de Firebase),
   ejercita las tres herramientas y comprueba el teclado.

   Uso:  node tests/run.mjs        (necesita Playwright: npm i -D playwright)
*/
import { getChromium, serve, reporter, makeImage, upload, brightPixels, accentPixels, contrastFailures, cropHandlesReachable,
         withFakeExif, tieneExif, compararPixeles, parseIco, bandasTransparentes,
         anchoDeLoBlanco, anchoDeLoBlancoEnLienzo, sinCtxFilter, colorMedio, textoCortado, pegarImagen } from './lib.mjs';

const LANGS = ['es', 'en', 'fr', 'de', 'eu'];
/* Una colección vacía aprueba sola: [].every(…) es true y un filtro que busca
   infractores no encuentra ninguno. Cuando el selector deja de casar (un id
   renombrado, una clase que cambia) la comprobación se vuelve un aprobado
   automático sin avisar. Estas constantes fijan cuántos elementos tiene que
   haber encontrado antes de dar por buena la respuesta. */
const TABS = 3;        // anti-duplicado, editor, conversor
const OPCIONES = 10;   // los interruptores del anti-duplicado
const IDIOMAS_MENU = 5;
const ASAS = 8;        // las cuatro esquinas y los cuatro lados del recorte
const TEXTOS_MINIMOS = 20;
const r = reporter();
const chromium = getChromium();
const { base, close } = await serve();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();

const problemas = [];
page.on('pageerror', e => problemas.push('error de página: ' + e.message));
page.on('console', m => { if (m.type() === 'error') problemas.push('consola: ' + m.text()); });
page.on('response', res => { if (res.status() >= 400) problemas.push(`HTTP ${res.status()} ${res.url()}`); });
const terceros = new Set();
// blob: y data: son de la propia página (miniaturas, descargas): no cuentan.
page.on('request', req => {
  const u = req.url();
  if (u.startsWith(base) || u.startsWith('blob:') || u.startsWith('data:')) return;
  terceros.add(new URL(u).host || u.slice(0, 40));
});

/* ---------------- 1. Los cinco idiomas arrancan ---------------- */
r.section('Arranque en los cinco idiomas');
for (const lang of LANGS) {
  await page.goto(`${base}/${lang}`, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  r.ok(!(await page.evaluate(() => document.documentElement.classList.contains('kf-loading'))),
       `/${lang}: la cortina de carga se levanta`);
  const faltan = await page.evaluate(() => ['statusDownloaded', 'infoStreamMode', 'infoStreamDone',
    'statusPending', 'btnDownload', 'warnProcessing']
    .filter(k => document.body.dataset[`toast${k[0].toUpperCase()}${k.slice(1)}`] === undefined));
  r.ok(faltan.length === 0, `/${lang}: cadenas de interfaz completas${faltan.length ? ' ' + faltan : ''}`);
  const pestañas = await page.$$eval('.tabs-nav__btn', bs => ({ n: bs.length, bien: bs.every(b =>
    document.getElementById(b.getAttribute('aria-controls'))?.getAttribute('aria-labelledby') === b.id) }));
  r.ok(pestañas.n === TABS && pestañas.bien,
       `/${lang}: cada pestaña apunta a su panel${pestañas.n !== TABS ? `: ${pestañas.n} pestañas` : ''}`);

  // Los diez interruptores del anti-duplicado deben decir qué hacen.
  const interruptores = await page.evaluate(() => {
    const arbol = [];
    const todos = [...document.querySelectorAll('#adOptionsBody input[type="checkbox"]')];
    for (const el of todos) {
      const lbl = el.getAttribute('aria-labelledby');
      const txt = lbl ? (document.getElementById(lbl)?.textContent || '').trim() : '';
      if (!txt) arbol.push(el.id);
    }
    return { n: todos.length, sinNombre: arbol };
  });
  r.ok(interruptores.n === OPCIONES && interruptores.sinNombre.length === 0,
       `/${lang}: los interruptores tienen nombre accesible` +
       `${interruptores.n !== OPCIONES ? `: ${interruptores.n} encontrados` : ''}` +
       `${interruptores.sinNombre.length ? ': ' + interruptores.sinNombre : ''}`);

  // Ninguna etiqueta de pestaña puede quedar cortada a la mitad.
  const cortadas = await page.$$eval('.tabs-nav__btn', bs => ({ n: bs.length,
    malas: bs.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent.trim()) }));
  r.ok(cortadas.n === TABS && cortadas.malas.length === 0,
       `/${lang}: etiquetas de pestaña completas${cortadas.n !== TABS ? `: ${cortadas.n} pestañas` : ''}` +
       `${cortadas.malas.length ? ': ' + cortadas.malas : ''}`);

  // Singular y plural de verdad, no "1 imagen(es)".
  const uno = await makeImage(page, { type: 'image/jpeg' });
  await upload(page, 'adFileInput', 'a.jpg', uno, 'image/jpeg');
  await page.waitForTimeout(150);
  const t1 = (await page.textContent('#adGridTitle')) + ' | ' + (await page.textContent('#adCtaLabel'));
  await upload(page, 'adFileInput', 'b.jpg', uno, 'image/jpeg');
  await page.waitForTimeout(150);
  const t2 = (await page.textContent('#adGridTitle')) + ' | ' + (await page.textContent('#adCtaLabel'));
  r.ok(!/\(s\)|\(es\)|\(er\)/.test(t1 + t2) && t1 !== t2,
       `/${lang}: singular y plural distintos y sin "(s)": ${t1}`);
}
r.ok(terceros.size === 0, `sin peticiones a terceros${terceros.size ? ': ' + [...terceros] : ''}`);

/* ---------------- 2. Anti-duplicado ---------------- */
r.section('Anti-duplicado');
await page.goto(`${base}/es`, { waitUntil: 'load' });
const conAlfa = await makeImage(page, { alpha: true });
await upload(page, 'adFileInput', 'transparente.png', conAlfa, 'image/png');
await page.waitForTimeout(200);
r.ok(await page.locator('#adImgGrid .tile').count() === 1, 'la imagen entra en la cola');
await page.click('label[for="adDlIndividual"]');
const descarga = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.click('#adBtnProcess');
await page.waitForSelector('#adImgGrid .tile.is-done', { timeout: 20000 });
const dl = await descarga;
r.ok(!!dl && dl.suggestedFilename().endsWith('.png'),
     `sin "cambio de formato" un PNG sigue siendo PNG (${dl && dl.suggestedFilename()})`);

// Al repintar la rejilla (añadir otro fichero) los ya hechos deben conservar su
// estado, no volver a "Pendiente", y no dejar un <img src="null"> detrás.
// La cola rechaza ficheros mientras procesa: hay que esperar a que termine.
await page.waitForFunction(() => !document.getElementById('adBtnProcess').disabled, null, { timeout: 15000 });
await upload(page, 'adFileInput', 'segunda.png', conAlfa, 'image/png');
await page.waitForTimeout(400);
const tiles = await page.evaluate(() => [...document.querySelectorAll('#adImgGrid .tile')].map(t => ({
  estado: t.querySelector('.tile__status').className,
  src: t.querySelector('img')?.getAttribute('src') ?? null,
  off: t.querySelector('.tile__dl').disabled,
})));
r.ok(tiles.length === 2 && tiles[0].estado.includes('status--done'),
     'el ya procesado conserva su estado al repintar');
r.ok(tiles.every(t => t.src !== 'null'), 'ninguna miniatura queda apuntando a "null"');
r.ok(tiles[0].off, 'el botón Descargar se apaga cuando ya no hay blob');
r.ok(/,\s*\d+([.,]\d+)?\s*(B|KB|MB)$/.test((await page.textContent('#adImgGrid .tile__status')).trim()),
     `la miniatura dice cuánto pesa el resultado (${(await page.textContent('#adImgGrid .tile__status')).trim()})`);

// La promesa del producto, comprobada sobre los bytes de salida: fuera EXIF y
// el hash cambia, pero la imagen sigue viéndose igual.
await page.click('#adBtnClear');
const conExif = withFakeExif(await makeImage(page, { w: 600, h: 400, type: 'image/jpeg' }));
r.ok(tieneExif(conExif), 'la imagen de prueba entra con EXIF');
await upload(page, 'adFileInput', 'foto.jpg', conExif, 'image/jpeg');
const dlExif = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.click('#adBtnProcess');
const bajado = await dlExif;
const salida = bajado ? await (await import('node:fs/promises')).readFile(await bajado.path()) : null;
r.ok(salida && !tieneExif(salida), 'la salida no lleva EXIF');
if (salida) {
  const cmp = await compararPixeles(page, conExif, salida);
  r.ok(cmp.fraccionDistinta > 0.5,
       `el hash cambia: difiere el ${Math.round(cmp.fraccionDistinta * 100)} % de los píxeles`);
  r.ok(cmp.diferenciaMedia < 12,
       `pero es imperceptible: ${cmp.diferenciaMedia.toFixed(2)}/255 de diferencia media`);
  const [[aw, ah], [bw, bh]] = cmp.dims;
  const recorte = 1 - (bw * bh) / (aw * ah);
  r.ok(recorte > 0.01 && recorte < 0.13,
       `el recorte cae en lo que promete la FAQ (${(recorte * 100).toFixed(1)} % de área)`);
}

// Por encima de STREAM_THRESHOLD (40) el modo ZIP cambia solo a descargas una a
// una para no acumular blobs en memoria. Es un camino que nadie recorre a mano.
const lote = await browser.newContext({ acceptDownloads: true });
const pl = await lote.newPage();
await pl.goto(`${base}/es`, { waitUntil: 'load' });
const chica = await makeImage(pl, { w: 200, h: 150, type: 'image/jpeg' });
let bajadas = 0;
pl.on('download', () => bajadas++);
await pl.setInputFiles('#adFileInput', Array.from({ length: 45 }, (_, i) =>
  ({ name: `f${i}.jpg`, mimeType: 'image/jpeg', buffer: chica })));
await pl.waitForTimeout(600);
await pl.click('#adBtnProcess');
await pl.waitForFunction(() => !document.getElementById('adBtnProcess').disabled, null, { timeout: 180000 });
await pl.waitForTimeout(1200);
const hechas = await pl.locator('#adImgGrid .tile.is-done').count();
r.ok(hechas === 45 && bajadas === 45,
     `un lote de 45 pasa a descarga individual y las suelta todas (${hechas} hechas, ${bajadas} descargas)`);
await lote.close();

/* ---------------- 3. Conversor ---------------- */
r.section('Conversor');
await page.click('[data-tab-target="converter"]');
const cuadrada = await makeImage(page, { w: 400, h: 100 });
await upload(page, 'cvFileInput', 'ancha.png', cuadrada, 'image/png');
await page.selectOption('#cvFormat', 'ico');
await page.waitForTimeout(150);
const dlIcoP = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.click('#cvBtnProcess');
const dlIco = await dlIcoP;
r.ok(!!dlIco && dlIco.suggestedFilename().endsWith('.ico'), `salida ICO (${dlIco && dlIco.suggestedFilename()})`);

// El .ico se escribe byte a byte a mano: conviene abrirlo y mirarlo.
if (dlIco) {
  const bytes = await (await import('node:fs/promises')).readFile(await dlIco.path());
  const ico = parseIco(bytes);
  r.ok(ico.problemas.length === 0,
       `la cabecera del ICO es válida${ico.problemas.length ? ': ' + ico.problemas.join('; ') : ''}`);
  r.ok(ico.n === 3 && ico.entradas.every(e => e.tipo === 'dib'),
       `el preset "favicon" da 16, 32 y 48 en DIB (${ico.entradas.map(e => e.ancho + e.tipo[0]).join(' ')})`);
  // La fuente es 400×100: encajada sin deformar deja 18 filas vacías arriba y
  // abajo de un icono de 48 (48 × 100/400 = 12 de contenido).
  const e48 = ico.entradas.find(e => e.ancho === 48);
  const bandas = bandasTransparentes(e48.carga, 48);
  r.ok(Math.abs(bandas.arriba - 18) <= 2 && Math.abs(bandas.abajo - 18) <= 2,
       `una imagen alargada se encaja sin deformar (${bandas.arriba}/${bandas.abajo} filas vacías)`);
}

// Los presets de más resoluciones incluyen PNG para 64 y 256.
await page.click('[data-ico-preset="all"]');
const dlTodas = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.click('#cvBtnProcess');
const todas = await dlTodas;
if (todas) {
  const ico = parseIco(await (await import('node:fs/promises')).readFile(await todas.path()));
  r.ok(ico.problemas.length === 0 && ico.n === 5 &&
       ico.entradas.filter(e => e.tipo === 'png').map(e => e.ancho).join(',') === '64,256',
       `el preset "todas" da 16, 32, 48, 64 y 256 con PNG en 64 y 256 (${ico.entradas.map(e => e.ancho + e.tipo[0]).join(' ')})`);
}

// Cambiar la calidad tiene que rehacer la conversión, no devolver la anterior.
await page.click('#cvBtnClear');
const paraCalidad = await makeImage(page, { w: 400, h: 400, type: 'image/png' });
await upload(page, 'cvFileInput', 'q.png', paraCalidad, 'image/png');
await page.selectOption('#cvFormat', 'jpg');
await page.waitForTimeout(200);
let ultimoNombre = null;
const tam = async (calidad) => {
  await page.locator('#cvQuality').evaluate((el, v) => {
    el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
  }, calidad);
  const d = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
  await page.click('#cvBtnProcess');
  const dl = await d;
  ultimoNombre = dl ? dl.suggestedFilename() : null;
  return dl ? (await (await import('node:fs/promises')).readFile(await dl.path())).length : 0;
};
const alta = await tam('100');
const nombreAlta = ultimoNombre;
const baja = await tam('60');
r.ok(baja > 0 && baja < alta * 0.9,
     `bajar la calidad rehace la conversión (${alta} → ${baja} bytes)`);
// Rehacer un elemento no puede hacerle colisionar consigo mismo: el nombre de
// la pasada anterior no debe ocupar sitio en el registro de nombres usados.
r.ok(nombreAlta === 'q.jpg' && ultimoNombre === 'q.jpg',
     `y conserva su nombre en vez de numerarlo (${nombreAlta} → ${ultimoNombre})`);

// Dos ficheros distintos que darían el mismo nombre no deben pisarse.
await page.click('#cvBtnClear');
const jpgA = await makeImage(page, { type: 'image/jpeg' });
const pngA = await makeImage(page, { type: 'image/png' });
await page.setInputFiles('#cvFileInput', [
  { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: jpgA },
  { name: 'foto.png', mimeType: 'image/png', buffer: pngA },
]);
await page.selectOption('#cvFormat', 'jpg');
const zipP = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.click('#cvBtnProcess');
const zip = await zipP;
r.ok(!!zip, 'el lote se descarga como ZIP');
if (zip) {
  const buf = await (await import('node:fs/promises')).readFile(await zip.path());
  const nombres = [];
  for (let i = 0; i < buf.length - 4; i++) {
    if (buf.readUInt32LE(i) === 0x04034b50) {
      const n = buf.readUInt16LE(i + 26);
      nombres.push(buf.toString('utf8', i + 30, i + 30 + n));
    }
  }
  r.ok(nombres.length === 2 && new Set(nombres).size === 2,
       `los nombres no colisionan dentro del ZIP (${nombres})`);
}

/* ---------------- 4. Editor ---------------- */
r.section('Editor');
// Sin imagen tiene que verse el mensaje de estado vacío: un comentario mal
// colocado dejó ".editor-empty { display:none }" global y desapareció en los
// cinco idiomas sin que ninguna comprobación se enterara.
const vacio = await browser.newContext();
const vp = await vacio.newPage();
await vp.goto(`${base}/eu#editor`, { waitUntil: 'load' });
await vp.waitForTimeout(400);
r.ok(await vp.locator('#edEmpty').isVisible(), 'sin imagen se ve el mensaje de estado vacío');
await vacio.close();
await page.click('[data-tab-target="editor"]');
const foto = await makeImage(page, { w: 800, h: 600, alpha: true });
await upload(page, 'edFileInput', 'foto.png', foto, 'image/png');
await page.waitForTimeout(500);
r.ok(await page.locator('#edCanvas').isVisible(), 'el lienzo aparece');
r.ok(await page.locator('#edStage').evaluate(e => e.classList.contains('has-image')),
     'la zona de arrastre se encoge a una barra');
// El lienzo es una vista previa a escala; lo que importa es la proporción en
// pantalla y las dimensiones reales del fichero exportado.
const apaisado = () => page.evaluate(() => edCanvas.width > edCanvas.height);
r.ok(await apaisado(), 'la vista previa nace apaisada, como el original');
r.ok((await page.textContent('#edDims')).trim() === '800 × 600 px',
     `el lienzo anuncia el tamaño real, no el de la vista previa (${(await page.textContent('#edDims')).trim()})`);
await page.click('#edRotR');
await page.waitForTimeout(400);
r.ok(!(await apaisado()), 'rotar la pone vertical');
await page.click('#edUndo');
await page.waitForTimeout(400);
r.ok(await apaisado(), 'deshacer la devuelve a apaisada');

// La exportación va siempre a tamaño real, no al de la vista previa.
const dimsDe = async (buf, tipo) => page.evaluate(async ([b, t]) => {
  const bmp = await createImageBitmap(new Blob([new Uint8Array(b)], { type: t }));
  return [bmp.width, bmp.height];
}, [Array.from(buf), tipo]);
const previaMasPequena = await page.evaluate(() => edCanvas.width < 800);
await page.selectOption('#edExportFormat', 'png');
const dlPng = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
await page.click('#edBtnExport');
const png = await dlPng;
if (png) {
  const dims = await dimsDe(await (await import('node:fs/promises')).readFile(await png.path()), 'image/png');
  r.ok(dims[0] === 800 && dims[1] === 600,
       `la exportación conserva el tamaño original ${dims}${previaMasPequena ? ' con la vista previa reducida' : ''}`);
}

// Exportar a JPG debe aplanar sobre blanco: la mitad inferior era transparente.
const jpgP = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await page.selectOption('#edExportFormat', 'jpg');
await page.click('#edBtnExport');
const jpg = await jpgP;
r.ok(!!jpg, 'la exportación se descarga');
if (jpg) {
  const bytes = Array.from(await (await import('node:fs/promises')).readFile(await jpg.path()));
  const px = await page.evaluate(async (b) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(b)], { type: 'image/jpeg' }));
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    return Array.from(c.getContext('2d').getImageData(4, bmp.height - 4, 1, 1).data);
  }, bytes);
  r.ok(px[0] > 240 && px[1] > 240 && px[2] > 240, `JPG con fondo blanco, no negro (${px.slice(0, 3)})`);
}
const avisoExport = (await page.$$eval('.toast', ts => ts.map(t => t.textContent))).join(' | ');
r.ok(/\d+([.,]\d+)?\s*(B|KB|MB)\b/.test(avisoExport),
     `el aviso de exportación dice el peso (${avisoExport.slice(0, 60)})`);

// Ráfaga de eventos del slider: el último valor tiene que acabar pintado, no
// perderse porque llegara mientras se renderizaba el anterior. "Más claro que
// con el slider a 0" no lo comprueba: cualquier valor intermedio lo cumple. Se
// afirma el tono concreto que corresponde a 100, que es brightness(2) sobre el
// original, y que la ráfaga acaba exactamente donde acaba ponerlo a 100 solo.
const medioTono = () => page.evaluate(() => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, 30, 30).data;
  let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i];
  return s / (d.length / 4);
});
const mueveSlider = (v) => page.evaluate((valor) => {
  const el = document.getElementById('edSliderB');
  el.value = valor;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, v);
// Con el slider a 0, el tono de partida y el que tendría que salir a 100.
const partida = await page.evaluate(() => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, 30, 30).data;
  let s = 0, doble = 0;
  for (let i = 0; i < d.length; i += 4) { s += d[i]; doble += Math.min(255, d[i] * 2); }
  return { tono: s / (d.length / 4), predicho: doble / (d.length / 4) };
});
// El mecanismo que se quiere vigilar (state.pendingRender) solo entra cuando
// una petición llega con un render a medias, y el render solo cede el hilo cada
// cinco operaciones. Con la pila casi vacía cede una vez como mucho, y entonces
// el segundo input acaba renderizando por su cuenta aunque pendingRender esté
// roto: el render tiene que durar varios fotogramas. Doce giros son tres vueltas
// enteras, así que la imagen se queda exactamente igual.
for (let i = 0; i < 12; i++) await page.click('#edRotR');
await page.waitForTimeout(1200);
const enVuelo = await page.evaluate(async () => {
  const el = document.getElementById('edSliderB');
  const spinner = document.getElementById('edSpinner');
  const set = (v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const esperaA = (cond, limite = 3000) => new Promise((res) => {
    const t0 = performance.now();
    const tic = () => cond() ? res(true) : (performance.now() - t0 > limite ? res(false) : requestAnimationFrame(tic));
    tic();
  });
  await esperaA(() => !spinner.classList.contains('is-visible'));
  set(20);
  // El 100 tiene que llegar con el render del 20 todavía en marcha: es el único
  // camino por el que pasa pendingRender.
  const pillado = await esperaA(() => spinner.classList.contains('is-visible'));
  set(100);
  return pillado;
});
r.ok(enVuelo, 'la ráfaga alcanza a un render en marcha (si no, no prueba nada)');
await page.waitForTimeout(1500);
const claro = await medioTono();
// El mismo 100, puesto de una sola vez: la ráfaga tiene que acabar aquí.
await mueveSlider(0);
await page.waitForTimeout(800);
await mueveSlider(100);
await page.waitForTimeout(1200);
const deUnaVez = await medioTono();
await mueveSlider(0);
await page.waitForTimeout(1200);
const normal = await medioTono();
r.ok(Math.abs(claro - deUnaVez) < 2,
     `el último valor de la ráfaga es el que se pinta (ráfaga ${claro.toFixed(1)} vs 100 directo ${deUnaVez.toFixed(1)})`);
r.ok(Math.abs(deUnaVez - partida.predicho) < 3,
     `y el 100 del slider pinta el brightness(2) que promete (${deUnaVez.toFixed(1)}, esperado ${partida.predicho.toFixed(1)})`);
r.ok(Math.abs(normal - partida.tono) < 2,
     `y volver a 0 devuelve el tono de partida (${normal.toFixed(1)} vs ${partida.tono.toFixed(1)})`);

// Texto: se añade seleccionado, se deselecciona al pinchar fuera y Supr lo borra.
await page.click('#edText');
await page.fill('#edTextInput', 'HOLA');
await page.click('#edBtnTextApply');
await page.waitForTimeout(400);
r.ok(await brightPixels(page) > 0, 'el texto se dibuja');
const marcoAntes = await accentPixels(page);
r.ok(marcoAntes > 0, `el texto nuevo queda seleccionado (${marcoAntes} px de marco)`);
await page.click('#edCanvas', { position: { x: 4, y: 4 } });
await page.waitForTimeout(250);
r.ok(await accentPixels(page) === 0 && await brightPixels(page) > 0,
     'pinchar fuera deselecciona pero no borra');
await page.locator('#edCanvas').scrollIntoViewIfNeeded();
const caja = await page.locator('#edCanvas').boundingBox();
await page.mouse.click(caja.x + caja.width / 2, caja.y + caja.height / 2);
await page.waitForTimeout(250);
await page.keyboard.press('Delete');
await page.waitForTimeout(350);
r.ok(await brightPixels(page) === 0, 'Supr borra el texto seleccionado');

// Añadir texto entra en la pila: Ctrl+Z lo quita y Ctrl+Y lo devuelve.
await page.click('#edText');
await page.fill('#edTextInput', 'ADIOS');
await page.click('#edBtnTextApply');
await page.waitForTimeout(400);
r.ok(await brightPixels(page) > 0, 'segundo texto dibujado');
await page.click('#edUndo');
await page.waitForTimeout(400);
r.ok(await brightPixels(page) === 0, 'deshacer retira el texto añadido');
await page.click('#edRedo');
await page.waitForTimeout(400);
r.ok(await brightPixels(page) > 0, 'rehacer lo devuelve');

// Deshacer y luego editar otra cosa tiene que cerrar la rama de rehacer. Mover
// un slider sustituye la operación de arriba en vez de apilar una nueva, y esa
// sustitución no cortaba la cola: el texto deshecho seguía ahí y volvía al
// lienzo con un Ctrl+Y, después de que el usuario hubiera seguido editando.
await page.click('#edUndo');            // el texto se va otra vez
await page.waitForTimeout(500);
r.ok(await brightPixels(page) === 0, 'el texto se deshace de nuevo');
await page.evaluate(() => {
  const el = document.getElementById('edSliderB');
  el.value = 35; el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(900);
r.ok(await page.evaluate(() => document.getElementById('edRedo').disabled),
     'editar después de deshacer cierra la rama de rehacer');
// El botón deshabilitado no es toda la historia: el atajo llama a redo() sin
// mirarlo, así que el daño de verdad se comprueba pulsándolo.
await page.keyboard.press('Control+y');
await page.waitForTimeout(700);
r.ok(await brightPixels(page) === 0, 'y el texto descartado no vuelve ni con Ctrl+Y');
await page.evaluate(() => {
  const el = document.getElementById('edSliderB');
  el.value = 0; el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(700);
// Se rehace el texto para lo que viene después, que cuenta con él.
await page.click('#edText');
await page.fill('#edTextInput', 'ADIOS');
await page.click('#edBtnTextApply');
await page.waitForTimeout(500);
// Las flechas mueven el texto seleccionado al píxel. El camino natural es
// pinchar el texto y usarlas: si el lienzo no se queda el foco, las teclas son
// del botón que lo tenga y no pasa nada. El editor ya pedía el foco al pinchar
// un texto, pero un <canvas> sin tabindex no lo acepta.
await page.locator('#edCanvas').scrollIntoViewIfNeeded();
const caja2 = await page.locator('#edCanvas').boundingBox();
await page.mouse.click(caja2.x + caja2.width / 2, caja2.y + caja2.height / 2);
await page.waitForTimeout(250);
r.ok(await page.evaluate(() => document.activeElement?.id) === 'edCanvas',
     'pinchar un texto deja el foco en el lienzo');
const marcoIzq = () => page.evaluate(() => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let x = 0; x < c.width; x++)
    for (let y = 0; y < c.height; y++) {
      const i = (y * c.width + x) * 4;
      if (d[i] > 200 && d[i + 1] > 80 && d[i + 1] < 170 && d[i + 2] < 110) return x;
    }
  return -1;
});
const x0 = await marcoIzq();
for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
await page.waitForTimeout(400);
const x1 = await marcoIzq();
r.ok(x0 > -1 && x1 - x0 >= 30, `Mayús+flecha mueve el texto a saltos de diez (${x0} → ${x1})`);

// La vista previa va a escala reducida: el texto tiene que ocupar la misma
// proporción ahí que en el fichero exportado a tamaño real.
const anchoPrev = await anchoDeLoBlancoEnLienzo(page);
await page.selectOption('#edExportFormat', 'png');
const dlTexto = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
await page.click('#edBtnExport');
const conTexto = await dlTexto;
if (conTexto) {
  const bytes = await (await import('node:fs/promises')).readFile(await conTexto.path());
  const anchoExp = await anchoDeLoBlanco(page, bytes, 'image/png');
  r.ok(anchoPrev > 0 && Math.abs(anchoPrev - anchoExp) < 0.03,
       `el texto ocupa lo mismo en pantalla y en el fichero (${(anchoPrev * 100).toFixed(1)} % vs ${(anchoExp * 100).toFixed(1)} %)`);
}

// Con un texto seleccionado, las teclas de un control son del control: la
// flecha se queda en el control enfocado y Supr no debe borrar el texto.
// Se mide sobre el deslizador y no sobre el desplegable: en macOS las flechas
// sobre un <select> cerrado abren la lista en vez de cambiar el valor, así que
// mirar su value comprobaba el sistema operativo, no lo que promete el editor.
await page.click('#edText');
await page.fill('#edTextInput', 'CONTROL');
await page.click('#edBtnTextApply');
await page.waitForTimeout(500);
const antesTeclas = await brightPixels(page);
await page.selectOption('#edExportFormat', 'jpg');
await page.waitForTimeout(200);
await page.focus('#edExportQuality');
const calidadAntes = await page.inputValue('#edExportQuality');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(400);
const calidadDespues = await page.inputValue('#edExportQuality');
r.ok(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'edExportQuality' &&
     calidadDespues !== calidadAntes,
     `con un texto seleccionado, la flecha sigue siendo del control enfocado (${calidadAntes} → ${calidadDespues})`);
// El desplegable no se puede comprobar por su valor, pero sí que el editor no
// le quita la tecla: si alguien llamara a preventDefault, dejaría de navegarse.
const seLaQuitan = await page.evaluate(() => {
  const el = document.getElementById('edExportFormat');
  el.focus();
  const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
});
r.ok(seLaQuitan === false, 'y nadie intercepta la flecha del desplegable');
await page.focus('#edRotR');
await page.keyboard.press('Delete');
await page.waitForTimeout(400);
r.ok(await brightPixels(page) === antesTeclas,
     'y Supr desde un botón no borra el texto');

await page.click('#edReset');
await page.waitForTimeout(400);
r.ok(await brightPixels(page) === 0, 'Reiniciar lo deja limpio');

// Un rótulo se pinta al final de la cadena, encima de todo, y tiene que
// sobrevivir a lo que se haga antes: girar, espejar, un filtro. Se pintaba con
// el contexto de la última operación, que dejaba puesta su transformación y su
// filtro, así que girar hacía desaparecer el texto de la foto y espejar lo
// escribía del revés.
const rot = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pr = await rot.newPage();
await pr.goto(`${base}/es`, { waitUntil: 'load' });
await pr.click('[data-tab-target="editor"]');
await upload(pr, 'edFileInput', 'f.png', foto, 'image/png');
await pr.waitForTimeout(700);
await pr.click('#edText');
await pr.fill('#edTextInput', 'ROTULO');
await pr.click('#edBtnTextApply');
await pr.waitForTimeout(700);
/* Los píxeles del rótulo: cuántos, dónde está su centro y de qué color son.
   El centro delata el espejado (el texto salta al otro lado) y el color, un
   filtro heredado (el blanco deja de ser blanco). */
const rotulo = () => pr.evaluate(() => {
  const c = document.getElementById('edCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0, sx = 0, azul = 0;
  for (let i = 0; i < d.length; i += 4) {
    // El rótulo es blanco y la foto de prueba es un degradado azul-naranja sin
    // nada tan claro: el rojo alto lo identifica. El azul medio de esos mismos
    // píxeles delata un filtro heredado, porque el sepia se lo come.
    if (d[i] > 235 && d[i + 1] > 235) {
      const px = (i / 4) % c.width;
      n++; sx += px / c.width; azul += d[i + 2];
    }
  }
  return { n, centro: n ? sx / n : -1, azul: n ? azul / n : -1 };
});
// Se aparta del centro: espejado en el centro exacto no se mueve, y entonces la
// comprobación no distinguiría un rótulo del derecho de uno del revés.
// Como haría una persona: primero se baja hasta el lienzo y luego se arrastra.
await pr.locator('#edCanvas').scrollIntoViewIfNeeded();
const cajaPr = await pr.locator('#edCanvas').boundingBox();
await pr.mouse.move(cajaPr.x + cajaPr.width / 2, cajaPr.y + cajaPr.height / 2);
await pr.mouse.down();
await pr.mouse.move(cajaPr.x + cajaPr.width / 2 - 120, cajaPr.y + cajaPr.height / 2, { steps: 8 });
await pr.mouse.up();
await pr.waitForTimeout(900);
const puesto = await rotulo();
r.ok(puesto.n > 100 && puesto.centro < 0.42,
     `el rótulo se pinta y se arrastra fuera del centro (${puesto.n} px, centro ${puesto.centro.toFixed(3)})`);
await pr.click('#edRotR');
await pr.waitForTimeout(1000);
const girado = await rotulo();
r.ok(girado.n > puesto.n * 0.8, `y sigue ahí después de girar (${girado.n} px)`);
await pr.click('#edRotL');
await pr.waitForTimeout(1000);
await pr.click('#edFlipH');
await pr.waitForTimeout(1000);
const espejado = await rotulo();
r.ok(espejado.n > puesto.n * 0.8 && Math.abs(espejado.centro - puesto.centro) < 0.02,
     `y espejar no lo escribe del revés (centro ${puesto.centro.toFixed(3)} → ${espejado.centro.toFixed(3)})`);
await pr.click('#edFlipH');
await pr.waitForTimeout(900);
await pr.click('.chip[data-filter="sepia"]');
await pr.waitForTimeout(1000);
const conFiltro = await rotulo();
r.ok(conFiltro.n > puesto.n * 0.8 && conFiltro.azul > 240,
     `y el filtro de la foto no tiñe el rótulo (azul medio ${puesto.azul.toFixed(0)} → ${conFiltro.azul.toFixed(0)})`);
await rot.close();

// La pila tiene tope (MAX_OPS = 30) y es a la vez el historial y el programa
// que dibuja la imagen: la operación que se cae por abajo no puede llevarse el
// trabajo con ella. Se pasa del tope con giros, que a cada cuatro dejan la foto
// igual, y se mira que el redimensionado y el rótulo del principio sigan ahí.
const tope = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const tp = await tope.newPage();
await tp.goto(`${base}/es`, { waitUntil: 'load' });
await tp.click('[data-tab-target="editor"]');
await upload(tp, 'edFileInput', 'f.png', foto, 'image/png');
await tp.waitForTimeout(700);
await tp.click('#edResize');
await tp.waitForTimeout(300);
await tp.fill('#edResizeW', '200');
await tp.waitForTimeout(200);
await tp.click('#edBtnResizeApply');
await tp.waitForTimeout(800);
await tp.click('#edText');
await tp.fill('#edTextInput', 'ROTULO');
await tp.click('#edBtnTextApply');
await tp.waitForTimeout(700);
const antesDelTope = { dims: (await tp.textContent('#edDims')).trim(), px: await brightPixels(tp) };
r.ok(/^200 × \d+ px$/.test(antesDelTope.dims) && antesDelTope.px > 100,
     `de partida: redimensionado y rótulo (${antesDelTope.dims}, ${antesDelTope.px} px)`);
// 32 giros son ocho vueltas enteras: la foto queda como estaba y la pila se
// pasa del tope de sobra.
for (let i = 0; i < 32; i++) await tp.click('#edRotR');
await tp.waitForTimeout(2500);
const trasElTope = { dims: (await tp.textContent('#edDims')).trim(), px: await brightPixels(tp) };
r.ok(trasElTope.dims === antesDelTope.dims,
     `pasado el tope de la pila el redimensionado sigue puesto (${trasElTope.dims})`);
r.ok(trasElTope.px > antesDelTope.px * 0.8,
     `y el rótulo sigue en la foto (${antesDelTope.px} → ${trasElTope.px} px)`);
// Y Reiniciar tiene que devolver el original, no la imagen con lo ya cocido.
await tp.click('#edReset');
await tp.waitForTimeout(1800);
r.ok((await tp.textContent('#edDims')).trim() === '800 × 600 px' && await brightPixels(tp) === 0,
     `y Reiniciar devuelve la foto original (${(await tp.textContent('#edDims')).trim()})`);
await tope.close();

// Al agrandar la ventana la vista previa debe rehacerse más grande, o se queda
// borrosa; al encogerla, más pequeña.
const anchoLienzo = () => page.evaluate(() => edCanvas.width);
const a1280 = await anchoLienzo();
await page.setViewportSize({ width: 700, height: 800 });
await page.waitForTimeout(900);
const a700 = await anchoLienzo();
await page.setViewportSize({ width: 1280, height: 900 });
await page.waitForTimeout(900);
r.ok(a700 < a1280 && Math.abs((await anchoLienzo()) - a1280) < 40,
     `la vista previa se rehace al cambiar el tamaño de ventana (${a1280} → ${a700} → ${await anchoLienzo()})`);

/* ---------------- 5. Recorte visual ---------------- */
r.section('Recorte visual');
await page.click('#edCrop');
await page.waitForTimeout(700);
const marco = page.locator('#edStage .crop-overlay__rect');
const antes = await marco.boundingBox();
const asa = await page.locator('#edStage .crop-overlay__handle[data-h="se"]').boundingBox();
await page.mouse.move(asa.x + asa.width / 2, asa.y + asa.height / 2);
await page.mouse.down();
await page.mouse.move(asa.x - 130, asa.y - 100, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(250);
const despues = await marco.boundingBox();
r.ok(despues.width < antes.width - 70 && despues.height < antes.height - 50,
     `el asa arrastra con el panel abierto (${Math.round(antes.width)} → ${Math.round(despues.width)} px)`);
r.ok(Number(await page.inputValue('#edCropRight')) > 5, 'los campos siguen al recuadro');

// El recuadro vive en píxeles del lienzo visible: al cambiar la escala tiene
// que viajar con él y no salirse.
const antesCrop = await page.evaluate(() => [edCropTop.value, edCropLeft.value, edCropRight.value, edCropBottom.value]);
await page.setViewportSize({ width: 700, height: 800 });
await page.waitForTimeout(1200);
const despuesCrop = await page.evaluate(() => [edCropTop.value, edCropLeft.value, edCropRight.value, edCropBottom.value]);
const dentro = await page.evaluate(() => {
  const r = document.querySelector('.crop-overlay__rect').getBoundingClientRect();
  const c = edCanvas.getBoundingClientRect();
  return r.left >= c.left - 3 && r.right <= c.right + 3 && r.top >= c.top - 3 && r.bottom <= c.bottom + 3;
});
r.ok(JSON.stringify(antesCrop) === JSON.stringify(despuesCrop) && dentro,
     `el recorte sobrevive a un cambio de escala (${antesCrop} → ${despuesCrop})`);
await page.setViewportSize({ width: 1280, height: 900 });
await page.waitForTimeout(1000);
const asas = await cropHandlesReachable(page);
r.ok(asas.total === ASAS, `las ocho asas del recorte están en el DOM (${asas.total})`);
r.ok(asas.total === 8 && asas.tapadas.length === 0,
     `las 8 asas se pueden pinchar${asas.tapadas.length ? ': tapadas: ' + asas.tapadas : ''}`);
const anchoAntes = await page.evaluate(() => edCanvas.width);
await page.click('#edBtnCropApply');
await page.waitForTimeout(600);
r.ok(await page.evaluate(() => edCanvas.width) < anchoAntes, 'Aplicar recorta de verdad');
const dimsTrasRecorte = (await page.textContent('#edDims')).trim();
r.ok(/^\d+ × \d+ px$/.test(dimsTrasRecorte) && dimsTrasRecorte !== '800 × 600 px',
     `y el tamaño anunciado se actualiza (${dimsTrasRecorte})`);

/* ---------------- 6. Teclado ---------------- */
r.section('Teclado');
await page.goto(`${base}/es`, { waitUntil: 'load' });
await page.focus('#tab-antidup');
await page.keyboard.press('ArrowRight');
r.ok(await page.evaluate(() => document.activeElement.id) === 'tab-editor', 'las flechas mueven entre pestañas');
await page.keyboard.press('End');
r.ok(await page.evaluate(() => document.activeElement.id) === 'tab-converter', 'Fin va a la última pestaña');
const roving = await page.$$eval('.tabs-nav__btn', bs => bs.map(b => b.tabIndex));
r.ok(roving.filter(v => v === 0).length === 1, `tabindex móvil ${JSON.stringify(roving)}`);

r.ok(await page.getAttribute('#langTrigger', 'aria-expanded') === 'false', 'el menú de idioma empieza cerrado');
await page.click('#langTrigger');
r.ok(await page.getAttribute('#langTrigger', 'aria-expanded') === 'true', 'aria-expanded al abrirlo');
await page.keyboard.press('Escape');
r.ok(await page.getAttribute('#langTrigger', 'aria-expanded') === 'false' &&
     await page.evaluate(() => document.activeElement.id) === 'langTrigger',
     'Escape lo cierra y devuelve el foco');
// Al quitar role="menu" del panel quedó huérfano el aria-haspopup del
// disparador: seguía anunciando "tiene menú emergente" hacia un contenedor sin
// semántica de menú, y el aria-label colgaba de un rol generic, que ARIA no
// deja nombrar. Se mira el árbol que recibe un lector de pantalla, no el HTML.
await page.click('#langTrigger');       // el árbol se mira con el panel abierto
await page.waitForTimeout(250);
const ejeAcc = await ctx.newCDPSession(page);
await ejeAcc.send('Accessibility.enable');
const { nodes: nodosAcc } = await ejeAcc.send('Accessibility.getFullAXTree');
await ejeAcc.detach();
const propsDe = (n) => Object.fromEntries((n.properties || []).map(p => [p.name, p.value?.value]));
const disparador = nodosAcc.find(n => n.role?.value === 'button' && propsDe(n).controls === 'langMenu');
const nombreMenu = disparador?.name?.value;
const panelAcc = nodosAcc.find(n => n !== disparador && n.name?.value === nombreMenu && n.role?.value !== 'button');
r.ok(!!disparador && propsDe(disparador).hasPopup === undefined,
     `el disparador no anuncia un menú emergente que no existe (hasPopup=${disparador ? propsDe(disparador).hasPopup ?? 'ninguno' : 'no encontrado'})`);
r.ok(panelAcc?.role?.value === 'navigation',
     `y el panel lleva un rol que ARIA deja nombrar (${panelAcc?.role?.value ?? 'no encontrado'}, "${panelAcc?.name?.value ?? ''}")`);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

const enlacesIdioma = await page.$$eval('#langMenu [data-lang]', as => as.map(a => a.tagName));
r.ok(enlacesIdioma.length === IDIOMAS_MENU && enlacesIdioma.every(t => t === 'A'),
     `los idiomas son enlaces reales (funcionan sin JS)${enlacesIdioma.length !== IDIOMAS_MENU ? `: ${enlacesIdioma.length} encontrados` : ''}`);

await page.click('[data-tab-target="editor"]');
await upload(page, 'edFileInput', 'f.png', foto, 'image/png');
await page.waitForTimeout(400);
await page.focus('#edResize');
await page.click('#edResize');
r.ok(await page.evaluate(() => document.activeElement.id) === 'edResizeW', 'el foco entra en el diálogo');
for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
r.ok(await page.evaluate(() => edResizeModal.contains(document.activeElement)), 'el tabulador queda atrapado');
await page.keyboard.press('Escape');
r.ok(!(await page.locator('#edResizeModal').evaluate(e => e.classList.contains('is-open'))) &&
     await page.evaluate(() => document.activeElement.id) === 'edResize',
     'Escape cierra y devuelve el foco al botón');

/* ---------------- 6b. Lo mismo en móvil ---------------- */
r.section('Móvil (390×844)');
const movil = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mp = await movil.newPage();
await mp.goto(`${base}/es`, { waitUntil: 'load' });
await mp.waitForTimeout(300);
r.ok(!(await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth)),
     'la página no se desplaza en horizontal');
const desbordes = await mp.evaluate(() => {
  const visibles = [...document.querySelectorAll('body *')]
    .filter(el => el.offsetParent)
    // Lo que vive dentro de un contenedor que se desplaza a propósito (la barra
    // de pestañas) puede sobresalir sin que sea un fallo.
    .filter(el => !el.closest('.tabs-nav'));
  const malos = [...new Set(visibles
    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); })
    .map(el => el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0]))];
  // Si el barrido no llega a mirar nada, "no se sale nadie" no dice nada.
  return { revisados: visibles.length, malos };
});
r.ok(desbordes.revisados >= TEXTOS_MINIMOS && desbordes.malos.length === 0,
     `nada se sale del ancho (${desbordes.revisados} elementos)${desbordes.malos.length ? ': ' + desbordes.malos : ''}`);
await mp.click('[data-tab-target="editor"]');
await upload(mp, 'edFileInput', 'f.png', foto, 'image/png');
await mp.waitForTimeout(500);
await mp.click('#edCrop');
await mp.waitForTimeout(900);
const asasMovil = await cropHandlesReachable(mp);
r.ok(asasMovil.total === ASAS && asasMovil.tapadas.length === 0,
     `el panel de recorte no tapa ninguna asa${asasMovil.tapadas.length ? ': ' + asasMovil.tapadas : ''}`);
// En euskera las etiquetas son las más largas: a 360 px es donde se cortaban.
await mp.setViewportSize({ width: 360, height: 800 });
await mp.goto(`${base}/eu`, { waitUntil: 'load' });
await mp.waitForTimeout(300);
const cortadasEu = await mp.$$eval('.tabs-nav__btn', bs => ({ n: bs.length,
  malas: bs.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent.trim()) }));
r.ok(cortadasEu.n === TABS && cortadasEu.malas.length === 0,
     `a 360 px las pestañas en euskera no se cortan${cortadasEu.n !== TABS ? `: ${cortadasEu.n} pestañas` : ''}` +
     `${cortadasEu.malas.length ? ': ' + cortadasEu.malas : ''}`);

// Entre el móvil estrecho y la tableta hay una franja que nadie miraba: la
// barra se aprieta por debajo de cierto ancho y, si el corte cae antes de que
// sobre sitio, justo encima del corte los tres botones ya no caben. Se barre
// de 430 px (donde cabían justos) hasta el ancho de escritorio.
const desbordaLaBarra = async (pagina) => {
  const malos = [];
  // 431 es el ancho exacto en el que se apagaba la compresión: si el barrido va
  // de diez en diez se lo salta y el castellano y el alemán, que solo fallaban
  // ahí, salen aprobados.
  const anchos = [430, 431, ...Array.from({ length: 34 }, (_, i) => 440 + i * 10)];
  for (const w of anchos) {
    await pagina.setViewportSize({ width: w, height: 800 });
    await pagina.waitForTimeout(60);
    const { n, sobra } = await pagina.evaluate(() => {
      const nav = document.querySelector('.tabs-nav');
      return { n: document.querySelectorAll('.tabs-nav__btn').length,
               sobra: nav ? nav.scrollWidth - nav.clientWidth : -1 };
    });
    if (n !== 3 || sobra > 1) malos.push(`${w}px:${sobra}`);
  }
  return malos;
};
for (const lang of LANGS) {
  await mp.goto(`${base}/${lang}`, { waitUntil: 'load' });
  await mp.evaluate(() => document.fonts.ready);
  const malos = await desbordaLaBarra(mp);
  r.ok(malos.length === 0,
       `/${lang}: la barra de pestañas cabe de 430 px en adelante${malos.length ? ': ' + malos.slice(0, 6) : ''}`);
}
await mp.setViewportSize({ width: 360, height: 800 });
r.ok(!(await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth)),
     'y la página sigue sin desplazarse en horizontal');

// Las tarjetas del anti-duplicado recortan lo que se salga (overflow: hidden).
// A 360 px la columna deja 107 px de texto, y en alemán "HERUNTERGELADEN" sola
// medía 119: la píldora salía cortada por la mitad, y con ella el peso del
// fichero que se había añadido dentro. Se comprueba en los cinco idiomas y con
// el estado más largo, que es el de después de descargar.
const estrecho = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, acceptDownloads: true });
const ep = await estrecho.newPage();
for (const lang of LANGS) {
  await ep.goto(`${base}/${lang}`, { waitUntil: 'load' });
  await ep.evaluate(() => document.fonts.ready);
  const foto = await makeImage(ep, { w: 800, h: 600, type: 'image/jpeg' });
  await upload(ep, 'adFileInput', 'a.jpg', foto, 'image/jpeg');
  await upload(ep, 'adFileInput', 'b.jpg', foto, 'image/jpeg');
  await ep.waitForTimeout(250);
  await ep.click('label[for="adDlIndividual"]');
  await ep.click('#adBtnProcess');
  await ep.waitForSelector('#adImgGrid .tile.is-done', { timeout: 20000 });
  await ep.waitForTimeout(900);
  const fuera = await ep.evaluate(() => {
    const malos = [];
    const tarjetas = [...document.querySelectorAll('#adImgGrid .tile')];
    // No basta con mirar la caja de cada elemento: el botón de descarga ocupa
    // el ancho del cuerpo y es su TEXTO el que se sale. Se mide el texto.
    const rectoDe = (nodo) => { const rg = document.createRange(); rg.selectNodeContents(nodo); return rg.getBoundingClientRect(); };
    for (const t of tarjetas) {
      const caja = t.getBoundingClientRect();
      const revisar = (c, etiqueta) => {
        if (c.width === 0) return;
        if (c.right > caja.right + 1 || c.left < caja.left - 1) malos.push(etiqueta);
      };
      for (const el of t.querySelectorAll('*')) {
        const nombre = String(el.className).split(' ')[0] || el.tagName;
        revisar(el.getBoundingClientRect(), `${nombre}: "${el.textContent.trim().slice(0, 22)}"`);
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          revisar(rectoDe(n), `${nombre} (texto): "${n.textContent.trim().slice(0, 22)}"`);
        }
      }
    }
    return { tarjetas: tarjetas.length, malos: [...new Set(malos)] };
  });
  r.ok(fuera.tarjetas === 2 && fuera.malos.length === 0,
       `/${lang}: a 360 px nada se sale de la tarjeta` +
       `${fuera.tarjetas !== 2 ? `: ${fuera.tarjetas} tarjetas` : ''}` +
       `${fuera.malos.length ? ': ' + fuera.malos : ''}`);
}
await estrecho.close();

// Barrido de recortes en las tres pestañas, en el idioma de etiquetas más
// largas y en el ancho más apretado.
for (const tab of ['antidup', 'editor', 'converter']) {
  await mp.goto(`${base}/eu#${tab}`, { waitUntil: 'load' });
  await mp.waitForTimeout(250);
  if (tab === 'converter') { await mp.selectOption('#cvFormat', 'ico'); await mp.waitForTimeout(150); }
  const cortado = await textoCortado(mp);
  cortado.forEach(c => console.log('     ' + c));
  r.ok(cortado.length === 0, `a 360 px nada se corta en la pestaña ${tab}`);
}
await movil.close();

/* ---------------- 6g. Pegar desde el portapapeles ---------------- */
r.section('Pegar con Ctrl+V');
const pegado = await browser.newContext();
const pp = await pegado.newPage();
await pp.goto(`${base}/es`, { waitUntil: 'load' });
const captura = await makeImage(pp, { w: 400, h: 300, type: 'image/png' });
await pegarImagen(pp, captura);
await pp.waitForTimeout(500);
r.ok(await pp.locator('#adImgGrid .tile').count() === 1, 'una captura pegada entra en el anti-duplicado');
r.ok(/^pegada_\d+\.png$/.test((await pp.textContent('#adImgGrid .tile__name')).trim()),
     `y con un nombre propio (${(await pp.textContent('#adImgGrid .tile__name')).trim()})`);
await pp.click('[data-tab-target="editor"]');
await pegarImagen(pp, captura);
await pp.waitForTimeout(900);
r.ok(await pp.locator('#edCanvas').isVisible() && (await pp.textContent('#edDims')).trim() === '400 × 300 px',
     'y en el editor abre la imagen directamente');
await pp.click('[data-tab-target="converter"]');
await pegarImagen(pp, captura);
await pp.waitForTimeout(500);
const antesTexto = await pp.locator('#cvImgGrid .tile').count();
await pp.evaluate(() => {
  const dt = new DataTransfer(); dt.setData('text/plain', 'hola');
  document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
});
await pp.waitForTimeout(300);
r.ok(antesTexto === 1 && await pp.locator('#cvImgGrid .tile').count() === 1,
     'el conversor la acepta y pegar texto no hace nada');
// Con un diálogo abierto, el pegado es del usuario: no debe tirarle el trabajo.
await pp.click('[data-tab-target="editor"]');
await pp.waitForTimeout(300);
const antesDialogo = (await pp.textContent('#edDims')).trim();
await pp.click('#edText');
await pp.waitForTimeout(400);
await pegarImagen(pp, await makeImage(pp, { w: 900, h: 200, type: 'image/png' }));
await pp.waitForTimeout(700);
r.ok((await pp.textContent('#edDims')).trim() === antesDialogo,
     `pegar con un diálogo abierto no descarta la imagen en curso (${antesDialogo})`);
await pegado.close();

/* ---------------- 6f. Aviso de reducción ---------------- */
r.section('Imágenes por encima del tope de 24 Mpx');
// Se reducen a 4000 px de lado; hacerlo en silencio sorprendería a quien
// exporta esperando el original.
const gordo = await browser.newContext({ acceptDownloads: true });
const gp = await gordo.newPage();
await gp.goto(`${base}/es#editor`, { waitUntil: 'load' });
const enorme = await makeImage(gp, { w: 6000, h: 5000, type: 'image/jpeg' });
await upload(gp, 'edFileInput', 'enorme.jpg', enorme, 'image/jpeg');
await gp.waitForTimeout(3500);
const avisoRed = (await gp.$$eval('.toast', ts => ts.map(t => t.textContent))).join(' ');
r.ok(/4000/.test(avisoRed), `avisa de la reducción (${avisoRed.slice(0, 60)})`);
r.ok((await gp.textContent('#edDims')).trim() === '4000 × 3333 px',
     `y el tamaño anunciado es el real (${(await gp.textContent('#edDims')).trim()})`);
const dlEnorme = gp.waitForEvent('download', { timeout: 60000 }).catch(() => null);
await gp.selectOption('#edExportFormat', 'jpg');
await gp.click('#edBtnExport');
const salidaEnorme = await dlEnorme;
if (salidaEnorme) {
  const bytes = await (await import('node:fs/promises')).readFile(await salidaEnorme.path());
  const dims = await gp.evaluate(async (b) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(b)], { type: 'image/jpeg' }));
    return [bmp.width, bmp.height];
  }, Array.from(bytes));
  r.ok(dims[0] === 4000, `y exporta exactamente ese tamaño ${dims}`);
}
// Con una imagen normal no debe aparecer el aviso.
await gp.goto(`${base}/es?limpio#editor`, { waitUntil: 'load' });
await gp.waitForTimeout(400);
await upload(gp, 'edFileInput', 'normal.png', foto, 'image/png');
await gp.waitForTimeout(900);
r.ok((await gp.$$eval('.toast', ts => ts.length)) === 0, 'y no avisa cuando no hace falta');
await gordo.close();

/* ---------------- 6e. Filtros sin ctx.filter ---------------- */
r.section('Filtros en un navegador sin ctx.filter');
// Safari no soportó ctx.filter hasta la 16.4. El camino de respaldo debe dar
// prácticamente el mismo color que el nativo, no quedarse en un no-op.
const FILTROS = ['bw', 'sepia', 'vintage', 'cool', 'warm'];
async function medirFiltros(desactivar) {
  const c = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const p = await c.newPage();
  if (desactivar) await sinCtxFilter(p);
  await p.goto(`${base}/es#editor`, { waitUntil: 'load' });
  const im = await makeImage(p, { w: 600, h: 400, type: 'image/jpeg' });
  await upload(p, 'edFileInput', 'f.jpg', im, 'image/jpeg');
  await p.waitForTimeout(800);
  const out = {};
  for (const f of ['original', ...FILTROS]) {
    await p.click(`[data-filter="${f}"]`);
    await p.waitForTimeout(400);
    out[f] = await colorMedio(p);
  }
  await c.close();
  return out;
}
const nativo = await medirFiltros(false);
const respaldo = await medirFiltros(true);
for (const f of FILTROS) {
  const cambia = Math.abs(nativo[f][0] - nativo.original[0]) + Math.abs(nativo[f][1] - nativo.original[1]) +
                 Math.abs(nativo[f][2] - nativo.original[2]);
  const desvio = Math.max(...[0, 1, 2].map(i => Math.abs(nativo[f][i] - respaldo[f][i])));
  r.ok(cambia > 2 && desvio <= 4,
       `"${f}" sin ctx.filter coincide con el nativo (desvío máximo ${desvio}/255)`);
}

// El anti-duplicado también depende de ctx.filter para el color y la
// temperatura: sin él tiene que seguir cambiando el hash.
const ctxSin = await browser.newContext({ acceptDownloads: true });
const psin = await ctxSin.newPage();
await sinCtxFilter(psin);
await psin.goto(`${base}/es`, { waitUntil: 'load' });
const entrada = withFakeExif(await makeImage(psin, { w: 500, h: 400, type: 'image/jpeg' }));
await upload(psin, 'adFileInput', 'x.jpg', entrada, 'image/jpeg');
await psin.click('label[for="adDlIndividual"]');
const dsin = psin.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await psin.click('#adBtnProcess');
const bsin = await dsin;
if (bsin) {
  const sal = await (await import('node:fs/promises')).readFile(await bsin.path());
  const cmp = await compararPixeles(psin, entrada, sal);
  r.ok(!tieneExif(sal) && cmp.fraccionDistinta > 0.5 && cmp.diferenciaMedia < 12,
       `el anti-duplicado sigue funcionando sin ctx.filter (${Math.round(cmp.fraccionDistinta * 100)} % de píxeles, ${cmp.diferenciaMedia.toFixed(1)}/255)`);
} else {
  r.ok(false, 'el anti-duplicado no descargó nada sin ctx.filter');
}
await ctxSin.close();

/* ---------------- 6d. Cuando algo falla ---------------- */
r.section('Cuando algo falla');
// Un fichero ilegible no puede tumbar el lote ni dejar el botón bloqueado.
const roto2 = await browser.newContext({ acceptDownloads: true });
const rp2 = await roto2.newPage();
await rp2.goto(`${base}/es`, { waitUntil: 'load' });
await rp2.setInputFiles('#adFileInput', [
  { name: 'rota.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('esto no es una imagen') },
  { name: 'sinsoporte.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') },
]);
await rp2.waitForTimeout(400);
r.ok(await rp2.locator('#adImgGrid .tile').count() === 1, 'el formato no soportado se rechaza al entrar');
await rp2.click('#adBtnProcess');
await rp2.waitForTimeout(2500);
r.ok((await rp2.textContent('#adImgGrid .tile__status')).length > 0 &&
     await rp2.locator('#adImgGrid .tile.is-error').count() === 1,
     'la imagen ilegible se marca con error');
r.ok(!(await rp2.locator('#adBtnProcess').isDisabled()), 'y el botón vuelve a estar disponible');
await roto2.close();

// Sin JSZip hay que avisar y dejar las descargas individuales servibles.
const sinZip = await browser.newContext({ acceptDownloads: true });
const zp = await sinZip.newPage();
await zp.route('**/js/vendor/jszip*', route => route.abort());
await zp.goto(`${base}/es`, { waitUntil: 'load' });
const dos = await makeImage(zp, { type: 'image/jpeg' });
await zp.setInputFiles('#adFileInput', [
  { name: 'a.jpg', mimeType: 'image/jpeg', buffer: dos },
  { name: 'b.jpg', mimeType: 'image/jpeg', buffer: dos },
]);
await zp.click('#adBtnProcess');
await zp.waitForTimeout(2500);
const aviso = await zp.$$eval('.toast', ts => ts.map(t => t.textContent).join(' '));
r.ok(/ZIP/i.test(aviso), `sin JSZip se avisa (${aviso.trim().slice(0, 50)})`);
const botonesDl = await zp.$$eval('#adImgGrid .tile__dl', bs => bs.map(b => b.disabled));
r.ok(botonesDl.length === 2 && botonesDl.every(off => !off),
     `y las descargas individuales siguen disponibles (${botonesDl.length} botones)`);
await sinZip.close();

/* ---------------- 6c. Degradación cuando falta el JS ---------------- */
r.section('Sin JavaScript y con el módulo caído');
// La cortina anti-FOUC la levantaba solo main.js: sin JS la página entera se
// quedaba invisible, y con un fallo de red en /js/main.js también.
const sinJs = await browser.newContext({ javaScriptEnabled: false });
const sp = await sinJs.newPage();
await sp.goto(`${base}/es`, { waitUntil: 'load' });
await sp.waitForTimeout(600);
r.ok(await sp.locator('h1.page-hero__title').isVisible(), 'sin JavaScript el contenido se ve');
r.ok((await sp.$$eval('#langMenu [data-lang]', as => as.map(a => a.getAttribute('href')))).length === 5,
     'y el cambio de idioma sigue disponible');
await sinJs.close();

const roto = await browser.newContext();
const rp = await roto.newPage();
await rp.route('**/js/main.js', route => route.abort());
await rp.goto(`${base}/es`, { waitUntil: 'load' });
await rp.waitForTimeout(3200);
r.ok(await rp.locator('h1.page-hero__title').isVisible(),
     'con /js/main.js caído la cortina se levanta igual');
await roto.close();

/* ---------------- 7. Contraste ---------------- */
r.section('Contraste (WCAG AA)');
await page.goto(`${base}/es`, { waitUntil: 'load' });
await page.waitForTimeout(300);
for (const tab of ['antidup', 'editor', 'converter']) {
  await page.click(`[data-tab-target="${tab}"]`);
  await page.waitForTimeout(200);
  const { revisados, fallos } = await contrastFailures(page);
  fallos.forEach(f => console.log('     ' + f));
  r.ok(revisados >= TEXTOS_MINIMOS && fallos.length === 0,
       `pestaña ${tab}: todo el texto legible llega al mínimo (${revisados} textos)`);
}
// El menú de idioma, con sus códigos de dos letras a 10 px.
await page.click('#langTrigger');
await page.waitForTimeout(250);
const menu = await contrastFailures(page);
menu.fallos.forEach(f => console.log('     ' + f));
r.ok(menu.revisados >= TEXTOS_MINIMOS && menu.fallos.length === 0,
     `el menú de idioma abierto también (${menu.revisados} textos)`);

/* ---------------- 8. Métricas de carga ---------------- */
r.section('Carga (móvil, 4G lento, CPU ×4)');
const lento = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
const lp = await lento.newPage();
const cdp = await lento.newCDPSession(lp);
await cdp.send('Network.enable');
await cdp.send('Network.emulateNetworkConditions', {
  offline: false, latency: 150,
  downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8,
});
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await lp.addInitScript(() => {
  window.__cls = 0;
  new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
    .observe({ type: 'layout-shift', buffered: true });
});
await lp.goto(`${base}/es`, { waitUntil: 'load' });
await lp.waitForTimeout(2500);
const metricas = await lp.evaluate(() => ({
  fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
  cls: Number(window.__cls.toFixed(4)),
  bytes: performance.getEntriesByType('resource').reduce((a, x) => a + (x.transferSize || x.encodedBodySize || 0), 0),
  recursos: performance.getEntriesByType('resource').length,
}));
r.ok(metricas.cls === 0, `sin desplazamiento de diseño (CLS ${metricas.cls})`);
r.ok(metricas.fcp > 0 && metricas.fcp < 2500, `primer pintado en ${metricas.fcp} ms`);
r.ok(metricas.bytes < 400 * 1024,
     `${Math.round(metricas.bytes / 1024)} KB en ${metricas.recursos} peticiones`);
await lento.close();

/* ---------------- Cierre ---------------- */
r.section('Consola y red');
problemas.forEach(p => console.log('  - ' + p));
r.ok(problemas.length === 0, 'sin errores ni recursos que falten');

await browser.close();
await close();
console.log(r.fails ? `\n\x1b[31m${r.fails} comprobaciones fallidas\x1b[0m` : '\n\x1b[32mTodo correcto\x1b[0m');
process.exit(r.fails ? 1 : 0);
