/* ============================================================
   antidup.js: cadena anti-duplicado (borrado de EXIF y variación de píxeles).
   Portado del Kiacos-fotos original, que era un único index.html.
   ============================================================ */

import {
  MAX_BYTES, ACCEPTED_TYPES, STREAM_THRESHOLD, MAX_SIDE_SAFE,
  SUPPORTS_FILTER, loadImageSource, computeSafeScale,
  safeToBlob, downloadBlob, loadJSZip,
  toast, tx, uid, rnd, randInt, signed, escHtml, swapExt, uniqueName, reserveName, formatBytes, imagesFromPaste,
  mostrarCola,
} from '/js/modules/canvas-utils.js';

const state = {
  queue: [],
  isProcessing: false,
};

/* Rellena el hueco %n de una cadena traducida. */
const fill = (tmpl, n) => String(tmpl).replace('%n', String(n));

/* Elige la variante singular cuando hay exactamente uno. El HTML trae la pareja
   ("…-n" / "…-one") por idioma; sin esto salía "1 imagen(es)". */
function countLabel(pluralKey, oneKey, n, fallback) {
  const ds = document.body.dataset;
  const tmpl = (n === 1 && ds[oneKey]) || ds[pluralKey] || fallback;
  return String(tmpl).replace('%n', String(n));
}

let els = null;

export function initAntidup() {
  els = {
    dropzone: document.getElementById('adDropzone'),
    fileInput: document.getElementById('adFileInput'),
    optionsHead: document.getElementById('adOptionsHead'),
    optionsBody: document.getElementById('adOptionsBody'),
    optionsChevron: document.getElementById('adOptionsChevron'),
    // opciones básicas
    optExif: document.getElementById('adOptExif'),
    optRename: document.getElementById('adOptRename'),
    optCrop: document.getElementById('adOptCrop'),
    optColor: document.getElementById('adOptColor'),
    optNoise: document.getElementById('adOptNoise'),
    // opciones avanzadas
    optMirror: document.getElementById('adOptMirror'),
    optRotateMin: document.getElementById('adOptRotateMin'),
    optTemp: document.getElementById('adOptTemp'),
    optFormatSwap: document.getElementById('adOptFormat'),
    optIcc: document.getElementById('adOptIcc'),
    gridCard: document.getElementById('adGridCard'),
    gridTitle: document.getElementById('adGridTitle'),
    imgGrid: document.getElementById('adImgGrid'),
    btnClear: document.getElementById('adBtnClear'),
    btnProcess: document.getElementById('adBtnProcess'),
    ctaLabel: document.getElementById('adCtaLabel'),
    globalProgress: document.getElementById('globalProgress'),
    globalProgressBar: document.getElementById('globalProgressBar'),
  };
  if (!els.dropzone) return;
  wireDropzone();
  wirePaste();
  wireOptions();
  wireButtons();
  updateCta();
  mostrarCola(els.dropzone, els.gridCard, 0);
}

function wireDropzone() {
  els.dropzone.addEventListener('click', (e) => {
    if (e.target.tagName !== 'INPUT') els.fileInput.click();
  });
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
  });
  ['dragenter', 'dragover'].forEach(ev => {
    els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation();
      els.dropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach(ev => {
    els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation();
      els.dropzone.classList.remove('is-dragover');
    });
  });
  els.dropzone.addEventListener('drop', (e) => {
    addFiles(Array.from(e.dataTransfer?.files || []));
  });
  els.fileInput.addEventListener('change', () => {
    addFiles(Array.from(els.fileInput.files || []));
    els.fileInput.value = '';
  });
}

/* Pegar una captura es el gesto natural en esta herramienta; hasta ahora había
   que guardarla a disco primero. */
function wirePaste() {
  document.addEventListener('paste', (e) => {
    if (!document.getElementById('panel-antidup')?.classList.contains('is-active')) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const files = imagesFromPaste(e);
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
}

function wireOptions() {
  if (!els.optionsHead) return;
  els.optionsHead.addEventListener('click', toggleOptions);
  els.optionsHead.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleOptions(); }
  });
}

function toggleOptions() {
  const collapsed = els.optionsBody.classList.toggle('collapsed');
  els.optionsHead.setAttribute('aria-expanded', String(!collapsed));
  if (els.optionsChevron) els.optionsChevron.style.transform = collapsed ? 'rotate(-90deg)' : '';
}

