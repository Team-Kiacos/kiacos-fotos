/* ============================================================
   editor.js: editor de fotos intermedio con deshacer y rehacer sobre una pila
   de comandos (evita agotar la memoria), reproducción asíncrona (evita bloqueos)
   y deslizadores sincronizados con requestAnimationFrame.
   ============================================================ */

import {
  ACCEPTED_TYPES, MAX_BYTES, MAX_SIDE_SAFE,
  loadImageSource, computeSafeScale,
  safeToBlob, downloadBlob,
  SUPPORTS_FILTER,
  toast, tx, swapExt, escHtml, formatBytes, imagesFromPaste,
} from '/js/modules/canvas-utils.js';

const MAX_OPS = 30;

const state = {
  baseSource: null,       // ImageBitmap o HTMLImageElement (solo uno en memoria)
  baseDispose: null,
  baseHorneada: false,    // el tope de la pila obligó a cocer algo en la base
  baseWidth: 0,
  baseHeight: 0,
  baseFile: null,
  ops: [],                // [{type, params}]
  cursor: -1,             // rango activo = ops[0..cursor]
  textOverlays: [],       // {id, text, x, y, fontSize, color, font}
  activeFilter: 'original',
  color: { b: 0, c: 0, s: 0 },  // -100..+100
  isRendering: false,
  rafPending: false,
  pendingRender: false,   // llegó una petición mientras se renderizaba
  previewScale: 1,        // escala del lienzo en pantalla respecto al original
  cropOverlay: { active: false, rect: null }, // rectángulo en coordenadas de la imagen actual {x,y,w,h}
  cropEl: null,
  draggingText: null, // { id, pointerId }
  selectedText: null, // id del texto seleccionado (marco punteado, Supr lo borra)
};

let els = null;

export function initEditor() {
  els = {
    dropzone: document.getElementById('edDropzone'),
    fileInput: document.getElementById('edFileInput'),
    stage: document.getElementById('edStage'),
    canvas: document.getElementById('edCanvas'),
    spinner: document.getElementById('edSpinner'),
    empty: document.getElementById('edEmpty'),
    dims: document.getElementById('edDims'),
    toolbar: document.getElementById('edToolbar'),
    btnRotL: document.getElementById('edRotL'),
    btnRotR: document.getElementById('edRotR'),
    btnFlipH: document.getElementById('edFlipH'),
    btnFlipV: document.getElementById('edFlipV'),
    btnCrop: document.getElementById('edCrop'),
    btnResize: document.getElementById('edResize'),
    btnText: document.getElementById('edText'),
    btnUndo: document.getElementById('edUndo'),
    btnRedo: document.getElementById('edRedo'),
    btnReset: document.getElementById('edReset'),
    sliderB: document.getElementById('edSliderB'),
    sliderC: document.getElementById('edSliderC'),
    sliderS: document.getElementById('edSliderS'),
    outB: document.getElementById('edOutB'),
    outC: document.getElementById('edOutC'),
    outS: document.getElementById('edOutS'),
    chips: document.getElementById('edChips'),
    exportFormat: document.getElementById('edExportFormat'),
    exportQuality: document.getElementById('edExportQuality'),
    exportQualityOut: document.getElementById('edExportQualityOut'),
    exportQualityRow: document.getElementById('edExportQualityRow'),
    btnExport: document.getElementById('edBtnExport'),
    // ventana de recorte
    cropModal: document.getElementById('edCropModal'),
    cropTop: document.getElementById('edCropTop'),
    cropRight: document.getElementById('edCropRight'),
    cropBottom: document.getElementById('edCropBottom'),
    cropLeft: document.getElementById('edCropLeft'),
    btnCropApply: document.getElementById('edBtnCropApply'),
    btnCropCancel: document.getElementById('edBtnCropCancel'),
    // ventana de redimensión
    resizeModal: document.getElementById('edResizeModal'),
    resizeW: document.getElementById('edResizeW'),
    resizeH: document.getElementById('edResizeH'),
    resizeLock: document.getElementById('edResizeLock'),
    btnResizeApply: document.getElementById('edBtnResizeApply'),
    btnResizeCancel: document.getElementById('edBtnResizeCancel'),
    // ventana de texto
    textModal: document.getElementById('edTextModal'),
    textInput: document.getElementById('edTextInput'),
    textSize: document.getElementById('edTextSize'),
    textColor: document.getElementById('edTextColor'),
    textFont: document.getElementById('edTextFont'),
    btnTextApply: document.getElementById('edBtnTextApply'),
    btnTextCancel: document.getElementById('edBtnTextCancel'),
  };
  if (!els.dropzone) return;
  els.dropTitle = els.dropzone.querySelector('.dropzone__title');
  els.dropTitleIdle = els.dropTitle?.textContent || '';
  els.dropLabelIdle = els.dropzone.getAttribute('aria-label') || '';
  wireDropzone();
  wirePaste();
  wireToolbar();
  wireSliders();
  wireChips();
  wireExport();
  wireModals();
  wireKeyboard();
  wireCanvasPointerEvents();
  // Al cambiar el tamaño de la ventana cambia también la escala a la que
  // conviene renderizar: si no se rehace, la vista previa se queda borrosa al
  // agrandar (o desperdicia píxeles al encoger). Se espera a que pare.
  let reajuste = null;
  window.addEventListener('resize', () => {
    positionCropOverlay();
    clearTimeout(reajuste);
    reajuste = setTimeout(() => { if (state.baseSource) scheduleRerender(); }, 220);
  });
  updateUi();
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
  els.dropzone.addEventListener('drop', (e) => loadFile(e.dataTransfer?.files?.[0]));
  els.fileInput.addEventListener('change', () => {
    loadFile(els.fileInput.files?.[0]);
    els.fileInput.value = '';
  });
}

function wirePaste() {
  document.addEventListener('paste', (e) => {
    if (!isEditorActive()) return;
    // Con un diálogo abierto (o el cursor en un campo) el pegado es del
    // usuario: cargar otra imagen encima le tiraría el trabajo hecho.
    if (document.querySelector('.modal-backdrop.is-open')) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const files = imagesFromPaste(e);
    if (files.length) { e.preventDefault(); loadFile(files[0]); }
  });
}

