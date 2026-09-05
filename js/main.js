/* ============================================================
   main.js — Bootstrap, tab router, language switcher,
   options head toggle, beforeunload guard.
   Always uses absolute imports (/js/...).
   Tema «Darkroom»: oscuro único, sin selector de tema.
   ============================================================ */

import { initAds } from '/js/ads-loader.js';
import { initAntidup, isAntidupProcessing } from '/js/modules/antidup.js';
import { initConverter, isConverterProcessing } from '/js/modules/converter.js';
import { initEditor, isEditorRendering } from '/js/modules/editor.js';

const VALID_TABS = new Set(['antidup', 'editor', 'converter']);
const DEFAULT_TAB = 'antidup';

function getInitialTab() {
  const h = (window.location.hash || '').replace('#', '');
  return VALID_TABS.has(h) ? h : DEFAULT_TAB;
}

function setTab(name, { focus = false } = {}) {
  if (!VALID_TABS.has(name)) name = DEFAULT_TAB;
  document.querySelectorAll('.tab-panel').forEach(p => {
    p.classList.toggle('is-active', p.dataset.tab === name);
  });
  document.querySelectorAll('.tabs-nav__btn').forEach(b => {
    const on = b.dataset.tabTarget === name;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', String(on));
    // Tabindex móvil (APG): sólo la pestaña activa entra en el orden de
    // tabulación; entre pestañas se navega con las flechas.
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  if (window.location.hash !== `#${name}`) {
    history.replaceState(null, '', `#${name}`);
  }
}

function wireTabs() {
  const btns = Array.from(document.querySelectorAll('.tabs-nav__btn'));
  btns.forEach(b => {
    b.addEventListener('click', () => setTab(b.dataset.tabTarget));
  });
  const nav = document.querySelector('.tabs-nav');
  nav?.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement);
    if (i === -1) return;
    const last = btns.length - 1;
    let next = null;
    if (e.key === 'ArrowRight') next = i === last ? 0 : i + 1;
    else if (e.key === 'ArrowLeft') next = i === 0 ? last : i - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next === null) return;
    e.preventDefault();
    setTab(btns[next].dataset.tabTarget, { focus: true });
  });
  window.addEventListener('hashchange', () => {
    const h = (window.location.hash || '').replace('#', '');
    if (VALID_TABS.has(h)) setTab(h);
  });
}

function wireLangSwitcher() {
  const trigger = document.getElementById('langTrigger');
  const menu = trigger?.closest('.menu');
  if (!trigger || !menu) return;
  const items = Array.from(menu.querySelectorAll('[data-lang]'));

  const setOpen = (open, { focusFirst = false } = {}) => {
    menu.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) items[0]?.focus();
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!menu.classList.contains('is-open'));
  });
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true, { focusFirst: true }); }
  });
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target)) setOpen(false);
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    setOpen(false);
    trigger.focus();
  });

  // Los ítems son enlaces reales (funcionan sin JS y se pueden abrir en otra
  // pestaña); aquí sólo se les añade el hash de la pestaña activa.
  items.forEach(link => {
    link.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      const hash = window.location.hash || `#${DEFAULT_TAB}`;
      window.location.href = `/${link.dataset.lang}${hash}`;
    });
  });
}

function wireBeforeUnload() {
  window.addEventListener('beforeunload', (e) => {
    if (isAntidupProcessing() || isConverterProcessing() || isEditorRendering()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/* Recorrido del slider en acento: el carril es un degradado que corta en --v.
   Sin esto el recorrido no se pinta en WebKit (no hay ::-webkit-slider-progress). */
function paintRange(el) {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const span = max - min;
  const pct = span > 0 ? ((Number(el.value) - min) / span) * 100 : 0;
  el.style.setProperty('--v', `${pct}%`);
}

function initRangeFill() {
  const ranges = document.querySelectorAll('input[type="range"]');
  ranges.forEach(el => {
    paintRange(el);
    el.addEventListener('input', () => paintRange(el));
    el.addEventListener('change', () => paintRange(el));
  });
}

/* Entrada al hacer scroll: fadeUp al 15% visible, una sola vez. */
function initReveal() {
  const targets = document.querySelectorAll('.fk-reveal');
  if (!targets.length) return;
  if (!('IntersectionObserver' in window) ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) {
    targets.forEach(el => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      io.unobserve(entry.target);
    });
  }, { threshold: 0.15 });
  targets.forEach(el => io.observe(el));
}

/* La cortina existe para que no se vea la página a medio vestir mientras
   base.css y components.css (precargados) terminan de aplicarse. Esperar a
   'load' la ataba además a las imágenes y a los anuncios, retrasando el primer
   pintado muchísimo más de lo necesario: basta con esperar al CSS propio. */
function removeLoadingCurtain() {
  const drop = () => document.documentElement.classList.remove('kf-loading');
  const own = Array.from(document.querySelectorAll('link[rel="stylesheet"], link[rel="preload"][as="style"]'))
    .filter(l => new URL(l.href, location.href).origin === location.origin);
  // Se sondea en cada fotograma en vez de escuchar 'load': cuando una hoja
  // falla, su evento de error ya ha pasado antes de que corra este módulo
  // (es diferido) y esperarlo dejaría la pantalla en negro hasta el tope.
  let limite = performance.now() + 1200;
  // Si el error llega después (red lenta), no hay que esperar al tope.
  own.forEach(l => l.addEventListener('error', () => { limite = 0; }, { once: true }));
  (function esperar() {
    if (own.every(l => l.sheet) || performance.now() > limite) { drop(); return; }
    requestAnimationFrame(esperar);
  })();
}

function init() {
  wireTabs();
  wireLangSwitcher();
  setTab(getInitialTab());
  initAntidup();
  initEditor();
  initConverter();
  initAds();
  initRangeFill();
  initReveal();
  wireBeforeUnload();
  removeLoadingCurtain();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
