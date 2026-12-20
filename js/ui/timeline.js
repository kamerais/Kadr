// Oś czasu Kadr: nagłówki ścieżek w DOM, linijka + ścieżki + klipy rysowane na jednym <canvas>.
// Przerysowanie zbierane przez requestAnimationFrame (rafBatch), więc zdarzenia z odtwarzania są tanie.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { clipEnd, projectDuration, sourceTimeAt, speedAt, hasSpeedRamp, valueAt } from '../core/model.js';
import { importFiles } from '../core/media.js';
import { h, clamp, rafBatch, timecode, tcBase } from './util.js';
import { icon } from './icons.js';
import { iconButton, contextMenu, promptDialog, confirmDialog, toast } from './widgets.js';
import { transport } from './transportctl.js';
import { getStrip, stripFrameAt, onThumbs } from './thumbs.js';
import { peaksFor, onPeaks, PEAKS_PER_SEC } from './waveforms.js';
import * as E from './edit.js';
import { MARKER_COLORS, markerHex, isChapter } from '../export/chapters.js';

export const dragState = { payload: null }; // ustawiane przez bibliotekę mediów przy dragstart: {kind:'media', mediaId}
/** Dodatkowe pozycje menu kontekstowego od innych modułów: clip(clip, track, t) / empty(t, track) → item[] (zob. js/ui/tools.js). */
export const menuExtras = { clip: [], empty: [] };
const extraItems = (list, ...args) => list.flatMap(fn => { try { return fn(...args) || []; } catch (e) { console.warn(e); return []; } });

const RULER_H = 30, HEAD_W = 176, PAD_BOTTOM = 48;
const TRACK_H = { video: 64, audio: 52 };
const MIN_PPS = 1.5, MAX_PPS = 900;
const SNAP_PX = 8, EDGE_PX = 7;
const MIME = { media: 'application/x-kadr-media', template: 'application/x-kadr-template', effect: 'application/x-kadr-effect', transition: 'application/x-kadr-transition' };

const view = { pps: 48, scrollX: 0, scrollY: 0, tool: 'select', snap: true, w: 0, h: 0 };
let canvas, ctx, wrap, headersInner, headersEl, hscroll, hscrollInner, zoomInput, toolBtns = {}, snapBtn;
let hover = null;        // {clipId, edge, markerId}
let drag = null;         // aktywny gest
let dropGhost = null;    // podgląd upuszczania
let snapLine = null;     // czas linii przyciągania
let selectedMarker = null;
let colors = {};
let stripes = null;
const schedule = rafBatch(draw);

// Nakładki rysowane na linijce (np. pasek cache renderu): fn(ctx, {t2x, x2t, w, h, rulerH}).
const overlays = new Set();
export function addTimelineOverlay(fn) { overlays.add(fn); schedule(); return () => { overlays.delete(fn); schedule(); }; }

// ---------------- API ----------------
export const timeline = {
  zoomIn: () => zoomAt(view.pps * 1.4, view.w / 2),
  zoomOut: () => zoomAt(view.pps / 1.4, view.w / 2),
  zoomToFit,
  setTool,
  getTool: () => view.tool,
  toggleSnap: () => { view.snap = !view.snap; snapBtn?.setActive(view.snap); schedule(); toast(view.snap ? 'Przyciąganie włączone' : 'Przyciąganie wyłączone'); },
  split: () => { if (!E.splitAtPlayhead()) toast('Brak klipu pod głowicą', { kind: 'warn' }); },
  deleteSelection(ripple = false) {
    if (selectedMarker && !store.selection.length) { E.removeMarker(selectedMarker); selectedMarker = null; return; }
    E.deleteClips(store.selection, ripple);
  },
  addMarker: () => { selectedMarker = E.addMarker(store.playhead); },
  redraw: schedule,
  get view() { return { ...view }; },
};

export function initTimeline(root) {
  root.replaceChildren();
  root.classList.add('tl');
  // --- pasek narzędzi ---
  toolBtns.select = iconButton('pointer', () => setTool('select'), { title: 'Zaznaczanie (V)' });
  toolBtns.razor = iconButton('razor', () => setTool('razor'), { title: 'Żyletka – cięcie (C)' });
  snapBtn = iconButton('magnet', () => timeline.toggleSnap(), { title: 'Przyciąganie (N)', active: view.snap });
  zoomInput = h('input.k-range.tl-zoom', { type: 'range', min: 0, max: 1000, step: 1, title: 'Powiększenie (Ctrl + kółko)' });
  zoomInput.addEventListener('input', () => zoomAt(MIN_PPS * Math.pow(MAX_PPS / MIN_PPS, zoomInput.value / 1000), view.w / 2, true));
  const tcOut = h('div.tl-tc');
  const toolbar = h('div.tl-toolbar',
    h('div.tl-group', toolBtns.select, toolBtns.razor), h('div.tl-sep'),
    h('div.tl-group', snapBtn), h('div.tl-sep'),
    h('div.tl-group',
      iconButton('split', () => timeline.split(), { title: 'Podziel w głowicy (S)' }),
      iconButton('trash', () => timeline.deleteSelection(false), { title: 'Usuń (Delete)' }),
      iconButton('ripple', () => timeline.deleteSelection(true), { title: 'Usuń i zamknij lukę (Shift+Delete)' }),
      iconButton('duplicate', () => E.duplicateClips(), { title: 'Duplikuj (Ctrl+D)' })),
    h('div.tl-sep'),
    h('div.tl-group', iconButton('marker', () => timeline.addMarker(), { title: 'Dodaj znacznik (M)' })),
    h('div.tl-spacer'),
    tcOut,
    h('div.tl-sep'),
    h('div.tl-group.tl-zoomgroup',
      iconButton('zoomOut', () => timeline.zoomOut(), { title: 'Oddal (-)', size: 16 }), zoomInput,
      iconButton('zoomIn', () => timeline.zoomIn(), { title: 'Przybliż (+)', size: 16 }),
      iconButton('fit', () => zoomToFit(), { title: 'Dopasuj całość (Shift+Z)', size: 16 })));
  // --- główna siatka ---
  canvas = h('canvas.tl-canvas', { tabindex: 0, 'aria-label': 'Oś czasu' });
  ctx = canvas.getContext('2d');
  readColors();
  bus.on('ui:theme', () => { readColors(); schedule(); }); // zmiana motywu – kolory z tokenów CSS
  wrap = h('div.tl-canvas-wrap', canvas);
  headersInner = h('div.tl-headers-inner');
  headersEl = h('div.tl-headers', headersInner);
  hscrollInner = h('div.tl-hscroll-inner');
  hscroll = h('div.tl-hscroll', hscrollInner);
  const corner = h('div.tl-corner',
    h('button.tl-addtrack', { type: 'button', title: 'Dodaj ścieżkę wideo', on: { click: () => E.addTrack('video') } }, icon('plus', 13), 'Wideo'),
    h('button.tl-addtrack.audio', { type: 'button', title: 'Dodaj ścieżkę audio', on: { click: () => E.addTrack('audio') } }, icon('plus', 13), 'Audio'));
  root.append(toolbar, h('div.tl-main', corner, wrap, headersEl, h('div.tl-hs-pad'), hscroll));

  hscroll.addEventListener('scroll', () => { if (Math.abs(view.scrollX - hscroll.scrollLeft) > 0.5) { view.scrollX = hscroll.scrollLeft; schedule(); } });
  new ResizeObserver(() => resize()).observe(wrap);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', () => { if (!drag) { hover = null; schedule(); } });
  canvas.addEventListener('dblclick', onDbl);
  canvas.addEventListener('contextmenu', onContext);
  wrap.addEventListener('wheel', onWheel, { passive: false });
  headersEl.addEventListener('wheel', e => { e.preventDefault(); scrollYBy(e.deltaY); }, { passive: false });
  wrap.addEventListener('dragover', onDragOver);
  wrap.addEventListener('dragleave', e => { if (!wrap.contains(e.relatedTarget)) { dropGhost = null; schedule(); } });
  wrap.addEventListener('drop', onDrop);

  bus.on('project:changed', ({ reason }) => {
    if (reason !== 'live') renderHeaders();
    if (reason === 'load' || reason === 'undo' || reason === 'redo') { if (selectedMarker && !(store.project.markers || []).some(m => m.id === selectedMarker)) selectedMarker = null; }
    schedule();
  });
  bus.on('selection:changed', schedule);
  bus.on('playhead:changed', () => { followPlayhead(); tcOut.textContent = timecode(store.playhead, store.project.fps); schedule(); });
  onThumbs(schedule); onPeaks(schedule);
  tcOut.textContent = timecode(0, store.project.fps);
  setTool('select');
  renderHeaders();
  resize();
  syncZoomInput();
  return timeline;
}