function wireButtons() {
  els.btnClear.addEventListener('click', () => {
    if (state.isProcessing) { toast(tx('warnProcessing', 'Espera a que termine.'), 'warn'); return; }
    for (const item of state.queue) {
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    }
    state.queue.length = 0;
    renderGrid();
  });
  els.btnProcess.addEventListener('click', () => {
    if (state.isProcessing) return;
    const dlMode = document.querySelector('input[name="adDlMode"]:checked')?.value || 'zip';
    runPipeline(dlMode).catch(err => {
      console.error(err);
      toast(tx('errorUnexpected', 'Error inesperado.'), 'error');
      state.isProcessing = false;
      updateCta();
      els.globalProgress.classList.remove('active');
    });
  });
}

function addFiles(files) {
  if (state.isProcessing) { toast(tx('warnProcessing', 'Procesando, espera.'), 'warn'); return; }
  let added = 0, rejectedType = 0, rejectedSize = 0;
  const nuevas = new Set();
  for (const file of files) {
    if (!ACCEPTED_TYPES.has(file.type)) { rejectedType++; continue; }
    if (file.size > MAX_BYTES) { rejectedSize++; continue; }
    state.queue.push({
      id: uid(),
      file,
      name: file.name,
      thumbUrl: URL.createObjectURL(file),
      status: 'pending',
      outBlob: null,
      outName: null,
      tileEl: null,
    });
    nuevas.add(state.queue[state.queue.length - 1].id);
    added++;
  }
  if (rejectedType) toast(tx('warnFormat', `${rejectedType} formato no soportado.`), 'warn');
  if (rejectedSize) toast(tx('warnSize', `${rejectedSize} > 100 MB.`), 'warn');
  if (added) {
    renderGrid();
    mostrarCola(els.dropzone, els.gridCard, state.queue.length, nuevas);
  }
}

function renderGrid() {
  if (state.queue.length === 0) {
    els.gridCard.style.display = 'none';
    els.imgGrid.innerHTML = '';
    mostrarCola(els.dropzone, els.gridCard, 0);
    updateCta();
    return;
  }
  els.gridCard.style.display = '';
  els.gridTitle.textContent =
    countLabel('adGridTitle', 'adGridTitleOne', state.queue.length, '%n in queue');
  els.imgGrid.innerHTML = '';
  for (const item of state.queue) {
    const tile = document.createElement('div');
    tile.className = 'tile';
    tile.dataset.id = item.id;
    // En modo individual la miniatura se libera en cuanto se descarga: sin este
    // guardia el src quedaría en "null" y el navegador pediría esa ruta.
    const thumb = item.thumbUrl
      ? `<img alt="" loading="lazy" decoding="async" src="${escHtml(item.thumbUrl)}" />`
      : '';
    const estado = tileState(item);
    tile.innerHTML = `
      <div class="tile__thumb">${thumb}</div>
      <div class="tile__body">
        <p class="tile__name" title="${escHtml(item.name)}">${escHtml(item.name)}</p>
        <span class="tile__status status--${estado.clase}">${escHtml(estado.texto)}</span>
        <div class="tile__bar"><div class="tile__bar-fill" style="width:${estado.pct}%"></div></div>
        <button class="tile__dl" type="button"${item.outBlob ? '' : ' disabled'} aria-label="${escHtml(tx('btnDownload', 'Descargar'))}: ${escHtml(item.name)}">${escHtml(tx('btnDownload', 'Descargar'))}</button>
      </div>
    `;
    if (item.status === 'done') tile.classList.add('is-done');
    if (item.status === 'error') tile.classList.add('is-error');
    item.tileEl = tile;
    tile.querySelector('.tile__dl').addEventListener('click', () => downloadOne(item));
    els.imgGrid.appendChild(tile);
  }
  updateCta();
}

/* Estado que le toca a una miniatura al repintar la rejilla. Antes se repintaban
   todas como "Pendiente", así que añadir un fichero a la cola borraba de la
   vista el resultado de los que ya estaban hechos. */
function tileState(item) {
  const peso = item.outSize ? `, ${formatBytes(item.outSize)}` : '';
  if (item.status === 'done' && item.downloaded)
    return { clase: 'done', texto: tx('statusDownloaded', 'Descargado') + peso, pct: 100 };
  if (item.status === 'done') return { clase: 'done', texto: tx('statusDone', 'Listo') + peso, pct: 100 };
  if (item.status === 'error') return { clase: 'error', texto: tx('statusError', 'Error'), pct: 100 };
  return { clase: 'pending', texto: tx('statusPending', 'Pendiente'), pct: 0 };
}

