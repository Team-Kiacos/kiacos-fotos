/* ============================================================
   converter.js: conversión de formato (JPG, PNG, WebP) y de ICO con varias resoluciones.
   ============================================================ */

import {
  MAX_BYTES, ACCEPTED_TYPES, STREAM_THRESHOLD, MAX_SIDE_SAFE,
  loadImageSource, computeSafeScale,
  safeToBlob, downloadBlob, loadJSZip,
  toast, tx, uid, escHtml, swapExt, reserveName, formatBytes, imagesFromPaste,
  mostrarCola,
} from '/js/modules/canvas-utils.js';
import { encodeIco } from '/js/modules/ico.js';

const state = {
  queue: [],
  isProcessing: false,
};
let els = null;

/* Rellena el hueco %n de una cadena traducida. */
const fill = (tmpl, n) => String(tmpl).replace('%n', String(n));

/* Elige la variante singular cuando hay exactamente uno. El HTML trae la pareja
   ("…-n" / "…-one") por idioma; sin esto salía "1 imagen(es)". */
function countLabel(pluralKey, oneKey, n, fallback) {
  const ds = document.body.dataset;
  const tmpl = (n === 1 && ds[oneKey]) || ds[pluralKey] || fallback;
  return String(tmpl).replace('%n', String(n));
}

export function initConverter() {
  els = {
    dropzone: document.getElementById('cvDropzone'),
    fileInput: document.getElementById('cvFileInput'),
    format: document.getElementById('cvFormat'),
    quality: document.getElementById('cvQuality'),
    qualityOut: document.getElementById('cvQualityOut'),
    qualityRow: document.getElementById('cvQualityRow'),
    icoSizes: document.getElementById('cvIcoSizes'),
    icoPresets: document.getElementById('cvIcoPresets'),
    icoCustom: document.getElementById('cvIcoCustom'),
    gridCard: document.getElementById('cvGridCard'),
    gridTitle: document.getElementById('cvGridTitle'),
    imgGrid: document.getElementById('cvImgGrid'),
    btnClear: document.getElementById('cvBtnClear'),
    btnProcess: document.getElementById('cvBtnProcess'),
    ctaLabel: document.getElementById('cvCtaLabel'),
    globalProgress: document.getElementById('globalProgress'),
    globalProgressBar: document.getElementById('globalProgressBar'),
  };
  if (!els.dropzone) return;
  wireDropzone();
  wirePaste();
  wireFormatChange();
  wireIcoPresets();
  wireButtons();
  syncQuality();
  syncFormatUi();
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
  els.dropzone.addEventListener('drop', (e) => addFiles(Array.from(e.dataTransfer?.files || [])));
  els.fileInput.addEventListener('change', () => {
    addFiles(Array.from(els.fileInput.files || []));
    els.fileInput.value = '';
  });
}

function wirePaste() {
  document.addEventListener('paste', (e) => {
    if (!document.getElementById('panel-converter')?.classList.contains('is-active')) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const files = imagesFromPaste(e);
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
}

function wireFormatChange() {
  els.format.addEventListener('change', syncFormatUi);
  els.quality.addEventListener('input', syncQuality);
}

function syncQuality() {
  els.qualityOut.textContent = (Number(els.quality.value) / 100).toFixed(2);
}

function syncFormatUi() {
  const fmt = els.format.value;
  const isLossy = fmt === 'jpg' || fmt === 'webp';
  els.qualityRow.style.display = isLossy ? '' : 'none';
  els.icoSizes.style.display = fmt === 'ico' ? '' : 'none';
}

function wireButtons() {
  els.btnClear.addEventListener('click', () => {
    if (state.isProcessing) { toast(tx('warnProcessing', 'Espera.'), 'warn'); return; }
    for (const it of state.queue) URL.revokeObjectURL(it.thumbUrl);
    state.queue.length = 0;
    renderGrid();
  });
  els.btnProcess.addEventListener('click', () => {
    if (state.isProcessing) return;
    runPipeline().catch(err => {
      console.error(err);
      toast(tx('errorUnexpected', 'Error.'), 'error');
      state.isProcessing = false;
      updateCta();
      els.globalProgress.classList.remove('active');
    });
  });
}

function addFiles(files) {
  if (state.isProcessing) { toast(tx('warnProcessing', 'Espera.'), 'warn'); return; }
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
  if (rejectedType) toast(tx('warnFormat', `${rejectedType} not supported.`), 'warn');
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
    countLabel('cvGridTitle', 'cvGridTitleOne', state.queue.length, '%n in queue');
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
  if (typeof pct === 'number') tile.querySelector('.tile__bar-fill').style.width = `${pct}%`;
}

function updateCta() {
  const has = state.queue.length > 0;
  els.btnProcess.disabled = !has || state.isProcessing;
  const labelDefault = document.body.dataset.cvBtnProcess || 'Convertir y descargar';
  els.ctaLabel.textContent = state.isProcessing
    ? (document.body.dataset.cvProcessing || 'Procesando…')
    : has ? countLabel('cvBtnProcessN', 'cvBtnProcessOne', state.queue.length, labelDefault)
          : labelDefault;
}

const ICO_PRESETS = {
  favicon: [16, 32, 48],
  windows: [16, 32, 48, 256],
  all:     [16, 32, 48, 64, 256],
  custom:  null,
};

function wireIcoPresets() {
  if (!els.icoPresets) return;
  els.icoPresets.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ico-preset]');
    if (!btn) return;
    els.icoPresets.querySelectorAll('[data-ico-preset]').forEach(b => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    const isCustom = btn.dataset.icoPreset === 'custom';
    if (els.icoCustom) els.icoCustom.hidden = !isCustom;
  });
}

