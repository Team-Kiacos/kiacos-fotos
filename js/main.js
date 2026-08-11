/* ============================================================
   main.js — Bootstrap, tab router, language switcher,
   options head toggle, beforeunload guard.
   Always uses absolute imports (/js/...).
   Tema «Darkroom»: oscuro único, sin selector de tema.
   ============================================================ */

import { initAds } from '/js/ads-loader.js';
import { initAntidup, isAntidupProcessing } from '/js/modules/antidup.js';
import { initConverter, isConverterProcessing } from '/js/modules/converter.js';
import { initEditor } from '/js/modules/editor.js';

const VALID_TABS = new Set(['antidup', 'editor', 'converter']);
const DEFAULT_TAB = 'antidup';

function getInitialTab() {
  const h = (window.location.hash || '').replace('#', '');
  return VALID_TABS.has(h) ? h : DEFAULT_TAB;
}

function setTab(name) {
  if (!VALID_TABS.has(name)) name = DEFAULT_TAB;
  document.querySelectorAll('.tab-panel').forEach(p => {
    p.classList.toggle('is-active', p.dataset.tab === name);
  });
  document.querySelectorAll('.tabs-nav__btn').forEach(b => {
    b.classList.toggle('is-active', b.dataset.tabTarget === name);
    b.setAttribute('aria-selected', String(b.dataset.tabTarget === name));
  });
  if (window.location.hash !== `#${name}`) {
    history.replaceState(null, '', `#${name}`);
  }
}

function wireTabs() {
  document.querySelectorAll('.tabs-nav__btn').forEach(b => {
    b.addEventListener('click', () => setTab(b.dataset.tabTarget));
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
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.classList.toggle('is-open');
  });
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target)) menu.classList.remove('is-open');
  });
  menu.querySelectorAll('[data-lang]').forEach(btn => {
    btn.addEventListener('click', () => {
      const lang = btn.dataset.lang;
      const hash = window.location.hash || `#${DEFAULT_TAB}`;
      window.location.href = `/${lang}/${hash}`;
    });
  });
}

function wireBeforeUnload() {
  window.addEventListener('beforeunload', (e) => {
    if (isAntidupProcessing() || isConverterProcessing()) {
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

function removeLoadingCurtain() {
  if (document.readyState === 'complete') {
    document.documentElement.classList.remove('kf-loading');
  } else {
    window.addEventListener('load', () => {
      document.documentElement.classList.remove('kf-loading');
    }, { once: true });
  }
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