function setTileStatus(item, status, label, pct) {
  const tile = item.tileEl;
  if (!tile) return;
  tile.classList.remove('is-done', 'is-error', 'is-processing');
  if (status === 'done') tile.classList.add('is-done');
  if (status === 'error') tile.classList.add('is-error');
  if (status === 'processing') tile.classList.add('is-processing');
  const badge = tile.querySelector('.tile__status');
  badge.className = `tile__status status--${status}`;
  badge.textContent = label;
  // En modo individual el blob se suelta tras descargarlo: el botón deja de
  // tener nada que dar, así que se apaga en vez de no hacer nada al pulsarlo.
  const btn = tile.querySelector('.tile__dl');
  if (btn) btn.disabled = !item.outBlob;
  if (typeof pct === 'number') {
    tile.querySelector('.tile__bar-fill').style.width = `${pct}%`;
  }
}

function updateCta() {
  const has = state.queue.length > 0;
  els.btnProcess.disabled = !has || state.isProcessing;
  const labelDefault = document.body.dataset.adBtnProcess || 'Procesar y descargar todo';
  els.ctaLabel.textContent = state.isProcessing
    ? (document.body.dataset.adProcessing || 'Procesando…')
    : has
      ? countLabel('adBtnProcessN', 'adBtnProcessOne', state.queue.length, labelDefault)
      : labelDefault;
}

async function runPipeline(dlMode) {
  state.isProcessing = true;
  updateCta();
  els.globalProgress.classList.add('active');
  els.globalProgressBar.style.width = '0%';

  const opts = readOpts();
  // Las opciones forman parte del resultado: si cambian, hay que rehacerlo.
  const firma = JSON.stringify(opts);
  state.reducidas = false;
  const streamMode = dlMode === 'individual' || state.queue.length > STREAM_THRESHOLD;

  // Solo los que se van a SALTAR siguen ocupando su nombre; sembrar los que se
  // van a rehacer los hacía colisionar consigo mismos y salir como "-2".
  const usedNames = new Set(
    state.queue
      .filter(it => it.outName && it.status === 'done' && !streamMode && it.outBlob && it.outSig === firma)
      .map(it => it.outName));
  if (dlMode === 'zip' && state.queue.length > STREAM_THRESHOLD) {
    toast(fill(tx('infoStreamMode', 'Lote grande (más de %n). Se descargan una a una.'), STREAM_THRESHOLD), 'info');
  }

  let okCount = 0;
  for (let i = 0; i < state.queue.length; i++) {
    const item = state.queue[i];
    if (item.status === 'done' && !streamMode && item.outBlob && item.outSig === firma) { okCount++; continue; }

    setTileStatus(item, 'processing', tx('statusProcessing', 'Procesando…'), 5);
    try {
      await new Promise(res => requestAnimationFrame(res));
      const { blob, outName } = await processFile(item.file, opts, usedNames);
      item.outName = outName;
      item.outSig = firma;
      item.outSize = blob.size;
      if (streamMode) {
        downloadBlob(blob, outName);
        item.outBlob = null;
        item.downloaded = true;
        if (item.thumbUrl) { URL.revokeObjectURL(item.thumbUrl); item.thumbUrl = null; }
        item.status = 'done';
        setTileStatus(item, 'done', tileState(item).texto, 100);
        await new Promise(r => setTimeout(r, 90));
      } else {
        item.outBlob = blob;
        item.status = 'done';
        setTileStatus(item, 'done', tileState(item).texto, 100);
      }
      okCount++;
    } catch (err) {
      console.error('antidup error', item.name, err);
      item.status = 'error';
      setTileStatus(item, 'error', tx('statusError', 'Error'), 100);
      toast(`${tx('errorProcessing', 'No se puede procesar')} "${item.name}".`, 'error');
    }
    els.globalProgressBar.style.width = `${Math.round(((i + 1) / state.queue.length) * 100)}%`;
  }

  if (!streamMode && okCount > 0) {
    if (dlMode === 'zip') {
      const ok = await tryZipDownload();
      if (!ok) toast(tx('warnZipUnavailable', 'ZIP no disponible. Usa los botones de cada miniatura.'), 'warn');
    } else {
      toast(tx('infoIndividual', 'Pulsa Descargar en cada miniatura.'), 'info');
    }
  } else if (streamMode && okCount > 0) {
    toast(countLabel('toastInfoStreamDone', 'toastInfoStreamDoneOne', okCount,
                     '%n descargadas. Revisa tu carpeta de descargas.'), 'success');
  }

  if (state.reducidas) {
    toast(String(tx('infoDownscaled', 'Imagen muy grande: reducida a %n px de lado.'))
            .replace('%n', String(MAX_SIDE_SAFE)), 'warn', 6000);
  }

  state.isProcessing = false;
  updateCta();
  setTimeout(() => els.globalProgress.classList.remove('active'), 600);
}