function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = n => cs.getPropertyValue(n).trim() || '#888';
  colors = {
    bg0: v('--bg-0'), bg1: v('--bg-1'), bg2: v('--bg-2'), bg3: v('--bg-3'), line: v('--line'),
    t0: v('--text-0'), t1: v('--text-1'), t2: v('--text-2'),
    accent: v('--accent'), accent2: v('--accent-2'), accent3: v('--accent-3'), warn: v('--warn'), danger: v('--danger'),
    video: v('--clip-video'), audio: v('--clip-audio'), template: v('--clip-template'),
    font: v('--font'), mono: v('--mono'),
  };
  const sc = document.createElement('canvas'); sc.width = sc.height = 12;
  const g = sc.getContext('2d'); g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(-3, 15); g.lineTo(15, -3); g.moveTo(-3, 3); g.lineTo(3, -3); g.moveTo(9, 15); g.lineTo(15, 9); g.stroke();
  stripes = ctx.createPattern(sc, 'repeat');
}

// ---------------- geometria ----------------
const x2t = x => (x + view.scrollX) / view.pps;
const t2x = t => t * view.pps - view.scrollX;
function rows() {
  let y = RULER_H - view.scrollY;
  return store.project.tracks.map((track, i) => { const hh = TRACK_H[track.kind] || 56; const r = { track, i, y, h: hh }; y += hh; return r; });
}
const tracksHeight = () => store.project.tracks.reduce((s, t) => s + (TRACK_H[t.kind] || 56), 0);
function rowAtY(y, rs = rows()) { return rs.find(r => y >= r.y && y < r.y + r.h) || null; }
function contentWidth() { return Math.max(projectDuration(store.project) + 30, x2t(view.w) - view.scrollX / view.pps + 5, 60) * view.pps; }

function resize() {
  const r = wrap.getBoundingClientRect();
  view.w = Math.max(10, r.width); view.h = Math.max(10, r.height);
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(view.w * dpr); canvas.height = Math.round(view.h * dpr);
  canvas.style.width = view.w + 'px'; canvas.style.height = view.h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  clampScroll(); schedule();
}
function clampScroll() {
  view.scrollY = clamp(view.scrollY, 0, Math.max(0, tracksHeight() + PAD_BOTTOM - (view.h - RULER_H)));
  view.scrollX = Math.max(0, view.scrollX);
}
function scrollYBy(d) { view.scrollY += d; clampScroll(); schedule(); }
function setScrollX(x) { view.scrollX = Math.max(0, x); schedule(); }
function syncScrollbar() {
  hscrollInner.style.width = Math.ceil(Math.max(contentWidth(), view.scrollX + view.w)) + 'px';
  if (Math.abs(hscroll.scrollLeft - view.scrollX) > 0.5) hscroll.scrollLeft = view.scrollX;
}
function zoomAt(pps, anchorX, fromSlider) {
  pps = clamp(pps, MIN_PPS, MAX_PPS);
  const t = x2t(anchorX);
  view.pps = pps;
  view.scrollX = Math.max(0, t * pps - anchorX);
  if (!fromSlider) syncZoomInput();
  schedule();
}
function syncZoomInput() { if (zoomInput) zoomInput.value = Math.log(view.pps / MIN_PPS) / Math.log(MAX_PPS / MIN_PPS) * 1000; }
function zoomToFit() {
  const d = Math.max(projectDuration(store.project), 5);
  view.pps = clamp((view.w - 60) / d, MIN_PPS, MAX_PPS); view.scrollX = 0;
  syncZoomInput(); schedule();
}
function followPlayhead() {
  if (drag) return;
  const x = t2x(store.playhead);
  if (store.playing && (x > view.w - 30 || x < 0)) setScrollX(store.playhead * view.pps - 40);
  else if (!store.playing && (x > view.w || x < 0)) setScrollX(store.playhead * view.pps - view.w * 0.3);
}
function setTool(t) {
  view.tool = t;
  for (const [k, b] of Object.entries(toolBtns)) b.setActive(k === t);
  canvas?.classList.toggle('razor', t === 'razor');
  schedule();
}

// ---------------- nagłówki ścieżek ----------------
function renderHeaders() {
  clampScroll();
  const frag = document.createDocumentFragment();
  for (const tr of store.project.tracks) {
    const isV = tr.kind === 'video';
    const tog = (key, on, off, title) => {
      const b = iconButton(tr[key] ? on : off, () => store.update(p => { const t = p.tracks.find(t => t.id === tr.id); t[key] = !t[key]; }, 'track-' + key), { title, size: 15 });
      b.setActive(tr[key]); b.classList.add('tl-th-btn', 'k-' + key); return b;
    };
    const name = h('div.tl-th-name', { title: 'Dwuklik – zmień nazwę' }, tr.name);
    name.addEventListener('dblclick', () => renameTrack(tr));
    const el = h(`div.tl-th.${tr.kind}`, { style: { height: TRACK_H[tr.kind] + 'px' }, dataset: { id: tr.id } },
      h('div.tl-th-stripe'),
      h('div.tl-th-main',
        h('div.tl-th-top', h('span.tl-th-kind', icon(isV ? 'film' : 'wave', 13)), name),
        h('div.tl-th-btns',
          isV ? tog('hidden', 'eyeOff', 'eye', 'Ukryj ścieżkę') : null,
          tog('muted', 'speakerOff', 'speaker', 'Wycisz ścieżkę'),
          tog('locked', 'lock', 'unlock', 'Zablokuj ścieżkę'))));
    if (tr.muted || tr.hidden) el.classList.add('dim');
    if (tr.locked) el.classList.add('locked');
    el.addEventListener('contextmenu', e => { e.preventDefault(); trackMenu(e.clientX, e.clientY, tr); });
    frag.append(el);
  }
  headersInner.replaceChildren(frag);
  headersInner.style.transform = `translateY(${-view.scrollY}px)`;
}
async function renameTrack(tr) {
  const n = await promptDialog('Nazwa ścieżki', 'Nazwa', tr.name);
  if (n) store.update(p => { p.tracks.find(t => t.id === tr.id).name = n.trim() || tr.name; }, 'track-rename');
}
function trackMenu(x, y, tr) {
  contextMenu(x, y, [
    { label: 'Zmień nazwę', icon: 'edit', onClick: () => renameTrack(tr) },
    { label: 'Dodaj ścieżkę wideo', icon: 'film', onClick: () => E.addTrack('video') },
    { label: 'Dodaj ścieżkę audio', icon: 'wave', onClick: () => E.addTrack('audio') },
    '-',
    { label: 'Usuń ścieżkę', icon: 'trash', danger: true, onClick: async () => {
      if (tr.clips.length && !(await confirmDialog('Usunąć ścieżkę?', `Ścieżka „${tr.name}” zawiera ${tr.clips.length} klip(ów). Można to cofnąć (Ctrl+Z).`, 'Usuń', { danger: true }))) return;
      E.removeTrack(tr.id);
    } },
  ]);
}