async function loadFile(file) {
  if (!file) return;
  if (!ACCEPTED_TYPES.has(file.type)) { toast(tx('warnFormat', 'Formato no admitido.'), 'warn'); return; }
  if (file.size > MAX_BYTES) { toast(tx('warnSize', 'Demasiado grande.'), 'warn'); return; }
  try {
    deactivateCropOverlay();
    disposeBase();
    const src = await loadImageSource(file);
    // Mismo tope que el resto de la suite: por encima de 24 MP el lienzo base
    // se reduce a un lado seguro. Sin esto una foto de 50 MP reserva ~200 MB
    // por cada canvas de la cadena de operaciones.
    const safe = computeSafeScale(src.width, src.height);
    // Reducir en silencio y exportar más pequeño de lo esperado sería una
    // sorpresa desagradable: mejor decirlo.
    if (safe < 1) {
      toast(String(tx('infoDownscaled', 'Imagen muy grande: reducida a %n px de lado.'))
              .replace('%n', String(MAX_SIDE_SAFE)), 'warn', 6000);
    }
    state.baseSource = src.source;
    state.baseDispose = src.dispose;
    state.baseWidth = Math.max(1, Math.round(src.width * safe));
    state.baseHeight = Math.max(1, Math.round(src.height * safe));
    state.baseFile = file;
    state.baseHorneada = false;
    state.ops = [];
    state.cursor = -1;
    state.textOverlays = [];
    state.selectedText = null;
    state.activeFilter = 'original';
    state.color = { b: 0, c: 0, s: 0 };
    syncSliders();
    syncChips();
    els.empty.style.display = 'none';
    els.canvas.style.display = '';
    setStageLoaded(true);
    await scheduleRerender();
    updateUi();
  } catch (err) {
    console.error(err);
    toast(tx('errorLoadImage', 'No se pudo cargar.'), 'error');
  }
}

/* Con imagen cargada la zona de arrastre se encoge a una barra de "cambiar
   imagen": en pantalla completa se comía la mitad del alto útil del lienzo. */
function setStageLoaded(loaded) {
  els.stage?.classList.toggle('has-image', loaded);
  if (!els.dropTitle) return;
  const replace = document.body.dataset.edReplace || els.dropTitleIdle;
  els.dropTitle.textContent = loaded ? replace : els.dropTitleIdle;
  els.dropzone.setAttribute('aria-label', loaded ? replace : els.dropLabelIdle);
}

function disposeBase() {
  if (els.dims) els.dims.textContent = '';
  if (state.baseDispose) {
    try { state.baseDispose(); } catch {}
  }
  state.baseSource = null;
  state.baseDispose = null;
}

function wireToolbar() {
  els.btnRotL.addEventListener('click', () => pushOp({ type: 'rotate90', dir: -1 }));
  els.btnRotR.addEventListener('click', () => pushOp({ type: 'rotate90', dir: 1 }));
  els.btnFlipH.addEventListener('click', () => pushOp({ type: 'flip', axis: 'h' }));
  els.btnFlipV.addEventListener('click', () => pushOp({ type: 'flip', axis: 'v' }));
  els.btnCrop.addEventListener('click', () => openCropModal());
  els.btnResize.addEventListener('click', () => openResizeModal());
  els.btnText.addEventListener('click', () => openTextModal());
  els.btnUndo.addEventListener('click', undo);
  els.btnRedo.addEventListener('click', redo);
  els.btnReset.addEventListener('click', resetAll);
}

function wireSliders() {
  const onSlider = () => {
    state.color.b = Number(els.sliderB.value);
    state.color.c = Number(els.sliderC.value);
    state.color.s = Number(els.sliderS.value);
    els.outB.textContent = `${state.color.b > 0 ? '+' : ''}${state.color.b}`;
    els.outC.textContent = `${state.color.c > 0 ? '+' : ''}${state.color.c}`;
    els.outS.textContent = `${state.color.s > 0 ? '+' : ''}${state.color.s}`;
    coalesceColorOp();
    scheduleRerender();
  };
  els.sliderB.addEventListener('input', onSlider);
  els.sliderC.addEventListener('input', onSlider);
  els.sliderS.addEventListener('input', onSlider);
}

function syncSliders() {
  els.sliderB.value = state.color.b;
  els.sliderC.value = state.color.c;
  els.sliderS.value = state.color.s;
  els.outB.textContent = state.color.b > 0 ? `+${state.color.b}` : String(state.color.b);
  els.outC.textContent = state.color.c > 0 ? `+${state.color.c}` : String(state.color.c);
  els.outS.textContent = state.color.s > 0 ? `+${state.color.s}` : String(state.color.s);
  // Asignar .value no dispara eventos: avisamos a main.js para repintar el
  // recorrido naranja del carril. Sólo 'input' está enlazado a onSlider, así
  // que 'change' no re-entra en el render del editor.
  [els.sliderB, els.sliderC, els.sliderS].forEach(s => s.dispatchEvent(new Event('change')));
}

function coalesceColorOp() {
  coalesceOp({ type: 'color', params: { ...state.color } });
}

/* Funde la operación nueva con la de arriba si son del mismo tipo (mover un
   slider no deja treinta pasos en la pila), y si no, la apila.

   En los dos casos hay que tirar lo que quedara por rehacer: sustituir la de
   arriba también es una edición nueva. Sin eso, mover el brillo, añadir un
   texto, deshacerlo y volver a mover el brillo dejaba el texto descartado a un
   Ctrl+Y de distancia, y volvía al lienzo. Y lo descartado se lleva su objeto
   de texto, o se quedaría en memoria para siempre. */
function coalesceOp(next) {
  const top = state.ops[state.cursor];
  const descartados = state.ops.slice(state.cursor + 1);
  state.ops = state.ops.slice(0, state.cursor + 1);
  if (top && top.type === next.type) {
    state.ops[state.cursor] = next;
  } else {
    state.ops.push(next);
    if (state.ops.length > MAX_OPS) descartados.push(hornearLaMasVieja());
    state.cursor = state.ops.length - 1;
  }
  forgetOrphanText(descartados);
  updateUi();
}

function wireChips() {
  els.chips.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const name = chip.dataset.filter;
    state.activeFilter = name;
    syncChips();
    coalesceFilterOp(name);
    scheduleRerender();
  });
}

function coalesceFilterOp(name) {
  coalesceOp({ type: 'filter', params: { name } });
}

function syncChips() {
  els.chips.querySelectorAll('.chip').forEach(c => {
    c.classList.toggle('is-active', c.dataset.filter === state.activeFilter);
  });
}

/* Textos cuyo comando cae dentro del rango activo de la pila. Deshacer un
   "añadir texto" lo saca de aquí sin tocar el objeto. */
