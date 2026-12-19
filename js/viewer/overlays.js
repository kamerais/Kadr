// Nakładki podglądu: strefy bezpieczne (TV oraz interfejs TikTok / Reels / Shorts) i podgląd „przed / po”.
// Montowane nad #preview-canvas; elementy z klasą .viewer-fit są wymiarowane razem z podglądem (app.js → fit()).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { h, rafBatch, clamp } from '../ui/util.js';
import { iconButton, contextMenu } from '../ui/widgets.js';
import { PRESETS } from '../export/presets.js';
import { setPreviewCompare } from '../engine/render.js';

const KEY = 'kadr.viewer.v1';
const st = Object.assign({ safe: 'off', compare: false, split: 0.5, only: false }, safeParse(localStorage.getItem(KEY)));
function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
const save = () => localStorage.setItem(KEY, JSON.stringify(st));

/** Tryby stref: 'off', 'tv' (93% akcji / 90% tytułów) albo id presetu pionowego z polem `safe`. */
export const SAFE_MODES = () => [
  { id: 'off', label: 'Wyłączone' },
  { id: 'tv', label: 'Telewizyjne (akcja 93%, tytuły 90%)' },
  ...PRESETS.filter(p => p.safe).map(p => ({ id: p.id, label: `${p.label} – interfejs aplikacji`, preset: p })),
];

let stage, safeEl, cmpCanvas, cmpDivider, safeBtn, cmpBtn;

/** Tworzy nakładki w #viewer-stage. legacySafe – stan przełącznika z wersji 0.3 (layout.safe). */
export function initViewerOverlays(stageEl, { legacySafe = false } = {}) {
  stage = stageEl;
  if (legacySafe && !localStorage.getItem(KEY)) st.safe = 'tv';
  safeEl = h('div.vo-safe.viewer-fit');
  cmpCanvas = h('canvas.vo-compare.viewer-fit', { hidden: true });
  const handle = h('div.vo-handle', { title: 'Przeciągnij, aby przesunąć podział przed / po' }, h('span.vo-grip'));
  cmpDivider = h('div.vo-divider.viewer-fit', { hidden: true },
    h('div.vo-line', handle), h('span.vo-tag.before', 'Przed'), h('span.vo-tag.after', 'Po'));
  handle.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation(); handle.setPointerCapture(e.pointerId);
    const mv = ev => { const r = cmpDivider.getBoundingClientRect(); st.split = clamp((ev.clientX - r.left) / r.width, 0.02, 0.98); applySplit(); };
    const up = () => { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); save(); };
    handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up);
  });
  const canvas = stage.querySelector('#preview-canvas');
  canvas.after(cmpCanvas);
  stage.append(safeEl, cmpDivider);
  drawSafe(); applyCompare();
  const redraw = rafBatch(drawSafe);
  bus.on('project:changed', ({ reason }) => { if (reason !== 'live') redraw(); });
  bus.on('selection:changed', () => { if (st.compare && st.only) applyCompare(); });
}

// ───────── strefy bezpieczne ─────────
export function safeButton() {
  safeBtn = iconButton('safe', () => {
    const r = safeBtn.getBoundingClientRect();
    contextMenu(r.left, r.top - 8 - 34 * SAFE_MODES().length, SAFE_MODES().map(m => ({
      label: m.label, icon: st.safe === m.id ? 'check' : null, onClick: () => setSafeMode(m.id),
    })));
  }, { title: 'Strefy bezpieczne kadru (TV, TikTok, Reels, Shorts)' });
  safeBtn.setActive(st.safe !== 'off');
  return safeBtn;
}
export function setSafeMode(id) { st.safe = id; save(); drawSafe(); safeBtn?.setActive(id !== 'off'); }