// ---------------- rysowanie ----------------
function draw() {
  if (!ctx) return;
  clampScroll(); syncScrollbar();
  headersInner.style.transform = `translateY(${-view.scrollY}px)`;
  const W = view.w, H = view.h, p = store.project, fps = p.fps || 30;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = colors.bg0; ctx.fillRect(0, 0, W, H);
  const rs = rows();
  const ticks = tickSpec();
  // pasy ścieżek
  for (const r of rs) {
    if (r.y > H || r.y + r.h < RULER_H) continue;
    ctx.fillStyle = r.i % 2 ? 'rgba(255,255,255,.012)' : 'rgba(255,255,255,.028)';
    ctx.fillRect(0, r.y, W, r.h);
    ctx.fillStyle = colors.line; ctx.fillRect(0, r.y + r.h - 1, W, 1);
    if (r.track.locked) { ctx.fillStyle = stripes; ctx.fillRect(0, r.y, W, r.h - 1); }
  }
  // siatka czasu
  ctx.fillStyle = 'rgba(255,255,255,.035)';
  for (let t = Math.floor(x2t(0) / ticks.major) * ticks.major; t <= x2t(W); t += ticks.major) ctx.fillRect(Math.round(t2x(t)), RULER_H, 1, H);
  // koniec projektu
  const endX = t2x(projectDuration(p));
  if (endX > 0 && endX < W) { ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(endX, RULER_H, W - endX, H); }

  // klipy
  const sel = new Set(store.selection);
  for (const r of rs) {
    if (r.y > H || r.y + r.h < RULER_H) continue;
    for (const c of r.track.clips) {
      const x0 = t2x(c.start), x1 = t2x(clipEnd(c));
      if (x1 < -2 || x0 > W + 2) continue;
      drawClip(c, r, x0, x1, sel.has(c.id));
    }
  }
  // cel upuszczania
  if (dropGhost) drawGhost(rs);
  // zaznaczanie prostokątem
  if (drag?.type === 'marquee' && drag.moved) {
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
    ctx.fillStyle = 'rgba(255,122,69,.08)'; ctx.strokeStyle = colors.accent; ctx.lineWidth = 1;
    ctx.fillRect(x, y, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
    ctx.strokeRect(x + .5, y + .5, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
  }
  // znaczniki – linie
  for (const m of p.markers || []) {
    const x = Math.round(t2x(m.t)) + .5; if (x < -1 || x > W + 1) continue;
    const beat = m.kind === 'beat';
    ctx.strokeStyle = beat ? (m.bar === 0 ? 'rgba(62,199,184,.3)' : 'rgba(62,199,184,.13)') : markerHex(m);
    ctx.globalAlpha = beat ? 1 : m.id === selectedMarker ? .75 : .3;
    ctx.setLineDash(beat ? [2, 5] : [3, 4]); ctx.beginPath(); ctx.moveTo(x, RULER_H); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  // linia przyciągania
  if (snapLine != null) {
    const x = Math.round(t2x(snapLine)) + .5;
    ctx.strokeStyle = colors.warn; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  drawRazorOverlay();
  drawRuler(ticks, fps);
  for (const fn of overlays) { try { fn(ctx, { t2x, x2t, w: W, h: H, rulerH: RULER_H }); } catch (e) { console.warn('[oś czasu] nakładka', e); } }
  // głowica
  const px = Math.round(t2x(store.playhead)) + .5;
  if (px > -10 && px < W + 10) {
    ctx.fillStyle = colors.accent;
    ctx.fillRect(px - .5, RULER_H - 2, 1.5, H);
    ctx.beginPath();
    ctx.moveTo(px - 6.5, 3); ctx.lineTo(px + 6.5, 3); ctx.lineTo(px + 6.5, RULER_H - 12); ctx.lineTo(px, RULER_H - 4); ctx.lineTo(px - 6.5, RULER_H - 12); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(px - .5, 7, 1.5, RULER_H - 18);
  }
}

function tickSpec() {
  const fps = store.project.fps || 30, base = tcBase(fps);
  const steps = [1 / base, 2 / base, 5 / base, 10 / base, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const major = steps.find(s => s * view.pps >= 88) || 3600;
  const minorDiv = major <= 1 / base * 2 ? major * base : major === 0.5 ? 5 : [5, 10, 30, 300, 600, 900, 1800, 3600].includes(major) ? 5 : major === 15 || major === 2 ? 3 : major === 60 || major === 120 ? 4 : 5;
  return { major, minor: major / Math.max(1, Math.round(minorDiv)) };
}
function rulerLabel(t, major, fps) {
  const base = tcBase(fps), total = Math.round(t * fps), ff = total % base, s = Math.floor(total / base);
  const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  const p2 = n => String(n).padStart(2, '0');
  let out = (hh ? hh + ':' + p2(mm) : String(mm)) + ':' + p2(ss);
  if (major < 1) out += ':' + p2(ff);
  return out;
}
function drawRuler({ major, minor }, fps) {
  const W = view.w;
  const g = ctx.createLinearGradient(0, 0, 0, RULER_H);
  g.addColorStop(0, colors.bg2); g.addColorStop(1, colors.bg1);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, RULER_H);
  ctx.fillStyle = colors.line; ctx.fillRect(0, RULER_H - 1, W, 1);
  // ticki
  const t0 = Math.floor(x2t(0) / minor) * minor, t1 = x2t(W);
  ctx.fillStyle = 'rgba(167,173,186,.35)';
  for (let i = 0, t = t0; t <= t1; t = t0 + (++i) * minor) {
    const x = Math.round(t2x(t));
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-4;
    if (!isMajor) ctx.fillRect(x, RULER_H - 6, 1, 5);
  }
  ctx.font = `500 10.5px ${colors.mono}`; ctx.textBaseline = 'middle';
  for (let t = Math.floor(x2t(0) / major) * major; t <= t1; t += major) {
    const x = Math.round(t2x(t));
    ctx.fillStyle = 'rgba(167,173,186,.55)'; ctx.fillRect(x, RULER_H - 12, 1, 11);
    ctx.fillStyle = colors.t1; ctx.fillText(rulerLabel(Math.max(0, t), major, fps), x + 4, 11);
  }
  // znaczniki na linijce
  ctx.font = `600 10.5px ${colors.font}`;
  for (const m of store.project.markers || []) {
    const x = Math.round(t2x(m.t)); if (x < -120 || x > W + 4) continue;
    const on = m.id === selectedMarker, mc = markerHex(m);
    if (m.kind === 'beat' && !on) { // znacznik rytmu: mała kreska bez etykiety (może ich być kilkaset)
      ctx.fillStyle = colors.accent2 || '#3ec7b8'; ctx.globalAlpha = m.bar === 0 ? .95 : .55;
      ctx.fillRect(x - 1, m.bar === 0 ? 16 : 21, 2, m.bar === 0 ? 12 : 7); ctx.globalAlpha = 1;
      continue;
    }
    ctx.fillStyle = mc; ctx.globalAlpha = on ? 1 : .85;
    ctx.beginPath(); ctx.moveTo(x - 5, 15); ctx.lineTo(x + 5, 15); ctx.lineTo(x + 5, 23); ctx.lineTo(x, 28); ctx.lineTo(x - 5, 23); ctx.closePath(); ctx.fill();
    if (!isChapter(m)) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(x - 3, 18, 6, 2); } // nie-rozdział: kreska w środku
    ctx.globalAlpha = 1;
    if (view.pps > 4 || on) {
      const label = fitText(m.label || '', 110);
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = mc; ctx.globalAlpha = on ? .95 : .16;
      roundRect(x + 7, 16, tw + 10, 13, 3); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = on ? '#1a1406' : mc; ctx.fillText(label, x + 12, 23);
    }
  }
}

function roundRect(x, y, w, hh, r) { ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w), Math.max(0, hh), r); }
function fitText(s, max) {
  if (max < 12) return '';
  if (ctx.measureText(s).width <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(s.slice(0, m) + '…').width <= max) lo = m; else hi = m - 1; }
  return lo ? s.slice(0, lo) + '…' : '';
}
function shade(hex, amt) { // amt -1..1
  const n = parseInt(hex.replace('#', ''), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = amt < 0 ? 0 : 255, a = Math.abs(amt);
  r = Math.round(r + (f - r) * a); g = Math.round(g + (f - g) * a); b = Math.round(b + (f - b) * a);
  return `rgb(${r},${g},${b})`;
}
function clipColor(c, track) {
  if (c.type === 'template') return colors.template;
  if (c.type === 'adjust') return '#8a6a2a';
  if (c.type === 'compound') return '#4b5a78';
  return track.kind === 'audio' ? colors.audio : colors.video;
}
function clipLabel(c) {
  if (c.name) return c.name;
  if (c.type === 'template') return c.templateId || 'Szablon';
  return store.project.media.find(m => m.id === c.mediaId)?.name || 'Klip';
}

function drawClip(c, r, x0, x1, selected) {
  const W = view.w;
  const y = r.y + 2, hh = r.h - 5;
  const cx0 = Math.max(x0, -4), cx1 = Math.min(x1, W + 4);
  const w = x1 - x0;
  const base = clipColor(c, r.track);
  const dim = r.track.hidden || r.track.muted && r.track.kind === 'audio' || c.audio?.mute && r.track.kind === 'audio';
  const isHover = hover?.clipId === c.id;
  ctx.save();
  if (dim) ctx.globalAlpha = .42;
  // korpus
  const g = ctx.createLinearGradient(0, y, 0, y + hh);
  g.addColorStop(0, shade(base, isHover || selected ? .14 : .07)); g.addColorStop(1, shade(base, -.18));
  ctx.fillStyle = g;
  roundRect(x0 + .5, y, w - 1, hh, 5); ctx.fill();
  ctx.save(); roundRect(x0 + .5, y, w - 1, hh, 5); ctx.clip();
  const media = c.mediaId ? store.project.media.find(m => m.id === c.mediaId) : null;
  const bodyY = y + 17, bodyH = hh - 17;
  if (c.type === 'template' || c.type === 'adjust' || c.type === 'compound') {
    ctx.fillStyle = stripes; ctx.fillRect(cx0, y, cx1 - cx0, hh);
  } else if (media && media.kind !== 'audio' && r.track.kind === 'video' && w > 8 && bodyH > 12) {
    drawFilmstrip(c, media, x0, cx0, cx1, bodyY, bodyH);
  }
  if (r.track.kind === 'audio' || (media?.kind === 'audio')) drawWave(c, x0, cx0, cx1, bodyY + 1, bodyH - 3, shade(base, .5), 1);
  else if (media?.kind === 'video' && media.hasAudio !== false && !c.audio?.detached && bodyH > 30) {
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(cx0, y + hh - 11, cx1 - cx0, 11);
    drawWave(c, x0, cx0, cx1, y + hh - 11, 10, 'rgba(160,230,220,.55)', 1);
  }
  // pasek nazwy
  ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fillRect(cx0, y, cx1 - cx0, 17);
  // przejście
  if (c.transitionIn?.duration > 0) {
    const tw = Math.min(w, c.transitionIn.duration * view.pps);
    const tg = ctx.createLinearGradient(x0, 0, x0 + tw, 0);
    tg.addColorStop(0, 'rgba(255,255,255,.38)'); tg.addColorStop(1, 'rgba(255,255,255,.04)');
    ctx.fillStyle = tg; ctx.fillRect(x0, y, tw, hh);
    ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, y + hh); ctx.lineTo(x0 + tw, y); ctx.stroke();
    if (tw > 14) { // ikonka "kokardki"
      const ix = x0 + Math.min(tw / 2, tw - 8), iy = y + hh - 9;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(ix - 5, iy - 4); ctx.lineTo(ix + 5, iy + 4); ctx.lineTo(ix + 5, iy - 4); ctx.lineTo(ix - 5, iy + 4); ctx.closePath(); ctx.fill();
    }
  }
  // fade audio
  if (c.audio && (c.audio.fadeIn > 0 || c.audio.fadeOut > 0) && (r.track.kind === 'audio')) {
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = 1;
    if (c.audio.fadeIn > 0) { const fw = c.audio.fadeIn * view.pps; ctx.beginPath(); ctx.moveTo(x0, y + hh); ctx.lineTo(x0 + fw, y + 17); ctx.lineTo(x0, y + 17); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(x0, y + hh); ctx.lineTo(x0 + fw, y + 17); ctx.stroke(); }
    if (c.audio.fadeOut > 0) { const fw = c.audio.fadeOut * view.pps; ctx.beginPath(); ctx.moveTo(x1, y + hh); ctx.lineTo(x1 - fw, y + 17); ctx.lineTo(x1, y + 17); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(x1, y + hh); ctx.lineTo(x1 - fw, y + 17); ctx.stroke(); }
  }
  // tekst
  ctx.font = `600 11px ${colors.font}`; ctx.textBaseline = 'middle';
  const badges = [];
  if (c.effects?.length) badges.push('fx ' + c.effects.length);
  if (hasSpeedRamp(c)) badges.push('rampa');
  else if (c.speed && c.speed !== 1) badges.push(+c.speed.toFixed(2) + '×');
  if (c.stabilize?.enabled) badges.push('stab.');
  if (c.type === 'compound') badges.push('zagnieżdż.');
  if (c.bgRemove?.enabled) badges.push('bez tła');
  if (c.audio?.mute) badges.push('wycisz.');
  let tx = Math.max(x0, 0) + 7, avail = Math.min(x1, W) - tx - 6;
  ctx.font = `600 9.5px ${colors.font}`;
  let bx = Math.min(x1, W) - 6;
  for (const b of badges) {
    const bw = ctx.measureText(b).width + 8;
    if (avail - bw < 40) break;
    bx -= bw; avail -= bw + 4;
    ctx.fillStyle = 'rgba(0,0,0,.35)'; roundRect(bx, y + 3, bw, 11, 3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillText(b, bx + 4, y + 9);
    bx -= 4;
  }
  ctx.font = `600 11px ${colors.font}`;
  const label = fitText(clipLabel(c), avail);
  if (label) { ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.fillText(label, tx, y + 9); }
  // keyframe'y zaznaczonego klipu
  drawGainLine(c, x0, y, hh);
  if (selected) drawKeyframes(c, x0, y, hh);
  ctx.restore();
  // obrys
  ctx.lineWidth = selected ? 2 : 1;
  ctx.strokeStyle = selected ? colors.accent : shade(base, isHover ? .35 : .2);
  roundRect(x0 + (selected ? 1 : .5), y + (selected ? .5 : 0), w - (selected ? 2 : 1), hh - (selected ? 1 : 0), 5); ctx.stroke();
  // uchwyty przycinania
  if (isHover && hover.edge && !r.track.locked) {
    ctx.fillStyle = colors.warn;
    if (hover.edge === 'l') { roundRect(x0 + 1, y + 3, 4, hh - 6, 2); ctx.fill(); }
    else { roundRect(x1 - 5, y + 3, 4, hh - 6, 2); ctx.fill(); }
  }
  ctx.restore();
}

function drawFilmstrip(c, media, x0, cx0, cx1, y, hh) {
  const st = getStrip(media.id);
  const tileW = Math.max(24, Math.round(hh * 16 / 9));
  const k0 = Math.floor((cx0 - x0) / tileW), k1 = Math.ceil((cx1 - x0) / tileW);
  for (let k = Math.max(0, k0); k < k1; k++) {
    const tx = x0 + k * tileW;
    const srcT = sourceTimeAt(c, k * tileW / view.pps);
    const fr = stripFrameAt(st, srcT);
    if (fr) { ctx.globalAlpha *= .92; ctx.drawImage(fr, tx, y, tileW, hh); ctx.globalAlpha /= .92; }
    else { ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(tx, y, tileW - 1, hh); }
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(tx + tileW - 1, y, 1, hh);
  }
  const g = ctx.createLinearGradient(0, y, 0, y + hh);
  g.addColorStop(0, 'rgba(0,0,0,.25)'); g.addColorStop(.3, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(cx0, y, cx1 - cx0, hh);
}

function drawWave(c, x0, cx0, cx1, y, hh, color, alpha) {
  if (!c.mediaId || hh < 4) return;
  const peaks = peaksFor(c.mediaId);
  if (!peaks || !peaks.length) return;
  const gain = Math.pow(10, (c.audio?.gainDb || 0) / 20);
  const mid = y + hh / 2, amp = hh / 2;
  const from = Math.max(cx0, x0), to = Math.min(cx1, x0 + c.duration * view.pps);
  const ramp = hasSpeedRamp(c);
  let perPx = PEAKS_PER_SEC * (c.speed || 1) / view.pps;
  ctx.fillStyle = color; ctx.globalAlpha *= alpha;
  ctx.beginPath();
  for (let x = Math.floor(from); x < to; x += 1) {
    const lt = (x - x0) / view.pps;
    if (ramp) perPx = PEAKS_PER_SEC * speedAt(c, lt) / view.pps;
    const st = sourceTimeAt(c, lt) * PEAKS_PER_SEC;
    let m = 0;
    const a = Math.floor(st), b = Math.max(a + 1, Math.floor(st + perPx));
    for (let i = a; i < b && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
    const v = Math.min(1, m * gain) * amp;
    if (v > 0.3) ctx.rect(x, mid - v, 1, v * 2);
  }
  ctx.fill();
  ctx.globalAlpha /= alpha;
}

/** Linia głośności (klucze audio.gainDb) na klipie – jak „gumka” w innych edytorach. */
function drawGainLine(c, x0, y, hh) {
  const kf = c.keyframes?.['audio.gainDb'];
  if (!kf?.length || hh < 14) return;
  const yOf = db => y + 3 + (1 - (Math.max(-60, Math.min(12, db)) + 60) / 72) * (hh - 6);
  const w = c.duration * view.pps, step = Math.max(2, 3);
  ctx.strokeStyle = 'rgba(255,214,102,.95)'; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let px = 0; px <= w; px += step) { const v = valueAt(c, 'audio.gainDb', px / view.pps); px ? ctx.lineTo(x0 + px, yOf(v)) : ctx.moveTo(x0, yOf(v)); }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,214,102,1)';
  for (const f of kf) { ctx.beginPath(); ctx.arc(x0 + f.t * view.pps, yOf(f.v), 2.5, 0, Math.PI * 2); ctx.fill(); }
}
function drawKeyframes(c, x0, y, hh) {
  const times = new Set();
  for (const arr of Object.values(c.keyframes || {})) for (const f of arr) times.add(Math.round(f.t * 1000) / 1000);
  if (!times.size) return;
  const local = store.playhead - c.start;
  const ky = y + hh - 7;
  ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(x0, ky - 6, c.duration * view.pps, 12);
  for (const t of times) {
    const x = x0 + t * view.pps;
    const on = Math.abs(t - local) < 0.5 / (store.project.fps || 30) || (kfDrag && kfDrag.clipId === c.id && Math.abs(t - kfDrag.cur) < 1e-3);
    ctx.fillStyle = on ? colors.accent : '#fff';
    ctx.beginPath(); ctx.moveTo(x, ky - 5); ctx.lineTo(x + 5, ky); ctx.lineTo(x, ky + 5); ctx.lineTo(x - 5, ky); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.stroke();
  }
}

function drawGhost(rs) {
  const gh = dropGhost;
  if (gh.clipId) { // efekt / przejście na klip
    const f = store.findClip(gh.clipId); const r = rs.find(r => r.track === f?.track); if (!r) return;
    const x0 = t2x(f.clip.start), x1 = t2x(clipEnd(f.clip));
    ctx.strokeStyle = gh.kind === 'transition' ? colors.accent2 : colors.accent3; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
    roundRect(x0 + 1, r.y + 2, x1 - x0 - 2, r.h - 5, 5); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = gh.kind === 'transition' ? 'rgba(62,199,184,.15)' : 'rgba(139,124,255,.15)'; ctx.fill();
    if (gh.kind === 'transition') { ctx.fillStyle = 'rgba(62,199,184,.5)'; ctx.fillRect(x0, r.y + 2, Math.min(0.5 * view.pps, x1 - x0), r.h - 5); }
    return;
  }
  const r = rs.find(r => r.track.id === gh.trackId);
  const y = r ? r.y + 2 : RULER_H + tracksHeight() - view.scrollY + 4, hh = r ? r.h - 5 : 40;
  const x0 = t2x(gh.t), w = Math.max(6, gh.dur * view.pps);
  ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3]);
  roundRect(x0, y, w, hh, 5); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
  ctx.font = `600 11px ${colors.font}`; ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
  ctx.fillText(fitText(gh.label || '', w - 12), x0 + 7, y + 10);
}