function activeTextOverlays() {
  const ids = new Set(state.ops.slice(0, state.cursor + 1)
    .filter(o => o.type === 'text').map(o => o.params.id));
  return state.textOverlays.filter(t => ids.has(t.id));
}

function pushOp(op) {
  if (!state.baseSource) return;
  const descartados = state.ops.slice(state.cursor + 1);
  state.ops = state.ops.slice(0, state.cursor + 1);
  state.ops.push(op);
  if (state.ops.length > MAX_OPS) descartados.push(hornearLaMasVieja());
  state.cursor = state.ops.length - 1;
  forgetOrphanText(descartados);
  scheduleRerender();
  updateUi();
}

/* La pila es a la vez el historial y el programa que dibuja la imagen, así que
   tirar la operación más vieja al llegar al tope no quitaba un paso de
   deshacer: deshacía el trabajo. Con treinta operaciones encima, un
   redimensionado a 200 px volvía solo a 600 y un rótulo desaparecía de la foto
   y de la exportación, las dos cosas sin avisar.

   Ahora la que sale se cuece en la imagen de partida a tamaño completo. Lo que
   cuesta el tope pasa a ser lo único que debe costar: ya no se puede deshacer
   hasta ahí. El resultado se queda. */
function hornearLaMasVieja() {
  const vieja = state.ops.shift();
  const lienzo = document.createElement('canvas');
  lienzo.width = state.baseWidth;
  lienzo.height = state.baseHeight;
  const ctx = lienzo.getContext('2d');
  if (!ctx) return vieja;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(state.baseSource, 0, 0, lienzo.width, lienzo.height);
  const cocido = vieja.type === 'text' ? pintarRotuloEn(lienzo, vieja.params.id)
                                       : applyOp(lienzo, vieja, 1);
  if (state.baseDispose) { try { state.baseDispose(); } catch {} state.baseDispose = null; }
  state.baseSource = cocido;
  state.baseWidth = cocido.width;
  state.baseHeight = cocido.height;
  // Reiniciar ya no puede limpiar solo la pila: la imagen de partida lleva
  // trabajo dentro. Se vuelve a leer el fichero original.
  state.baseHorneada = true;
  return vieja;
}

/* Cuece un rótulo a tamaño real. Es el mismo dibujo que hace el render, pero
   sin la escala de la vista previa. */
function pintarRotuloEn(lienzo, id) {
  const ov = state.textOverlays.find(t => t.id === id);
  if (!ov) return lienzo;
  const ctx = lienzo.getContext('2d');
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  ctx.font = `${ov.fontSize}px ${ov.font}`;
  ctx.fillStyle = ov.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 4;
  ctx.fillText(ov.text, ov.x * lienzo.width, ov.y * lienzo.height);
  ctx.restore();
  return lienzo;
}

/* Un comando de texto que sale de la pila (por rehacer descartado o por el
   tope de MAX_OPS) se lleva su objeto: si no, quedaría en memoria para siempre. */
function forgetOrphanText(descartados) {
  const ids = descartados.filter(o => o?.type === 'text').map(o => o.params.id);
  if (ids.length === 0) return;
  const vivos = new Set(state.ops.filter(o => o.type === 'text').map(o => o.params.id));
  for (const id of ids) {
    if (vivos.has(id)) continue;
    const i = state.textOverlays.findIndex(t => t.id === id);
    if (i !== -1) state.textOverlays.splice(i, 1);
    if (state.selectedText === id) state.selectedText = null;
  }
}

function undo() {
  if (state.cursor < 0) return;
  state.cursor--;
  syncStateFromOps();
  scheduleRerender();
  updateUi();
}

function redo() {
  if (state.cursor >= state.ops.length - 1) return;
  state.cursor++;
  syncStateFromOps();
  scheduleRerender();
  updateUi();
}

function syncStateFromOps() {
  if (state.selectedText && !activeTextOverlays().some(t => t.id === state.selectedText)) {
    state.selectedText = null;
  }
  // Recalcula desde las operaciones activas el estado que muestra la interfaz (deslizadores, chips).
  const active = state.ops.slice(0, state.cursor + 1);
  const lastColor = [...active].reverse().find(o => o.type === 'color');
  const lastFilter = [...active].reverse().find(o => o.type === 'filter');
  state.color = lastColor ? { ...lastColor.params } : { b: 0, c: 0, s: 0 };
  state.activeFilter = lastFilter ? lastFilter.params.name : 'original';
  syncSliders();
  syncChips();
}

function resetAll() {
  if (!state.baseSource) return;
  // Si el tope de la pila obligó a cocer algo en la imagen de partida, limpiar
  // la pila ya no devuelve el original: hay que volver a leer el fichero.
  if (state.baseHorneada && state.baseFile) {
    const fichero = state.baseFile;
    state.baseHorneada = false;
    loadFile(fichero);
    return;
  }
  deactivateCropOverlay();
  state.ops = [];
  state.cursor = -1;
  state.textOverlays = [];
  state.selectedText = null;
  state.color = { b: 0, c: 0, s: 0 };
  state.activeFilter = 'original';
  syncSliders();
  syncChips();
  scheduleRerender();
  updateUi();
}

function wireKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (!isEditorActive()) return;
    const target = e.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
                   target.tagName === 'SELECT' || target.isContentEditable)) return;
    // Deshacer/rehacer son globales, pero Supr y las flechas pertenecen al
    // lienzo: con el foco en un desplegable o un botón son de ese control.
    const enElLienzo = !target || target === document.body || target === els.canvas;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault();
      redo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedText && enElLienzo) {
      e.preventDefault();
      deleteSelectedText();
    } else if (e.key === 'Escape' && state.selectedText) {
      state.selectedText = null;
      scheduleRerender();
    } else if (state.selectedText && enElLienzo && e.key.startsWith('Arrow')) {
      // Colocar el texto con el ratón al píxel es incómodo; las flechas lo
      // mueven fino (Mayús, a saltos de diez).
      const paso = (e.shiftKey ? 10 : 1);
      const dx = (e.key === 'ArrowRight' ? paso : e.key === 'ArrowLeft' ? -paso : 0);
      const dy = (e.key === 'ArrowDown' ? paso : e.key === 'ArrowUp' ? -paso : 0);
      if (!dx && !dy) return;
      e.preventDefault();
      nudgeSelectedText(dx, dy);
    }
  });
}