function getIcoSizes() {
  const active = els.icoPresets?.querySelector('.chip.is-active');
  const preset = active?.dataset.icoPreset || 'favicon';
  if (preset === 'custom') {
    return Array.from(els.icoCustom.querySelectorAll('input[name="cvIcoSize"]:checked'))
      .map(i => Number(i.value));
  }
  return ICO_PRESETS[preset] || ICO_PRESETS.favicon;
}

async function runPipeline() {
  state.isProcessing = true;
  updateCta();
  els.globalProgress.classList.add('active');
  els.globalProgressBar.style.width = '0%';

  const fmt = els.format.value;
  const quality = Number(els.quality.value) / 100;
  const icoSizes = fmt === 'ico' ? getIcoSizes() : [];
  state.reducidas = false;
  if (fmt === 'ico' && icoSizes.length === 0) {
    toast(tx('warnIcoSizes', 'Elige al menos un tamaño.'), 'warn');
    state.isProcessing = false;
    updateCta();
    els.globalProgress.classList.remove('active');
    return;
  }

  // Reprocesar solo lo que haga falta, pero teniendo en cuenta TODOS los
  // ajustes: antes bastaba con que el formato coincidiera, así que cambiar la
  // calidad o las resoluciones del ICO y volver a convertir devolvía el
  // resultado anterior.
  const firma = `${fmt}|${fmt === 'ico' ? icoSizes.join('-') : quality}`;

  const streamMode = state.queue.length > STREAM_THRESHOLD;

  // Solo los que se van a SALTAR siguen ocupando su nombre. Sembrar también los
  // que se van a rehacer hacía que cada uno colisionara consigo mismo: cambiar
  // la calidad y volver a convertir renombraba "foto.jpg" a "foto-2.jpg".
  const usedNames = new Set(
    state.queue
      .filter(it => it.outName && it.status === 'done' && it.outBlob && it.outSig === firma && !streamMode)
      .map(it => it.outName));

  if (streamMode) {
    toast(fill(tx('infoStreamMode', 'Lote grande (más de %n). Se descargan una a una.'), STREAM_THRESHOLD), 'info');
  }

  let okCount = 0;
  for (let i = 0; i < state.queue.length; i++) {
    const item = state.queue[i];
    if (item.status === 'done' && item.outBlob && item.outSig === firma && !streamMode) { okCount++; continue; }

    setTileStatus(item, 'processing', tx('statusProcessing', 'Procesando…'), 5);
    try {
      await new Promise(res => requestAnimationFrame(res));
      const { blob, outName } = await convertFile(item.file, fmt, quality, icoSizes, usedNames);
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
      console.error('convert error', item.name, err);
      item.status = 'error';
      setTileStatus(item, 'error', tx('statusError', 'Error'), 100);
      toast(`${tx('errorProcessing', 'No se puede convertir')} "${item.name}".`, 'error');
    }
    els.globalProgressBar.style.width = `${Math.round(((i + 1) / state.queue.length) * 100)}%`;
  }

  if (streamMode && okCount > 0) {
    toast(countLabel('toastInfoStreamDone', 'toastInfoStreamDoneOne', okCount,
                     '%n descargadas. Revisa tu carpeta de descargas.'), 'success');
  } else if (okCount > 1) {
    const ok = await tryZipDownload();
    if (!ok) toast(tx('warnZipUnavailable', 'ZIP no disponible.'), 'warn');
  } else if (okCount === 1) {
    const single = state.queue.find(it => it.status === 'done' && it.outBlob);
    if (single) downloadBlob(single.outBlob, single.outName);
  }

  if (state.reducidas) {
    toast(String(tx('infoDownscaled', 'Imagen muy grande: reducida a %n px de lado.'))
            .replace('%n', String(MAX_SIDE_SAFE)), 'warn', 6000);
  }

  state.isProcessing = false;
  updateCta();
  setTimeout(() => els.globalProgress.classList.remove('active'), 600);
}

async function convertFile(file, fmt, quality, icoSizes, usedNames) {
  const src = await loadImageSource(file);
  const { width: iw, height: ih } = src;
  const scale = computeSafeScale(iw, ih);
  if (scale < 1) state.reducidas = true;
  const dw = Math.max(1, Math.round(iw * scale));
  const dh = Math.max(1, Math.round(ih * scale));

  if (fmt === 'ico') {
    const blob = await encodeIco(src.source, icoSizes);
    src.dispose();
    return { blob, outName: reserveName(usedNames, swapExt(file.name, 'ico')) };
  }

  const canvas = document.createElement('canvas');
  canvas.width = dw; canvas.height = dh;
  const ctx = canvas.getContext('2d');
  if (!ctx) { src.dispose(); throw new Error('canvas-context-unavailable'); }

  // JPEG no tiene canal alfa: sin fondo, lo transparente sale negro. Afecta a
  // PNG y también a WebP, que admite transparencia.
  if (fmt === 'jpg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dw, dh);
  }

  ctx.drawImage(src.source, 0, 0, dw, dh);
  src.dispose();

  let mime, ext;
  if (fmt === 'jpg')   { mime = 'image/jpeg'; ext = 'jpg'; }
  else if (fmt === 'png') { mime = 'image/png'; ext = 'png'; }
  else if (fmt === 'webp') { mime = 'image/webp'; ext = 'webp'; }
  else throw new Error('unknown-format');

  const blob = await safeToBlob(canvas, mime, mime === 'image/png' ? undefined : quality);
  return { blob, outName: reserveName(usedNames, swapExt(file.name, ext)) };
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
  downloadBlob(blob, `kiacos-fotos_converted_${ts}.zip`);
  toast(`${tx('infoZipDone', 'ZIP descargado:')} ${okItems.length}`, 'success');
  return true;
}

export function isConverterProcessing() { return state.isProcessing; }