// ---------------- trafienia ----------------
function hitTest(x, y) {
  if (y < RULER_H) {
    for (const m of store.project.markers || []) if (Math.abs(t2x(m.t) - x) <= 6 && y >= 12) return { area: 'ruler', marker: m };
    return { area: 'ruler' };
  }
  const rs = rows(); const r = rowAtY(y, rs);
  if (!r) return { area: 'empty', t: x2t(x) };
  for (let i = r.track.clips.length - 1; i >= 0; i--) {
    const c = r.track.clips[i];
    const x0 = t2x(c.start), x1 = t2x(clipEnd(c));
    if (x >= x0 - 2 && x <= x1 + 2) {
      if (store.selection.includes(c.id)) {
        const ky = r.y + 2 + r.h - 5 - 7;
        if (Math.abs(y - ky) <= 7) for (const t of kfTimes(c)) if (Math.abs(x - (x0 + t * view.pps)) <= 6) return { area: 'clip', clip: c, row: r, edge: null, kfT: t };
      }
      const ew = Math.min(EDGE_PX, (x1 - x0) / 3);
      const edge = x - x0 <= ew ? 'l' : x1 - x <= ew ? 'r' : null;
      return { area: 'clip', clip: c, row: r, edge };
    }
  }
  return { area: 'track', row: r, t: x2t(x) };
}