function nudgeSelectedText(dx, dy) {
  const ov = activeTextOverlays().find(t => t.id === state.selectedText);
  if (!ov) return;
  ov.x = clamp(ov.x + dx / Math.max(1, els.canvas.width), 0, 1);
  ov.y = clamp(ov.y + dy / Math.max(1, els.canvas.height), 0, 1);
  scheduleRerender();
}

/* Un texto añadido solo se podía quitar con "Reiniciar", que además borraba
   todas las demás operaciones. Ahora se selecciona con un clic y se borra. */
function deleteSelectedText() {
  const id = state.selectedText;
  const i = state.textOverlays.findIndex(t => t.id === id);
  if (i === -1) return;
  state.textOverlays.splice(i, 1);
  // También sale su comando: si no, rehacer resucitaría un texto inexistente.
  const j = state.ops.findIndex(o => o.type === 'text' && o.params.id === id);
  if (j !== -1) {
    state.ops.splice(j, 1);
    if (j <= state.cursor) state.cursor--;
  }
  state.selectedText = null;
  scheduleRerender();
  updateUi();
}

function isEditorActive() {
  return document.querySelector('[data-tab="editor"]')?.classList.contains('is-active');
}

function updateUi() {
  els.btnUndo.disabled = state.cursor < 0;
  els.btnRedo.disabled = state.cursor >= state.ops.length - 1;
  els.btnReset.disabled = state.cursor < 0;
  const hasBase = !!state.baseSource;
  els.btnExport.disabled = !hasBase;
  [els.btnRotL, els.btnRotR, els.btnFlipH, els.btnFlipV, els.btnCrop, els.btnResize, els.btnText]
    .forEach(b => { b.disabled = !hasBase; });
  [els.sliderB, els.sliderC, els.sliderS].forEach(s => { s.disabled = !hasBase; });
}

/* ---------- Ventanas modales: recorte, redimensión, texto ---------- */

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), ' +
                  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let modalReturnFocus = null;

function focusablesIn(root) {
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter(el => el.offsetParent !== null);
}

/* Un diálogo con aria-modal necesita foco dentro, Escape para salir y devolver
   el foco a quien lo abrió; sin eso el teclado se queda detrás del velo. */
function openModal(backdrop, firstFocus) {
  modalReturnFocus = document.activeElement;
  backdrop.classList.add('is-open');
  (firstFocus || focusablesIn(backdrop)[0])?.focus();
}

function closeModal(backdrop) {
  backdrop.classList.remove('is-open');
  if (backdrop === els.cropModal) deactivateCropOverlay();
  const back = modalReturnFocus;
  modalReturnFocus = null;
  if (back && document.contains(back)) back.focus();
}

function openCropModal() {
  if (!state.baseSource) return;
  activateCropOverlay();
  syncCropInputsFromRect();
  openModal(els.cropModal, els.cropTop);
  // El recuadro se arrastra sobre el lienzo: hay que dejarlo a la vista, y en
  // pantallas estrechas el panel se le pone encima, así que se descuenta.
  requestAnimationFrame(revealCanvasForCrop);
}

function revealCanvasForCrop() {
  const canvas = els.canvas.getBoundingClientRect();
  const panel = els.cropModal.querySelector('.modal')?.getBoundingClientRect();
  const seSolapan = panel && panel.left < canvas.right && panel.right > canvas.left;
  const libre = window.innerHeight - (seSolapan ? window.innerHeight - panel.top : 0);
  const y = window.scrollY + canvas.top;
  const destino = canvas.height <= libre
    ? y - Math.max(12, (libre - canvas.height) / 2)   // cabe entero: céntralo en el hueco
    : y - 12;                                          // no cabe: enseña al menos el borde de arriba
  try { window.scrollTo({ top: Math.max(0, destino), behavior: 'smooth' }); }
  catch { window.scrollTo(0, Math.max(0, destino)); }
}

function openResizeModal() {
  if (!state.baseSource) return;
  const dims = currentRenderDims();
  els.resizeW.value = dims.w;
  els.resizeH.value = dims.h;
  els.resizeLock.checked = true;
  openModal(els.resizeModal, els.resizeW);
}

function openTextModal() {
  if (!state.baseSource) return;
  els.textInput.value = '';
  els.textSize.value = 48;
  els.textColor.value = '#ffffff';
  openModal(els.textModal, els.textInput);
}

function wireModals() {
  els.btnCropApply.addEventListener('click', () => {
    let t, r, b, l;
    if (state.cropOverlay.active && state.cropOverlay.rect) {
      const W = els.canvas.width, H = els.canvas.height;
      const rc = state.cropOverlay.rect;
      t = rc.y / H;
      l = rc.x / W;
      r = (W - rc.x - rc.w) / W;
      b = (H - rc.y - rc.h) / H;
    } else {
      t = clamp(Number(els.cropTop.value), 0, 49) / 100;
      r = clamp(Number(els.cropRight.value), 0, 49) / 100;
      b = clamp(Number(els.cropBottom.value), 0, 49) / 100;
      l = clamp(Number(els.cropLeft.value), 0, 49) / 100;
    }
    if (t + b >= 1 || l + r >= 1) {
      toast(tx('warnCropInvalid', 'Los valores de recorte son demasiado grandes.'), 'warn');
      return;
    }
    closeModal(els.cropModal);
    pushOp({ type: 'crop', params: { top: t, right: r, bottom: b, left: l } });
  });
  els.btnCropCancel.addEventListener('click', () => closeModal(els.cropModal));
  [els.cropTop, els.cropRight, els.cropBottom, els.cropLeft].forEach(inp => {
    inp.addEventListener('input', syncRectFromCropInputs);
  });

  let resizeLockRatio = 1;
  els.resizeW.addEventListener('input', () => {
    if (!els.resizeLock.checked) return;
    const dims = currentRenderDims();
    resizeLockRatio = dims.w / dims.h;
    els.resizeH.value = Math.round(Number(els.resizeW.value) / resizeLockRatio);
  });
  els.resizeH.addEventListener('input', () => {
    if (!els.resizeLock.checked) return;
    const dims = currentRenderDims();
    resizeLockRatio = dims.w / dims.h;
    els.resizeW.value = Math.round(Number(els.resizeH.value) * resizeLockRatio);
  });
  els.btnResizeApply.addEventListener('click', () => {
    const w = clamp(Math.round(Number(els.resizeW.value)), 1, 12000);
    const h = clamp(Math.round(Number(els.resizeH.value)), 1, 12000);
    closeModal(els.resizeModal);
    pushOp({ type: 'resize', params: { w, h } });
  });
  els.btnResizeCancel.addEventListener('click', () => closeModal(els.resizeModal));

  els.btnTextApply.addEventListener('click', () => {
    const text = els.textInput.value.trim();
    if (!text) { closeModal(els.textModal); return; }
    const fontSize = clamp(Math.round(Number(els.textSize.value)), 8, 400);
    const color = els.textColor.value || '#ffffff';
    const font = (els.textFont && els.textFont.value) || 'Inter, system-ui, sans-serif';
    closeModal(els.textModal);
    const id = Math.random().toString(36).slice(2, 11);
    state.textOverlays.push({
      id,
      text, fontSize, color,
      x: 0.5, y: 0.5,  // centro normalizado
      font,
    });
    state.selectedText = id;
    // Añadir texto es una acción como rotar o recortar: tiene que entrar en la
    // pila para que Ctrl+Z la deshaga. El texto en sí se sigue pintando al
    // final, encima de todo, así que rotar después no lo tuerce.
    pushOp({ type: 'text', params: { id } });
  });
  els.btnTextCancel.addEventListener('click', () => closeModal(els.textModal));

  // Cerrar al pulsar el velo, con Escape, y atrapar el tabulador dentro.
  [els.cropModal, els.resizeModal, els.textModal].forEach(m => {
    m.addEventListener('click', (e) => { if (e.target === m) closeModal(m); });
    m.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeModal(m); return; }
      // El de recorte no es aria-modal: deja el lienzo accesible a propósito,
      // así que tampoco debe secuestrar el tabulador.
      if (e.key !== 'Tab' || m === els.cropModal) return;
      const f = focusablesIn(m);
      if (f.length === 0) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  });
}