function drawSafe() {
  if (!safeEl) return;
  const mode = SAFE_MODES().find(m => m.id === st.safe) || SAFE_MODES()[0];
  safeEl.hidden = mode.id === 'off';
  safeEl.className = 'vo-safe viewer-fit ' + (mode.preset ? 'platform' : mode.id);
  if (mode.id === 'off') { safeEl.replaceChildren(); return; }
  if (mode.id === 'tv') {
    safeEl.replaceChildren(h('div.safe-action'), h('div.safe-title'), h('div.safe-cross'),
      h('span.safe-label.a', 'Bezpieczny obszar akcji 93%'), h('span.safe-label.t', 'Tytuły 90%'));
    return;
  }
  // Strefy interfejsu platformy. Projekt poziomy → ramka kadru 9:16 (środek), jak po wyśrodkowanym przekadrowaniu.
  const p = store.project, s = mode.preset.safe;
  const tgt = mode.preset.width / mode.preset.height;
  const ar = p.width / p.height;
  const wFrac = ar > tgt ? tgt / ar : 1, hFrac = ar > tgt ? 1 : ar / tgt;
  const pc = v => (v * 100).toFixed(3) + '%';
  const zone = (cls, css, label) => h('div.vo-zone.' + cls, { style: css }, label && h('span.vo-zone-label', label));
  const ui = h('div.vo-ui-col', { style: { top: pc(1 - s.bottom - 0.32), right: pc(s.right * 0.18), width: pc(s.right * 0.64) } },
    ...['', '', '', ''].map(() => h('i')));
  const frame = h('div.vo-crop', { style: { left: pc((1 - wFrac) / 2), width: pc(wFrac), top: pc((1 - hFrac) / 2), height: pc(hFrac) } },
    zone('top', { left: 0, right: 0, top: 0, height: pc(s.top) }, 'Pasek górny'),
    zone('bottom', { left: 0, right: 0, bottom: 0, height: pc(s.bottom) }, 'Opis, podpis, dźwięk'),
    zone('right', { right: 0, top: pc(s.top), bottom: pc(s.bottom), width: pc(s.right) }, 'Przyciski'),
    zone('left', { left: 0, top: pc(s.top), bottom: pc(s.bottom), width: pc(s.left) }),
    ui,
    h('div.vo-safe-box', { style: { left: pc(s.left), right: pc(s.right), top: pc(s.top), bottom: pc(s.bottom) } },
      h('span.vo-safe-box-label', `${mode.preset.platform}: bezpieczny obszar`)));
  const parts = [frame];
  if (wFrac < 1) parts.unshift(h('div.vo-dim', { style: { left: 0, width: pc((1 - wFrac) / 2) } }), h('div.vo-dim', { style: { right: 0, width: pc((1 - wFrac) / 2) } }));
  if (hFrac < 1) parts.unshift(h('div.vo-dim.h', { style: { top: 0, height: pc((1 - hFrac) / 2) } }), h('div.vo-dim.h', { style: { bottom: 0, height: pc((1 - hFrac) / 2) } }));
  safeEl.replaceChildren(...parts);
}

// ───────── przed / po ─────────
export function compareButton() {
  cmpBtn = iconButton('compare', () => toggleCompare(), { title: 'Przed / po – porównaj obraz bez korekcji i efektów (prawy klik: opcje)' });
  cmpBtn.addEventListener('contextmenu', e => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      { label: st.compare ? 'Wyłącz porównanie' : 'Włącz porównanie', icon: 'compare', onClick: () => toggleCompare() },
      '-',
      { label: 'Wszystkie klipy', icon: st.only ? null : 'check', onClick: () => { st.only = false; save(); applyCompare(); } },
      { label: 'Tylko zaznaczone klipy', icon: st.only ? 'check' : null, onClick: () => { st.only = true; save(); applyCompare(); } },
      '-',
      { label: 'Podział na środku', icon: 'reset', onClick: () => { st.split = 0.5; save(); applySplit(); } },
    ]);
  });
  cmpBtn.setActive(st.compare);
  return cmpBtn;
}
export function toggleCompare(on = !st.compare) { st.compare = on; save(); applyCompare(); }

function applyCompare() {
  if (!cmpCanvas) return;
  cmpCanvas.hidden = cmpDivider.hidden = !st.compare;
  cmpBtn?.setActive(st.compare);
  try { setPreviewCompare(st.compare ? cmpCanvas : null, { only: st.only ? store.selection : null }); }
  catch (e) { console.warn('[viewer] porównanie niedostępne', e); cmpCanvas.hidden = cmpDivider.hidden = true; }
  applySplit();
  bus.emit('render:request');
}
function applySplit() {
  if (!cmpCanvas) return;
  const pc = (st.split * 100).toFixed(2) + '%';
  cmpCanvas.style.clipPath = `inset(0 ${((1 - st.split) * 100).toFixed(2)}% 0 0)`;
  cmpDivider.style.setProperty('--split', pc);
}