// ---------------- klucze animacji na osi ----------------
let kfDrag = null; // {clipId, t0, cur, x0, moved}
function kfTimes(c) {
  const set = new Set();
  for (const arr of Object.values(c.keyframes || {})) for (const f of arr) set.add(Math.round(f.t * 1000) / 1000);
  return [...set];
}
const kfSame = (a, b) => Math.abs(a - b) < 1.5e-3;
/** Przesuwa wszystkie klucze klipu z czasu `from` na `to` (wszystkie właściwości naraz). */
function moveKeysAt(c, from, to) {
  for (const k of Object.keys(c.keyframes || {})) {
    const arr = c.keyframes[k];
    const moving = arr.filter(f => kfSame(f.t, from));
    if (!moving.length) continue;
    const rest = arr.filter(f => !kfSame(f.t, from) && !kfSame(f.t, to));
    c.keyframes[k] = [...rest, ...moving.map(f => ({ ...f, t: to }))].sort((a, b) => a.t - b.t);
  }
}
const EASE_LABELS = [['linear', 'Liniowo'], ['easeInOut', 'Łagodnie (wejście i wyjście)'], ['easeIn', 'Rozpędzanie'], ['easeOut', 'Hamowanie'], ['hold', 'Skok (bez przejścia)']];
function keyMenu(cx, cy, c, t) {
  const id = c.id;
  const cur = Object.values(c.keyframes || {}).flat().find(f => kfSame(f.t, t))?.ease || 'linear';
  const setEase = ease => store.update(p => { const cc = E.trackOf(p, id)?.clips.find(x => x.id === id); for (const arr of Object.values(cc?.keyframes || {})) for (const f of arr) if (kfSame(f.t, t)) f.ease = ease; }, 'keyframe');
  contextMenu(cx, cy, [
    { label: 'Przejdź do klucza', icon: 'chevR', onClick: () => transport.seek(c.start + t) },
    '-',
    ...EASE_LABELS.map(([v, l]) => ({ label: (cur === v ? '✓ ' : '') + 'Dojście: ' + l, icon: 'diamond', onClick: () => setEase(v) })),
    '-',
    { label: 'Usuń klucze w tym miejscu', icon: 'trash', danger: true, onClick: () => store.update(p => {
      const cc = E.trackOf(p, id)?.clips.find(x => x.id === id); if (!cc) return;
      for (const k of Object.keys(cc.keyframes || {})) {
        const v = valueAt(cc, k, t);
        cc.keyframes[k] = cc.keyframes[k].filter(f => !kfSame(f.t, t));
        if (!cc.keyframes[k].length) { delete cc.keyframes[k]; const parts = k.split('.'); let o = cc; for (const q of parts.slice(0, -1)) o = o[q] ||= {}; o[parts.at(-1)] = v; }
      }
    }, 'keyframe') },
  ]);
}

function snapTargets(excludeIds) {
  const ex = new Set(excludeIds || []);
  const out = [0, store.playhead];
  for (const m of store.project.markers || []) out.push(m.t);
  for (const tr of store.project.tracks) for (const c of tr.clips) if (!ex.has(c.id)) out.push(c.start, clipEnd(c));
  return out;
}
/** Najlepsze przesunięcie (s) przyciągające którąkolwiek z krawędzi do celu, albo null. */
function bestSnap(edges, targets) {
  if (!view.snap) return null;
  const thr = SNAP_PX / view.pps;
  let best = null;
  for (const e of edges) for (const t of targets) { const d = t - e; if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t }; }
  return best;
}
const qf = t => { const fps = store.project.fps || 30; return Math.round(t * fps) / fps; };