/* ---------- Exportación ---------- */

function wireExport() {
  els.exportQuality.addEventListener('input', () => {
    els.exportQualityOut.textContent = (Number(els.exportQuality.value) / 100).toFixed(2);
  });
  els.exportFormat.addEventListener('change', () => {
    const fmt = els.exportFormat.value;
    els.exportQualityRow.style.display = (fmt === 'jpg' || fmt === 'webp') ? '' : 'none';
  });
  els.btnExport.addEventListener('click', exportImage);
}

async function exportImage() {
  if (!state.baseSource) return;
  const result = await renderToCanvas(1);   // la exportación, siempre a tamaño real
  // renderToCanvas devuelve null si ya hay un render en curso: avisar en vez de
  // no hacer nada, que parece que el botón está roto.
  if (!result) { toast(tx('warnProcessing', 'Espera a que termine.'), 'warn'); return; }
  const fmt = els.exportFormat.value;
  const q = Number(els.exportQuality.value) / 100;
  let mime, ext;
  if (fmt === 'jpg') { mime = 'image/jpeg'; ext = 'jpg'; }
  else if (fmt === 'png') { mime = 'image/png'; ext = 'png'; }
  else { mime = 'image/webp'; ext = 'webp'; }
  try {
    // JPEG no tiene canal alfa: lo transparente saldría negro si no se aplana
    // antes sobre blanco.
    const out = mime === 'image/jpeg' ? flattenOnWhite(result) : result;
    const blob = await safeToBlob(out, mime, mime === 'image/png' ? undefined : q);
    const base = state.baseFile ? state.baseFile.name : 'kiacos-edit';
    downloadBlob(blob, swapExt(base, ext));
    // El peso importa: los marketplaces tienen límite de subida.
    toast(`${tx('infoExported', 'Exportado.')} ${formatBytes(blob.size)}`, 'success');
  } catch (err) {
    console.error(err);
    toast(tx('errorExport', 'No se pudo exportar.'), 'error');
  }
}

/* Copia el lienzo sobre fondo blanco. Necesario antes de codificar a JPEG. */
function flattenOnWhite(srcCanvas) {
  const dst = document.createElement('canvas');
  dst.width = srcCanvas.width;
  dst.height = srcCanvas.height;
  const ctx = dst.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dst.width, dst.height);
  ctx.drawImage(srcCanvas, 0, 0);
  return dst;
}

/* ---------- Cadena de renderizado (asíncrona, micro indicador de carga, cede el turno con rAF) ---------- */

function scheduleRerender() {
  if (state.rafPending) return;
  state.rafPending = true;
  requestAnimationFrame(async () => {
    state.rafPending = false;
    await renderToDisplay();
  });
}

async function renderToDisplay() {
  if (!state.baseSource) return;
  const scale = previewScale();
  const canvas = await renderToCanvas(scale);
  // Si había un render en curso, este se descarta; hay que dejar constancia o
  // el último movimiento del slider se quedaría sin pintar.
  if (!canvas) { state.pendingRender = true; return; }
  state.previewScale = scale;
  const ctx = els.canvas.getContext('2d');
  // El recuadro de recorte vive en píxeles del lienzo visible: si la escala
  // cambia (redimensionar la ventana con el recorte abierto), hay que llevarlo.
  if (state.cropOverlay.active && state.cropOverlay.rect &&
      els.canvas.width && els.canvas.height &&
      (els.canvas.width !== canvas.width || els.canvas.height !== canvas.height)) {
    const fx = canvas.width / els.canvas.width;
    const fy = canvas.height / els.canvas.height;
    const r = state.cropOverlay.rect;
    state.cropOverlay.rect = { x: r.x * fx, y: r.y * fy, w: r.w * fx, h: r.h * fy };
  }
  els.canvas.width = canvas.width;
  els.canvas.height = canvas.height;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(canvas, 0, 0);
  drawTextSelection(ctx);
  // Tamaño real del fichero que se exportaría, no el de la vista previa.
  if (els.dims) {
    const d = currentRenderDims();
    els.dims.textContent = `${d.w} × ${d.h} px`;
  }
  if (state.cropOverlay.active) positionCropOverlay();
}

/* Escala a la que basta renderizar para la pantalla. Una foto de móvil son
   12 Mpx y la vista no pasa de unos 800 CSS px: replicar la cadena entera a
   tamaño completo en cada tirón del slider cuesta casi un segundo por
   fotograma. Se calcula sobre las dimensiones FINALES, así que un
   redimensionado explícito sigue viéndose nítido. */
function previewScale() {
  const wrap = els.canvas.parentElement;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ladoMax = Math.max(Math.max(320, wrap ? wrap.clientWidth : 800),
                           Math.max(320, window.innerHeight * 0.7)) * dpr;
  const { w, h } = currentRenderDims();
  return Math.min(ladoMax / Math.max(w, h), 1);
}