function readOpts() {
  return {
    // opciones básicas
    exif: !!els.optExif?.checked,
    rename: !!els.optRename?.checked,
    crop: !!els.optCrop?.checked,
    color: !!els.optColor?.checked,
    noise: !!els.optNoise?.checked,
    // opciones avanzadas
    mirror: !!els.optMirror?.checked,
    rotateMin: !!els.optRotateMin?.checked,
    temp: !!els.optTemp?.checked,
    formatSwap: !!els.optFormatSwap?.checked,
    icc: !!els.optIcc?.checked,
  };
}

async function processFile(file, opts, usedNames) {
  // ----- Fase 1: decodificar -----
  const src = await loadImageSource(file);
  const { width: iw, height: ih } = src;
  const scale = computeSafeScale(iw, ih);
  if (scale < 1) state.reducidas = true;

  // ----- Fase 3: geometría (recorte, rotación y espejo) -----
  const cropPct = opts.crop ? rnd(0.01, 0.03) : 0;
  const sx = Math.round(iw * cropPct);
  const sy = Math.round(ih * cropPct);
  const sw = iw - 2 * sx;
  const sh = ih - 2 * sy;
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  // El formato de salida se decide antes de pintar: si va a ser JPEG hay que
  // rellenar el fondo, porque JPEG no tiene canal alfa y lo transparente
  // saldría negro. Sin "cambio de formato" se conserva el del original.
  const inputMime = ACCEPTED_TYPES.has(file.type) ? file.type : 'image/jpeg';
  let outMime, outExt;
  if (opts.formatSwap) {
    if (inputMime === 'image/jpeg') { outMime = 'image/png'; outExt = 'png'; }
    else { outMime = 'image/jpeg'; outExt = 'jpg'; }
  } else {
    outMime = inputMime;
    outExt = inputMime === 'image/png' ? 'png' : inputMime === 'image/webp' ? 'webp' : 'jpg';
  }

  let canvas = document.createElement('canvas');
  canvas.width = dw; canvas.height = dh;
  let ctx = canvas.getContext('2d');
  if (!ctx) { src.dispose(); throw new Error('canvas-context-unavailable'); }

  if (outMime === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dw, dh);
  }

  // La rotación mínima deja cuñas sin pintar en las esquinas: se sobreescala
  // lo justo para que la imagen girada siga cubriendo el lienzo entero.
  const angle = opts.rotateMin ? (signed(0.2, 0.5) * Math.PI) / 180 : 0;
  const cover = angle === 0 ? 1 : coverScale(dw, dh, angle);

  ctx.save();
  ctx.translate(dw / 2, dh / 2);
  if (angle) ctx.rotate(angle);
  if (opts.mirror) ctx.scale(-1, 1);
  ctx.drawImage(src.source, sx, sy, sw, sh,
                (-dw * cover) / 2, (-dh * cover) / 2, dw * cover, dh * cover);
  ctx.restore();
  src.dispose();

  // ----- Fase 4: color (variación y temperatura) -----
  if (opts.color) canvas = applyJitter(canvas);
  if (opts.temp) canvas = applyTemperature(canvas);

  // ----- Fase 5: ruido -----
  if (opts.noise) canvas = injectNoise(canvas);

  // ----- Fases 2 y 6: normalizar (EXIF/ICC) y codificar -----
  // Nota: canvas.toBlob siempre elimina EXIF y el perfil ICC, así que opts.exif y opts.icc
  // quedan garantizados al recodificar. Se recodifica siempre.
  const quality = outMime === 'image/png' ? undefined : 0.94;
  const blob = await safeToBlob(canvas, outMime, quality);
  const outName = opts.rename ? uniqueName(usedNames, outExt)
                              : reserveName(usedNames, swapExt(file.name, outExt));
  return { blob, outName };
}