// ---------------- wskaźnik ----------------
function local(e) { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

function onDown(e) {
  if (e.button === 1) { // środkowy – przesuwanie widoku
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    drag = { type: 'pan', sx: e.clientX, sy: e.clientY, x0: view.scrollX, y0: view.scrollY }; return;
  }
  if (e.button !== 0) return;
  canvas.focus({ preventScroll: true });
  const { x, y } = local(e);
  const hit = hitTest(x, y);
  canvas.setPointerCapture(e.pointerId);
  if (hit.area === 'ruler') {
    if (hit.marker) {
      selectedMarker = hit.marker.id; store.select([]);
      drag = { type: 'marker', id: hit.marker.id, x0: x, t0: hit.marker.t, moved: false };
    } else {
      selectedMarker = null;
      drag = { type: 'scrub', wasPlaying: transport.isPlaying() };
      if (drag.wasPlaying) transport.pause();
      scrubTo(x, e.shiftKey);
    }
    schedule(); return;
  }
  if (hit.area === 'clip' && hit.kfT != null && view.tool !== 'razor') {
    if (hit.row.track.locked) { transport.seek(hit.clip.start + hit.kfT); drag = null; return; }
    kfDrag = { clipId: hit.clip.id, t0: hit.kfT, cur: hit.kfT };
    drag = { type: 'kf', x0: x, moved: false, clip: hit.clip };
    schedule(); return;
  }
  if (hit.area === 'clip') {
    const c = hit.clip, locked = hit.row.track.locked;
    if (view.tool === 'razor' && !locked) {
      let t = qf(x2t(x)); const s = bestSnap([t], [store.playhead, ...(store.project.markers || []).map(m => m.t)]); if (s) t = s.t;
      E.splitClip(c.id, t); drag = null; return;
    }
    selectedMarker = null;
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    // Alt = tylko ten klip, bez połączonego obrazu/dźwięku
    const group = e.altKey ? [c.id] : E.withLinked(store.project, [c.id]);
    let selIds = store.selection;
    if (multi) {
      selIds = selIds.includes(c.id) ? selIds.filter(i => !group.includes(i)) : [...new Set([...selIds, ...group])];
      store.select(selIds);
      if (!selIds.includes(c.id)) { drag = null; return; }
    } else if (!selIds.includes(c.id) || hit.edge) { selIds = group; store.select(selIds); }
    if (locked) { drag = null; return; }
    if (hit.edge) {
      // połączone klipy z wyrównaną krawędzią przycinają się razem (Alt = tylko ten)
      const partners = e.altKey ? [] : E.linkedOf(store.project, c).filter(o => {
        const f = store.findClip(o.id); if (!f || f.track.locked) return false;
        return hit.edge === 'l' ? Math.abs(o.start - c.start) < 1e-3 : Math.abs(clipEnd(o) - clipEnd(c)) < 1e-3;
      }).map(o => { const tr = store.findClip(o.id).track; return { id: o.id, orig: JSON.parse(JSON.stringify(o)), prevEnd: neighbor(tr, o, -1), nextStart: neighbor(tr, o, 1) }; });
      if (partners.length) store.select([c.id, ...partners.map(o => o.id)]);
      const ids = [c.id, ...partners.map(o => o.id)];
      drag = { type: 'trim', edge: hit.edge, id: c.id, x0: x, orig: JSON.parse(JSON.stringify(c)), started: false, targets: snapTargets(ids), partners,
        prevEnd: Math.max(neighbor(hit.row.track, c, -1), ...partners.map(o => o.prevEnd)), nextStart: Math.min(neighbor(hit.row.track, c, 1), ...partners.map(o => o.nextStart)) };
    } else {
      const items = selIds.map(id => { const f = store.findClip(id); return f && !f.track.locked ? { id, start: f.clip.start, dur: f.clip.duration, ti: store.project.tracks.indexOf(f.track) } : null; }).filter(Boolean);
      drag = { type: 'move', id: c.id, x0: x, y0: y, items, row0: hit.row.i, dRow: 0, started: false, targets: snapTargets(items.map(i => i.id)), group, click: !multi && store.selection.length > group.length };
    }
    return;
  }
  // puste miejsce → zaznaczanie prostokątem
  selectedMarker = null;
  drag = { type: 'marquee', x0: x, y0: y, x1: x, y1: y, moved: false, add: e.shiftKey || e.ctrlKey, base: e.shiftKey || e.ctrlKey ? [...store.selection] : [] };
  if (!drag.add && store.selection.length) store.select([]);
  schedule();
}
function neighbor(track, c, dir) {
  let best = dir < 0 ? 0 : Infinity;
  for (const o of track.clips) {
    if (o.id === c.id) continue;
    if (dir < 0 && clipEnd(o) <= c.start + 1e-6) best = Math.max(best, clipEnd(o));
    if (dir > 0 && o.start >= clipEnd(c) - 1e-6) best = Math.min(best, o.start);
  }
  return best;
}
function scrubTo(x, noSnap) {
  let t = Math.max(0, x2t(x));
  if (!noSnap && view.snap) { const s = bestSnap([t], snapTargets().filter(v => v !== store.playhead)); if (s) t = s.t; }
  transport.seek(qf(t));
}

let lastMoveEvt = null, autoRaf = 0;
function onMove(e) {
  const { x, y } = local(e);
  lastMoveEvt = e;
  if (!drag) { updateHover(x, y); return; }
  const fps = store.project.fps || 30;
  switch (drag.type) {
    case 'pan': view.scrollX = Math.max(0, drag.x0 - (e.clientX - drag.sx)); view.scrollY = drag.y0 - (e.clientY - drag.sy); clampScroll(); schedule(); break;
    case 'scrub': scrubTo(x, e.shiftKey); break;
    case 'marker': {
      if (Math.abs(x - drag.x0) < 3 && !drag.moved) return;
      if (!drag.moved) { drag.moved = true; store.beginGesture(); }
      let t = Math.max(0, drag.t0 + (x - drag.x0) / view.pps);
      const s = bestSnap([t], snapTargets()); snapLine = s ? s.t : null; if (s) t = s.t;
      store.live(p => { const m = p.markers.find(m => m.id === drag.id); if (m) m.t = qf(t); });
      break;
    }
    case 'kf': {
      if (Math.abs(x - drag.x0) < 3 && !drag.moved) return;
      const c0 = store.findClip(kfDrag.clipId)?.clip; if (!c0) return;
      if (!drag.moved) { drag.moved = true; store.beginGesture(); }
      let t = clamp(kfDrag.t0 + (x - drag.x0) / view.pps, 0, c0.duration);
      if (!e.shiftKey) { const s2 = bestSnap([c0.start + t], [store.playhead]); if (s2) t = s2.t - c0.start; }
      t = Math.round(qf(c0.start + t) * 1000) / 1000 - c0.start; t = Math.round(clamp(t, 0, c0.duration) * 1000) / 1000;
      if (kfSame(t, kfDrag.cur)) return;
      const from = kfDrag.cur; kfDrag.cur = t;
      store.live(p => { const c = E.trackOf(p, kfDrag.clipId)?.clips.find(x => x.id === kfDrag.clipId); if (c) moveKeysAt(c, from, t); });
      schedule(); break;
    }
    case 'marquee': {
      drag.x1 = x; drag.y1 = y;
      if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) < 4) return;
      drag.moved = true;
      const ta = x2t(Math.min(drag.x0, x)), tb = x2t(Math.max(drag.x0, x)), ya = Math.min(drag.y0, y), yb = Math.max(drag.y0, y);
      const ids = new Set(drag.base);
      for (const r of rows()) if (r.y + r.h > ya && r.y < yb) for (const c of r.track.clips) if (clipEnd(c) > ta && c.start < tb) ids.add(c.id);
      const arr = e.altKey ? [...ids] : E.withLinked(store.project, [...ids]);
      if (arr.join() !== store.selection.join()) store.select(arr);
      schedule(); break;
    }
    case 'trim': trimMove(x, fps); break;
    case 'move': moveMove(x, y); break;
  }
  autoScroll(x);
}
function autoScroll(x) {
  if (!drag || drag.type === 'pan') return;
  const edge = x < 24 ? -1 : x > view.w - 24 ? 1 : 0;
  if (!edge) { cancelAnimationFrame(autoRaf); autoRaf = 0; return; }
  if (autoRaf) return;
  const tick = () => {
    if (!drag || !lastMoveEvt) { autoRaf = 0; return; }
    const { x } = local(lastMoveEvt);
    const d = x < 24 ? -1 : x > view.w - 24 ? 1 : 0;
    if (!d) { autoRaf = 0; return; }
    setScrollX(view.scrollX + d * 12);
    onMove(lastMoveEvt);
    autoRaf = requestAnimationFrame(tick);
  };
  autoRaf = requestAnimationFrame(tick);
}

function trimMove(x, fps) {
  const o = drag.orig, fd = 1 / fps;
  if (!drag.started) { if (Math.abs(x - drag.x0) < 2) return; drag.started = true; store.beginGesture(); }
  const dt = (x - drag.x0) / view.pps;
  const maxSrc = E.maxSourceDur(store.project, o);
  snapLine = null;
  if (drag.edge === 'l') {
    let ns = o.start + dt;
    const s = bestSnap([ns], drag.targets); if (s) { ns = s.t; snapLine = s.t; }
    ns = qf(ns);
    const srcBound = (oc, ms) => isFinite(ms) ? oc.start - oc.in / speedAt(oc, 0) : -Infinity;
    let minStart = Math.max(drag.prevEnd, srcBound(o, maxSrc), 0);
    for (const q of drag.partners) minStart = Math.max(minStart, srcBound(q.orig, E.maxSourceDur(store.project, q.orig)));
    ns = clamp(ns, minStart, clipEnd(o) - fd);
    store.live(p => {
      for (const [cid, oc] of [[drag.id, o], ...drag.partners.map(q => [q.id, q.orig])]) {
        const c = store.findClip(cid)?.clip; if (!c) continue;
        Object.assign(c, { start: oc.start, in: oc.in, duration: oc.duration, keyframes: JSON.parse(JSON.stringify(oc.keyframes || {})) });
        if (oc.transitionIn) c.transitionIn = { ...oc.transitionIn };
        E.trimHead(c, ns - oc.start);
        if (!isFinite(E.maxSourceDur(p, oc))) c.in = Math.max(0, c.in);
      }
    });
  } else {
    let ne = clipEnd(o) + dt;
    const s = bestSnap([ne], drag.targets); if (s) { ne = s.t; snapLine = s.t; }
    ne = qf(ne);
    let maxEnd = Math.min(drag.nextStart, o.start + maxSrc);
    for (const q of drag.partners) maxEnd = Math.min(maxEnd, q.orig.start + E.maxSourceDur(store.project, q.orig));
    ne = clamp(ne, o.start + fd, maxEnd);
    store.live(p => {
      for (const [cid, oc] of [[drag.id, o], ...drag.partners.map(q => [q.id, q.orig])]) {
        const c = store.findClip(cid)?.clip; if (!c) continue;
        c.duration = Math.max(fd, ne - oc.start);
        if (c.transitionIn) c.transitionIn.duration = Math.min(oc.transitionIn?.duration || 0, c.duration);
      }
    });
  }
}