async function renderToCanvas(scale = 1) {
  if (!state.baseSource) return null;
  if (state.isRendering) return null;
  state.isRendering = true;
  els.spinner.classList.add('is-visible');

  try {
    // Se parte de la base
    const bw = Math.max(1, Math.round(state.baseWidth * scale));
    const bh = Math.max(1, Math.round(state.baseHeight * scale));
    let cur = document.createElement('canvas');
    cur.width = bw;
    cur.height = bh;
    const cx = cur.getContext('2d');
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(state.baseSource, 0, 0, bw, bh);

    const active = state.ops.slice(0, state.cursor + 1);
    let i = 0;
    for (const op of active) {
      cur = applyOp(cur, op, scale);
      i++;
      if (i % 5 === 0) await new Promise(r => requestAnimationFrame(r));
    }

    // Los textos se aplican al final
    const visibles = activeTextOverlays();
    if (visibles.length > 0) {
      // Este contexto viene de la última operación de la cadena: se parte de
      // cero para no heredar su transformación ni su filtro.
      const ctx = cur.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.filter = 'none';
      for (const t of visibles) {
        ctx.save();
        ctx.font = `${t.fontSize * scale}px ${t.font}`;
        ctx.fillStyle = t.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,0.4)';
        ctx.shadowBlur = 4 * scale;
        ctx.fillText(t.text, t.x * cur.width, t.y * cur.height);
        ctx.restore();
      }
    }

    return cur;
  } finally {
    state.isRendering = false;
    els.spinner.classList.remove('is-visible');
    if (state.pendingRender) {
      state.pendingRender = false;
      scheduleRerender();
    }
  }
}

/* Caja del texto en coordenadas del lienzo actual. */
function textBox(ctx, ov, w, h) {
  // El lienzo visible puede estar a escala reducida; el tamaño de fuente está
  // en píxeles del original.
  const size = ov.fontSize * state.previewScale;
  ctx.save();
  ctx.font = `${size}px ${ov.font}`;
  const tw = ctx.measureText(ov.text).width;
  ctx.restore();
  return { x: ov.x * w - tw / 2, y: ov.y * h - size / 2, w: tw, h: size };
}

/* Marco punteado del texto seleccionado. Va solo sobre el lienzo visible;
   renderToCanvas (que es lo que se exporta) no lo conoce. */
function drawTextSelection(ctx) {
  const ov = activeTextOverlays().find(t => t.id === state.selectedText);
  if (!ov) return;
  const w = els.canvas.width, h = els.canvas.height;
  const box = textBox(ctx, ov, w, h);
  const pad = Math.max(4, box.h * 0.12);
  const line = Math.max(1.5, w / 600);
  ctx.save();
  ctx.setLineDash([line * 4, line * 3]);
  ctx.lineWidth = line;
  ctx.strokeStyle = '#FF7A45';
  ctx.strokeRect(box.x - pad, box.y - pad, box.w + pad * 2, box.h + pad * 2);
  ctx.restore();
}

function applyOp(srcCanvas, op, scale = 1) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;

  if (op.type === 'rotate90') {
    const dst = document.createElement('canvas');
    dst.width = h; dst.height = w;
    const ctx = dst.getContext('2d');
    // El lienzo que sale de aquí es el que recibe los rótulos al final de la
    // cadena, y se pintan con este mismo contexto: si la transformación se
    // queda puesta, fillText va a otro sitio y el texto desaparece de la foto.
    ctx.save();
    ctx.translate(h / 2, w / 2);
    ctx.rotate((op.dir > 0 ? 90 : -90) * Math.PI / 180);
    ctx.drawImage(srcCanvas, -w / 2, -h / 2);
    ctx.restore();
    return dst;
  }
  if (op.type === 'flip') {
    const dst = document.createElement('canvas');
    dst.width = w; dst.height = h;
    const ctx = dst.getContext('2d');
    ctx.save();
    if (op.axis === 'h') { ctx.translate(w, 0); ctx.scale(-1, 1); }
    else { ctx.translate(0, h); ctx.scale(1, -1); }
    ctx.drawImage(srcCanvas, 0, 0);
    ctx.restore();
    return dst;
  }
  if (op.type === 'crop') {
    const { top, right, bottom, left } = op.params;
    const sx = Math.round(w * left);
    const sy = Math.round(h * top);
    const sw = Math.max(1, Math.round(w * (1 - left - right)));
    const sh = Math.max(1, Math.round(h * (1 - top - bottom)));
    const dst = document.createElement('canvas');
    dst.width = sw; dst.height = sh;
    dst.getContext('2d').drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return dst;
  }
  if (op.type === 'resize') {
    // El único comando con píxeles absolutos: hay que escalarlo igual que el
    // resto para que la vista previa siga siendo proporcional.
    const rw = Math.max(1, Math.round(op.params.w * scale));
    const rh = Math.max(1, Math.round(op.params.h * scale));
    const dst = document.createElement('canvas');
    dst.width = rw;
    dst.height = rh;
    const ctx = dst.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, 0, 0, rw, rh);
    return dst;
  }
  if (op.type === 'filter') {
    return applyFilterPreset(srcCanvas, op.params.name);
  }
  if (op.type === 'color') {
    return applyColor(srcCanvas, op.params);
  }
  return srcCanvas;
}