/* Factor mínimo para que un rectángulo w×h girado `angle` radianes siga
   cubriendo el rectángulo original sin dejar esquinas vacías. */
function coverScale(w, h, angle) {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  return Math.max((w * cos + h * sin) / w, (h * cos + w * sin) / h);
}

function applyJitter(srcCanvas) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const dst = document.createElement('canvas');
  dst.width = w; dst.height = h;
  const ctx = dst.getContext('2d');
  const b = 1 + signed(0.005, 0.015);
  const c = 1 + signed(0.005, 0.015);
  const s = 1 + signed(0.005, 0.015);
  if (SUPPORTS_FILTER) {
    ctx.filter = `brightness(${b}) contrast(${c}) saturate(${s})`;
    ctx.drawImage(srcCanvas, 0, 0);
    return dst;
  }
  // Alternativa para Safari: pasada píxel a píxel
  ctx.drawImage(srcCanvas, 0, 0);
  try {
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    const bAdj = (b - 1) * 255;
    const cParam = (c - 1) * 255;
    const cFactor = (259 * (cParam + 255)) / (255 * (259 - cParam));
    for (let i = 0; i < d.length; i += 4) {
      let R = d[i] + bAdj;
      let G = d[i + 1] + bAdj;
      let B = d[i + 2] + bAdj;
      R = cFactor * (R - 128) + 128;
      G = cFactor * (G - 128) + 128;
      B = cFactor * (B - 128) + 128;
      const grey = R * 0.299 + G * 0.587 + B * 0.114;
      R = grey + (R - grey) * s;
      G = grey + (G - grey) * s;
      B = grey + (B - grey) * s;
      d[i]     = Math.max(0, Math.min(255, R));
      d[i + 1] = Math.max(0, Math.min(255, G));
      d[i + 2] = Math.max(0, Math.min(255, B));
    }
    ctx.putImageData(id, 0, 0);
  } catch {}
  return dst;
}

function applyTemperature(srcCanvas) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const dst = document.createElement('canvas');
  dst.width = w; dst.height = h;
  const ctx = dst.getContext('2d');
  const deg = signed(2, 6);
  if (SUPPORTS_FILTER) {
    ctx.filter = `hue-rotate(${deg}deg) saturate(1.02)`;
    ctx.drawImage(srcCanvas, 0, 0);
    return dst;
  }
  ctx.drawImage(srcCanvas, 0, 0);
  try {
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    const warmth = deg > 0 ? 3 : -3;
    for (let i = 0; i < d.length; i += 4) {
      d[i]     = Math.max(0, Math.min(255, d[i]     + warmth));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] - warmth));
    }
    ctx.putImageData(id, 0, 0);
  } catch {}
  return dst;
}

function injectNoise(srcCanvas) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const dst = document.createElement('canvas');
  dst.width = w; dst.height = h;
  const ctx = dst.getContext('2d');
  ctx.drawImage(srcCanvas, 0, 0);
  try {
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      // `| 0` trunca hacia cero: rnd(-3,3) nunca daba ±3, se quedaba en ±2, y la
      // interfaz promete "±3 RGB".
      const n = Math.round(rnd(-3, 3));
      d[i]     = Math.max(0, Math.min(255, d[i]     + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
      // el alfa no se toca
    }
    ctx.putImageData(id, 0, 0);
  } catch {}
  return dst;
}

function downloadOne(item) {
  if (!item.outBlob || !item.outName) return;
  downloadBlob(item.outBlob, item.outName);
}

async function tryZipDownload() {
  const okItems = state.queue.filter(it => it.status === 'done' && it.outBlob);
  if (okItems.length === 0) return false;
  let JSZipLib;
  try { JSZipLib = await loadJSZip(); } catch { return false; }
  const zip = new JSZipLib();
  for (const it of okItems) zip.file(it.outName, it.outBlob);
  const blob = await zip.generateAsync({ type: 'blob' }, (meta) => {
    els.globalProgressBar.style.width = `${Math.round(meta.percent)}%`;
  });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadBlob(blob, `kiacos-fotos_${ts}.zip`);
  toast(`${tx('infoZipDone', 'ZIP descargado:')} ${okItems.length}`, 'success');
  return true;
}

export function isAntidupProcessing() { return state.isProcessing; }