function moveMove(x, y) {
  if (!drag.started) {
    if (Math.hypot(x - drag.x0, y - drag.y0) < 4) return;
    drag.started = true; drag.click = false; store.beginGesture(); canvas.classList.add('grabbing');
  }
  let dt = (x - drag.x0) / view.pps;
  const minStart = Math.min(...drag.items.map(i => i.start));
  dt = Math.max(dt, -minStart);
  const edges = drag.items.flatMap(i => [i.start + dt, i.start + i.dur + dt]);
  const s = bestSnap(edges, drag.targets);
  snapLine = null;
  if (s) { dt += s.d; snapLine = s.t; }
  dt = Math.max(dt, -minStart);
  // zmiana ścieżki
  const tracks = store.project.tracks;
  const r = rowAtY(clamp(y, RULER_H, RULER_H + tracksHeight() - view.scrollY - 1));
  let dRow = r ? r.i - drag.row0 : drag.dRow;
  drag.origKinds ||= Object.fromEntries(drag.items.map(it => [it.id, tracks[it.ti].kind]));
  // Zmiana ścieżki dotyczy klipów rodzaju chwyconego (obraz/dźwięk); połączeni partnerzy drugiego rodzaju zostają na swojej.
  const grabKind = tracks[drag.items.find(it => it.id === drag.id)?.ti]?.kind;
  const rowShift = (it, d) => drag.origKinds[it.id] === grabKind ? d : 0;
  const valid = d => drag.items.every(it => { const src = drag.origKinds[it.id]; const tt = tracks[it.ti + rowShift(it, d)]; return tt && !tt.locked && tt.kind === src; });
  if (!valid(dRow)) dRow = valid(drag.dRow) ? drag.dRow : 0;
  drag.dRow = dRow;
  const fps = store.project.fps || 30;
  store.live(p => {
    for (const it of drag.items) {
      const f = store.findClip(it.id); if (!f) continue;
      f.clip.start = Math.max(0, Math.round((it.start + dt) * fps) / fps);
      const target = p.tracks[it.ti + rowShift(it, dRow)];
      if (target && target !== f.track) { f.track.clips.splice(f.track.clips.indexOf(f.clip), 1); target.clips.push(f.clip); }
    }
  });
}

function onUp(e) {
  cancelAnimationFrame(autoRaf); autoRaf = 0;
  canvas.classList.remove('grabbing');
  if (!drag) return;
  const d = drag; drag = null; snapLine = null;
  try { canvas.releasePointerCapture(e.pointerId); } catch { }
  if (d.type === 'scrub' && d.wasPlaying) transport.play();
  if (d.type === 'move') {
    if (d.started) {
      store.live(p => { E.resolveOverlapsFor(p, d.items.map(i => i.id)); p.tracks.forEach(E.sortTrack); });
      endGesture();
    } else if (d.click) store.select(d.group);
  }
  if (d.type === 'trim' && d.started) endGesture();
  if (d.type === 'kf') {
    if (d.moved) endGesture();
    else { if (!store.selection.includes(d.clip.id)) store.select([d.clip.id]); transport.seek(d.clip.start + kfDrag.t0); }
    kfDrag = null;
  }
  if (d.type === 'marker' && d.moved) { store.live(p => p.markers.sort((a, b) => a.t - b.t)); endGesture(); }
  if (d.type === 'marker' && !d.moved) transport.seek(d.t0);
  const { x, y } = local(e); updateHover(x, y);
  schedule();
}
function endGesture() { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); }
/** Anulowanie gestu (Esc) – przywraca stan sprzed przeciągania. */
export function cancelDrag() {
  if (!drag) return false;
  const started = drag.started || drag.moved;
  const isGesture = ['move', 'trim', 'marker', 'kf'].includes(drag.type);
  kfDrag = null;
  drag = null; snapLine = null; canvas.classList.remove('grabbing');
  if (started && isGesture) { store.commitGesture(); store.undo(); store.redoStack.pop(); }
  schedule(); return true;
}

function updateHover(x, y) {
  const hit = hitTest(x, y);
  const nh = hit.area === 'clip' ? { clipId: hit.clip.id, edge: view.tool === 'select' ? hit.edge : null } : hit.marker ? { markerId: hit.marker.id } : null;
  let cur = 'default';
  if (view.tool === 'razor' && hit.area === 'clip') cur = 'crosshair';
  else if (nh?.edge && !hit.row.track.locked) cur = 'ew-resize';
  else if (hit.area === 'clip' && hit.kfT != null) cur = 'ew-resize';
  else if (hit.area === 'clip') cur = hit.row.track.locked ? 'not-allowed' : 'grab';
  else if (hit.area === 'ruler') cur = hit.marker ? 'pointer' : 'text';
  canvas.style.cursor = cur;
  // podgląd linii cięcia żyletką
  razorX = view.tool === 'razor' && hit.area === 'clip' ? x : null;
  if (JSON.stringify(nh) !== JSON.stringify(hover)) { hover = nh; schedule(); }
  else if (view.tool === 'razor') schedule();
}
let razorX = null;

function onDbl(e) {
  const { x, y } = local(e);
  const hit = hitTest(x, y);
  if (hit.marker) { editMarker(hit.marker); return; }
  if (hit.area === 'clip') { transport.seek(qf(clamp(x2t(x), hit.clip.start, clipEnd(hit.clip)))); }
}
async function editMarker(m) {
  const n = await promptDialog('Znacznik', 'Etykieta', m.label);
  if (n != null) E.renameMarker(m.id, n.trim() || m.label);
}