function applyFilterPreset(srcCanvas, name) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const dst = document.createElement('canvas');
  dst.width = w; dst.height = h;
  const ctx = dst.getContext('2d');

  if (name === 'original' || !name) {
    ctx.drawImage(srcCanvas, 0, 0);
    return dst;
  }

  let filterStr = '';
  switch (name) {
    case 'bw':      filterStr = 'grayscale(1) contrast(1.05)'; break;
    case 'sepia':   filterStr = 'sepia(0.85) saturate(1.1)'; break;
    case 'vintage': filterStr = 'sepia(0.35) contrast(0.95) saturate(0.85) brightness(0.95)'; break;
    case 'cool':    filterStr = 'hue-rotate(-10deg) saturate(1.1) brightness(1.02)'; break;
    case 'warm':    filterStr = 'sepia(0.2) saturate(1.3) brightness(1.05)'; break;
  }

  if (SUPPORTS_FILTER && filterStr) {
    ctx.filter = filterStr;
    ctx.drawImage(srcCanvas, 0, 0);
    ctx.filter = 'none';   // o los rótulos saldrían filtrados también
    return dst;
  }

  // Sin ctx.filter (Safari anterior a 16.4) los presets se aplican a mano. Antes
  // solo estaba el blanco y negro: los otros cuatro no hacían nada y el usuario
  // veía el chip marcado sin ningún cambio en la foto.
  ctx.drawImage(srcCanvas, 0, 0);
  const P = {
    //        gris  sepia  contraste  saturación  brillo  cálido(R±)  frío(B±)
    bw:      { gris: 1,    sepia: 0,    c: 1.05, s: 1,    b: 1,    t: 0 },
    sepia:   { gris: 0,    sepia: 0.85, c: 1,    s: 1.1,  b: 1,    t: 0 },
    vintage: { gris: 0,    sepia: 0.35, c: 0.95, s: 0.85, b: 0.95, t: 0 },
    cool:    { gris: 0,    sepia: 0,    c: 1,    s: 1.1,  b: 1.02, t: -10 },
    warm:    { gris: 0,    sepia: 0.2,  c: 1,    s: 1.3,  b: 1.05, t: 0 },
  }[name];
  if (!P) return dst;
  try {
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    const cf = (259 * ((P.c - 1) * 255 + 255)) / (255 * (259 - (P.c - 1) * 255));
    for (let i = 0; i < d.length; i += 4) {
      let R = d[i], G = d[i + 1], B = d[i + 2];
      const gris = R * 0.299 + G * 0.587 + B * 0.114;
      if (P.sepia) {   // matriz de sepia de la especificación de filtros CSS
        const sR = R * 0.393 + G * 0.769 + B * 0.189;
        const sG = R * 0.349 + G * 0.686 + B * 0.168;
        const sB = R * 0.272 + G * 0.534 + B * 0.131;
        R += (sR - R) * P.sepia; G += (sG - G) * P.sepia; B += (sB - B) * P.sepia;
      }
      if (P.gris) { R = G = B = gris; }
      if (P.b !== 1) { R *= P.b; G *= P.b; B *= P.b; }
      if (P.c !== 1) { R = cf * (R - 128) + 128; G = cf * (G - 128) + 128; B = cf * (B - 128) + 128; }
      if (P.s !== 1) {
        const g2 = R * 0.299 + G * 0.587 + B * 0.114;
        R = g2 + (R - g2) * P.s; G = g2 + (G - g2) * P.s; B = g2 + (B - g2) * P.s;
      }
      if (P.t) { R += P.t / 3; B -= P.t / 3; }   // aproximación del giro de tono
      d[i]     = clamp(R, 0, 255);
      d[i + 1] = clamp(G, 0, 255);
      d[i + 2] = clamp(B, 0, 255);
    }
    ctx.putImageData(id, 0, 0);
  } catch {}
  return dst;
}

function applyColor(srcCanvas, params) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const dst = document.createElement('canvas');
  dst.width = w; dst.height = h;
  const ctx = dst.getContext('2d');
  const b = 1 + params.b / 100;
  const c = 1 + params.c / 100;
  const s = 1 + params.s / 100;

  if (SUPPORTS_FILTER) {
    ctx.filter = `brightness(${b}) contrast(${c}) saturate(${s})`;
    ctx.drawImage(srcCanvas, 0, 0);
    ctx.filter = 'none';   // o los rótulos saldrían filtrados también
    return dst;
  }

  ctx.drawImage(srcCanvas, 0, 0);
  try {
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    const bAdj = params.b * 2.55;
    const cFactor = (259 * (params.c + 255)) / (255 * (259 - params.c));
    for (let i = 0; i < d.length; i += 4) {
      // brillo
      let R = d[i] + bAdj;
      let G = d[i + 1] + bAdj;
      let B = d[i + 2] + bAdj;
      // contraste
      R = cFactor * (R - 128) + 128;
      G = cFactor * (G - 128) + 128;
      B = cFactor * (B - 128) + 128;
      // saturación
      const grey = R * 0.299 + G * 0.587 + B * 0.114;
      R = grey + (R - grey) * s;
      G = grey + (G - grey) * s;
      B = grey + (B - grey) * s;
      d[i] = clamp(R, 0, 255);
      d[i + 1] = clamp(G, 0, 255);
      d[i + 2] = clamp(B, 0, 255);
    }
    ctx.putImageData(id, 0, 0);
  } catch {}
  return dst;
}

function currentRenderDims() {
  // Dimensiones actuales aproximadas: se reproduce sin las operaciones costosas.
  let w = state.baseWidth, h = state.baseHeight;
  const active = state.ops.slice(0, state.cursor + 1);
  for (const op of active) {
    if (op.type === 'rotate90') { const t = w; w = h; h = t; }
    else if (op.type === 'crop') {
      const { top, right, bottom, left } = op.params;
      w = Math.max(1, Math.round(w * (1 - left - right)));
      h = Math.max(1, Math.round(h * (1 - top - bottom)));
    } else if (op.type === 'resize') {
      w = op.params.w; h = op.params.h;
    }
  }
  return { w, h };
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

/* ---------- Recuadro visual de recorte ---------- */

function ensureCropDom() {
  if (state.cropEl) return;
  const wrap = els.canvas.parentElement; // .editor-canvas-wrap
  const root = document.createElement('div');
  root.className = 'crop-overlay';
  root.innerHTML = `
    <div class="crop-overlay__rect">
      <div class="crop-overlay__handle" data-h="nw"></div>
      <div class="crop-overlay__handle" data-h="n"></div>
      <div class="crop-overlay__handle" data-h="ne"></div>
      <div class="crop-overlay__handle" data-h="e"></div>
      <div class="crop-overlay__handle" data-h="se"></div>
      <div class="crop-overlay__handle" data-h="s"></div>
      <div class="crop-overlay__handle" data-h="sw"></div>
      <div class="crop-overlay__handle" data-h="w"></div>
    </div>
  `;
  root.style.display = 'none';
  wrap.appendChild(root);
  state.cropEl = root;
  attachCropDragHandlers(root);
}

function activateCropOverlay() {
  if (!state.baseSource) return;
  ensureCropDom();
  const W = els.canvas.width, H = els.canvas.height;
  state.cropOverlay.active = true;
  state.cropOverlay.rect = { x: 0, y: 0, w: W, h: H };
  state.cropEl.style.display = 'block';
  positionCropOverlay();
}

function deactivateCropOverlay() {
  state.cropOverlay.active = false;
  state.cropOverlay.rect = null;
  if (state.cropEl) state.cropEl.style.display = 'none';
}

function positionCropOverlay() {
  if (!state.cropOverlay.active || !state.cropEl) return;
  const canvasRect = els.canvas.getBoundingClientRect();
  const wrap = state.cropEl.parentElement;
  const wrapRect = wrap.getBoundingClientRect();
  const cssX = canvasRect.left - wrapRect.left;
  const cssY = canvasRect.top - wrapRect.top;
  state.cropEl.style.position = 'absolute';
  state.cropEl.style.left = cssX + 'px';
  state.cropEl.style.top = cssY + 'px';
  state.cropEl.style.width = canvasRect.width + 'px';
  state.cropEl.style.height = canvasRect.height + 'px';
  const ratioX = canvasRect.width / Math.max(1, els.canvas.width);
  const ratioY = canvasRect.height / Math.max(1, els.canvas.height);
  const r = state.cropOverlay.rect;
  const rectEl = state.cropEl.querySelector('.crop-overlay__rect');
  rectEl.style.left = (r.x * ratioX) + 'px';
  rectEl.style.top = (r.y * ratioY) + 'px';
  rectEl.style.width = (r.w * ratioX) + 'px';
  rectEl.style.height = (r.h * ratioY) + 'px';
}

function syncCropInputsFromRect() {
  if (!state.cropOverlay.active || !state.cropOverlay.rect) return;
  const r = state.cropOverlay.rect;
  const W = els.canvas.width, H = els.canvas.height;
  els.cropTop.value    = Math.round((r.y / H) * 100);
  els.cropLeft.value   = Math.round((r.x / W) * 100);
  els.cropRight.value  = Math.round(((W - r.x - r.w) / W) * 100);
  els.cropBottom.value = Math.round(((H - r.y - r.h) / H) * 100);
}

function syncRectFromCropInputs() {
  if (!state.cropOverlay.active) return;
  const W = els.canvas.width, H = els.canvas.height;
  const t = clamp(Number(els.cropTop.value) || 0, 0, 49) / 100;
  const l = clamp(Number(els.cropLeft.value) || 0, 0, 49) / 100;
  const r = clamp(Number(els.cropRight.value) || 0, 0, 49) / 100;
  const b = clamp(Number(els.cropBottom.value) || 0, 0, 49) / 100;
  state.cropOverlay.rect = {
    x: W * l,
    y: H * t,
    w: Math.max(10, W * (1 - l - r)),
    h: Math.max(10, H * (1 - t - b)),
  };
  positionCropOverlay();
}

function attachCropDragHandlers(root) {
  let drag = null;
  const minSize = 10;
  const onMove = (e) => {
    if (!drag) return;
    const canvasRect = els.canvas.getBoundingClientRect();
    const ratioX = els.canvas.width / Math.max(1, canvasRect.width);
    const ratioY = els.canvas.height / Math.max(1, canvasRect.height);
    const dxImg = (e.clientX - drag.startX) * ratioX;
    const dyImg = (e.clientY - drag.startY) * ratioY;
    const W = els.canvas.width, H = els.canvas.height;
    let { x, y, w, h } = drag.startRect;
    if (drag.handle === 'move') {
      x = clamp(x + dxImg, 0, W - w);
      y = clamp(y + dyImg, 0, H - h);
    } else {
      const left = drag.handle.includes('w');
      const right = drag.handle.includes('e');
      const top = drag.handle.includes('n');
      const bottom = drag.handle.includes('s');
      if (left) {
        const nx = clamp(x + dxImg, 0, x + w - minSize);
        w = w + (x - nx); x = nx;
      }
      if (right) { w = clamp(w + dxImg, minSize, W - x); }
      if (top) {
        const ny = clamp(y + dyImg, 0, y + h - minSize);
        h = h + (y - ny); y = ny;
      }
      if (bottom) { h = clamp(h + dyImg, minSize, H - y); }
    }
    state.cropOverlay.rect = { x, y, w, h };
    positionCropOverlay();
    syncCropInputsFromRect();
  };
  const onUp = () => {
    drag = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  root.addEventListener('pointerdown', (e) => {
    if (!state.cropOverlay.active || !state.cropOverlay.rect) return;
    const handle = e.target?.dataset?.h;
    const isRectArea = e.target.classList?.contains('crop-overlay__rect');
    if (!handle && !isRectArea) return;
    e.preventDefault();
    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...state.cropOverlay.rect },
      handle: handle || 'move',
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

/* ---------- Puntero sobre el lienzo (arrastre de texto) ---------- */

function wireCanvasPointerEvents() {
  let drag = null;
  els.canvas.addEventListener('pointerdown', (e) => {
    if (state.cropOverlay.active) return;
    if (!state.baseSource) return;
    const hit = hitTestText(e);
    if (!hit) {
      if (state.selectedText) { state.selectedText = null; scheduleRerender(); }
      return;
    }
    e.preventDefault();
    if (state.selectedText !== hit.id) { state.selectedText = hit.id; scheduleRerender(); }
    els.canvas.focus?.();
    drag = { id: hit.id, pointerId: e.pointerId };
    state.draggingText = drag;
    try { els.canvas.setPointerCapture(e.pointerId); } catch {}
  });
  els.canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const rect = els.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const ov = state.textOverlays.find(t => t.id === drag.id);
    if (!ov) return;
    ov.x = clamp(x, 0, 1);
    ov.y = clamp(y, 0, 1);
    scheduleRerender();
  });
  const finish = () => {
    if (!drag) return;
    try { els.canvas.releasePointerCapture(drag.pointerId); } catch {}
    drag = null;
    state.draggingText = null;
  };
  els.canvas.addEventListener('pointerup', finish);
  els.canvas.addEventListener('pointercancel', finish);

  els.canvas.addEventListener('wheel', (e) => {
    if (state.cropOverlay.active) return;
    if (!state.baseSource) return;
    const hit = hitTestText(e);
    if (!hit) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 1.08 : 1 / 1.08;
    hit.fontSize = clamp(Math.round(hit.fontSize * step), 8, 400);
    scheduleRerender();
  }, { passive: false });

}

function hitTestText(e) {
  const visibles = activeTextOverlays();
  if (visibles.length === 0) return null;
  const rect = els.canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  const ctx = els.canvas.getContext('2d');
  const w = Math.max(1, els.canvas.width), h = Math.max(1, els.canvas.height);
  for (let i = visibles.length - 1; i >= 0; i--) {
    const ov = visibles[i];
    const box = textBox(ctx, ov, w, h);
    const px = nx * w, py = ny * h;
    if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) return ov;
  }
  return null;
}

export function isEditorRendering() { return state.isRendering; }