function onContext(e) {
  e.preventDefault();
  const { x, y } = local(e);
  const hit = hitTest(x, y);
  const t = qf(x2t(x));
  if (hit.marker) {
    selectedMarker = hit.marker.id; schedule();
    contextMenu(e.clientX, e.clientY, [
      { label: 'Zmień etykietę', icon: 'edit', onClick: () => editMarker(hit.marker) },
      { label: 'Przejdź do znacznika', icon: 'chevR', onClick: () => transport.seek(hit.marker.t) },
      { label: isChapter(hit.marker) ? 'Nie traktuj jako rozdział YouTube' : 'Traktuj jako rozdział YouTube', icon: 'check', onClick: () => E.updateMarker(hit.marker.id, { chapter: !isChapter(hit.marker) }) },
      '-',
      ...MARKER_COLORS.map(c => ({ label: (hit.marker.color || 'yellow') === c.id ? `${c.label} ✓` : c.label, icon: 'marker', color: c.hex, onClick: () => E.updateMarker(hit.marker.id, { color: c.id }) })),
      '-', { label: 'Usuń znacznik', icon: 'trash', danger: true, onClick: () => E.removeMarker(hit.marker.id) }]);
    return;
  }
  if (hit.area === 'clip' && hit.kfT != null) { keyMenu(e.clientX, e.clientY, hit.clip, hit.kfT); return; }
  if (hit.area === 'clip') {
    const c = hit.clip;
    if (!store.selection.includes(c.id)) store.select(e.altKey ? [c.id] : E.withLinked(store.project, [c.id]));
    const locked = hit.row.track.locked;
    contextMenu(e.clientX, e.clientY, [
      { label: 'Podziel tutaj', icon: 'razor', disabled: locked, onClick: () => E.splitClip(c.id, t) },
      { label: 'Podziel w głowicy', icon: 'split', shortcut: 'S', disabled: locked, onClick: () => timeline.split() },
      { label: 'Duplikuj', icon: 'duplicate', shortcut: 'Ctrl+D', disabled: locked, onClick: () => E.duplicateClips() },
      c.transitionIn ? { label: 'Usuń przejście', icon: 'transition', onClick: () => E.setTransition(c.id, null) } : { label: 'Dodaj przenikanie', icon: 'transition', disabled: locked, onClick: () => E.setTransition(c.id, 'przenikanie') },
      c.link ? { label: 'Odłącz obraz od dźwięku', icon: 'link', disabled: locked, onClick: () => E.unlinkClips([c.id]) } : null,
      E.canLink(store.project, store.selection) ? { label: 'Połącz obraz z dźwiękiem', icon: 'link', onClick: () => E.linkClips(store.selection) } : null,
      hit.row.track.kind === 'video' && E.mediaOf(store.project, c)?.kind === 'video' ? { label: 'Wykryj ujęcia i podziel…', icon: 'razor', disabled: locked, onClick: () => import('../tools/shots.js').then(m => m.openShotDetection(c)) } : null,
      hit.row.track.kind === 'video' && c.type === 'media' && E.mediaOf(store.project, c)?.kind !== 'audio' ? { label: 'Dopasuj kolor do innego ujęcia…', icon: 'sparkles', onClick: () => import('../tools/colormatch.js').then(m => m.openColorMatch(store.selection)) } : null,
      E.canExtractAudio(store.project, c.id) ? { label: 'Wyodrębnij dźwięk na ścieżkę audio', icon: 'wave', disabled: locked, onClick: () => E.extractAudio(c.id) } : null,
      c.mediaId && !(hit.row.track.kind === 'video' && c.audio?.detached) ? { label: c.audio?.mute ? 'Włącz dźwięk klipu' : 'Wycisz klip', icon: c.audio?.mute ? 'speaker' : 'speakerOff', onClick: () => store.update(p => { const f = E.trackOf(p, c.id).clips.find(k => k.id === c.id); f.audio.mute = !f.audio.mute; }, 'clip-mute') } : null,
      ...extraItems(menuExtras.clip, c, hit.row.track, t),
      { label: 'Zmień nazwę', icon: 'edit', onClick: async () => { const n = await promptDialog('Nazwa klipu', 'Nazwa', clipLabel(c)); if (n != null) store.update(p => { E.trackOf(p, c.id).clips.find(k => k.id === c.id).name = n; }, 'clip-rename'); } },
      '-',
      { label: 'Usuń', icon: 'trash', shortcut: 'Del', danger: true, disabled: locked, onClick: () => E.deleteClips(store.selection, false) },
      { label: 'Usuń i zamknij lukę', icon: 'ripple', shortcut: 'Shift+Del', danger: true, disabled: locked, onClick: () => E.deleteClips(store.selection, true) },
    ].filter(Boolean));
    return;
  }
  contextMenu(e.clientX, e.clientY, [
    { label: 'Dodaj znacznik tutaj', icon: 'marker', onClick: () => { selectedMarker = E.addMarker(t); } },
    { label: 'Przesuń głowicę tutaj', icon: 'chevR', onClick: () => transport.seek(t) },
    ...extraItems(menuExtras.empty, t, hitTrack(y)),
    '-',
    { label: 'Dodaj ścieżkę wideo', icon: 'film', onClick: () => E.addTrack('video') },
    { label: 'Dodaj ścieżkę audio', icon: 'wave', onClick: () => E.addTrack('audio') },
    { label: 'Dopasuj widok', icon: 'fit', onClick: zoomToFit },
  ]);
}

function onWheel(e) {
  e.preventDefault();
  const { x } = local(e);
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.h : 1;
  const dx = e.deltaX * unit, dy = e.deltaY * unit;
  if (e.ctrlKey || e.metaKey) { zoomAt(view.pps * Math.exp(-dy * 0.0018), x); return; }
  const canV = tracksHeight() + PAD_BOTTOM > view.h - RULER_H;
  if (e.shiftKey || Math.abs(dx) > Math.abs(dy) || !canV || e.altKey) setScrollX(view.scrollX + (Math.abs(dx) > Math.abs(dy) ? dx : dy));
  else scrollYBy(dy);
}

// ---------------- upuszczanie ----------------
function dropKind(dt) {
  const ty = [...(dt?.types || [])];
  if (ty.includes(MIME.media)) return 'media';
  if (ty.includes(MIME.template)) return 'template';
  if (ty.includes(MIME.effect)) return 'effect';
  if (ty.includes(MIME.transition)) return 'transition';
  if (ty.includes('Files')) return 'files';
  return null;
}
function onDragOver(e) {
  const kind = dropKind(e.dataTransfer); if (!kind) return;
  e.preventDefault(); e.stopPropagation();
  e.dataTransfer.dropEffect = 'copy';
  const { x, y } = local(e);
  const hit = hitTest(x, y);
  if (kind === 'effect' || kind === 'transition') {
    const id = hit.area === 'clip' && !hit.row.track.locked && (kind === 'effect' || hit.row.track.kind === 'video') ? hit.clip.id : null;
    dropGhost = id ? { kind, clipId: id } : null;
    e.dataTransfer.dropEffect = id ? 'copy' : 'none';
    schedule(); return;
  }
  let t = Math.max(0, qf(x2t(x)));
  let dur = 5, label = 'Upuść tutaj', trackKind = 'video';
  if (kind === 'media' && dragState.payload?.mediaId) {
    const m = store.project.media.find(m => m.id === dragState.payload.mediaId);
    if (m) { dur = m.kind === 'image' ? 5 : m.duration || 5; label = m.name; trackKind = m.kind === 'audio' ? 'audio' : 'video'; }
  } else if (kind === 'template') { dur = dragState.payload?.duration || 4; label = dragState.payload?.label || 'Szablon'; }
  else if (kind === 'files') { label = 'Importuj i wstaw'; }
  const s = bestSnap([t, t + dur], snapTargets());
  if (s) t = Math.max(0, t + s.d);
  const rowTrack = hitTrack(y);
  const tr = rowTrack && rowTrack.kind === trackKind && !rowTrack.locked ? rowTrack : nearestTrack(trackKind, rowTrack);
  dropGhost = { kind, t, dur, label, trackId: tr?.id };
  schedule();
}
function hitTrack(y) { return rowAtY(y)?.track || null; }
function nearestTrack(kind, ref) {
  const tracks = store.project.tracks, idx = ref ? tracks.indexOf(ref) : -1;
  const c = tracks.map((t, i) => ({ t, i })).filter(o => o.t.kind === kind && !o.t.locked);
  if (!c.length) return null;
  if (idx < 0) return kind === 'video' ? c[c.length - 1].t : c[0].t;
  c.sort((a, b) => Math.abs(a.i - idx) - Math.abs(b.i - idx)); return c[0].t;
}
async function onDrop(e) {
  const kind = dropKind(e.dataTransfer); if (!kind) return;
  e.preventDefault(); e.stopPropagation();
  const gh = dropGhost; dropGhost = null; schedule();
  const { x, y } = local(e);
  const dt = e.dataTransfer;
  try {
    if (kind === 'effect' || kind === 'transition') {
      if (!gh?.clipId) { toast('Upuść na klip na osi czasu', { kind: 'warn' }); return; }
      const type = dt.getData(kind === 'effect' ? MIME.effect : MIME.transition);
      if (kind === 'effect') await E.addEffectToClip(gh.clipId, type);
      else E.setTransition(gh.clipId, type, 0.5);
      return;
    }
    const t = gh?.t ?? Math.max(0, qf(x2t(x)));
    const trackId = gh?.trackId || hitTrack(y)?.id;
    if (kind === 'media') E.addMediaClip(dt.getData(MIME.media), t, trackId);
    else if (kind === 'template') await E.addTemplateClip(dt.getData(MIME.template), t, trackId);
    else if (kind === 'files') {
      const added = await importFiles(dt.files);
      let tt = t;
      for (const m of added) { E.addMediaClip(m.id, tt, m.kind === 'audio' ? null : trackId); tt += m.kind === 'image' ? 5 : m.duration || 5; }
      if (added.length) toast(`Zaimportowano: ${added.length}`, { kind: 'ok' });
    }
  } catch (err) { console.error(err); toast('Nie udało się upuścić: ' + err.message, { kind: 'error' }); }
}

function drawRazorOverlay() {
  if (razorX == null || view.tool !== 'razor' || drag) return;
  ctx.strokeStyle = colors.danger; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(Math.round(razorX) + .5, RULER_H); ctx.lineTo(Math.round(razorX) + .5, view.h); ctx.stroke(); ctx.setLineDash([]);
}
