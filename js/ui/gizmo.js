// Ramka transformacji na podglądzie: zaznaczanie klipu kliknięciem w kadr, przesuwanie, skalowanie
// uchwytami (wokół środka treści), obrót, przyciąganie do środka kadru oraz upuszczanie szablonów /
// obrazów z biblioteki w konkretne miejsce kadru.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { valueAt, activeVideoClips } from '../core/model.js';
import { h, rafBatch, tryImport } from './util.js';
import { addTemplateClip, addMediaClip } from './edit.js';
import { followOffset } from '../track/core.js';

let stage, canvas, overlay, box, guideV, guideH, label, ghost;
let TPL = null;
tryImport('../templates/registry.js').then(m => { TPL = m?.TEMPLATES || null; refresh(); });

// ---------- geometria ----------
const view = () => {
  const p = store.project;
  const w = parseFloat(canvas.style.width) || canvas.clientWidth;
  return { k: w / p.width, left: parseFloat(canvas.style.left) || 0, top: parseFloat(canvas.style.top) || 0, W: p.width, H: p.height };
};
const halfFrame = () => 0.5 / (store.project.fps || 30);
const localT = c => Math.min(c.duration, Math.max(0, store.playhead - c.start));
const tf = (c, key, lt = localT(c)) => { const v = +valueAt(c, 'transform.' + key, lt); return Number.isFinite(v) ? v : (key === 'scale' || key === 'opacity' ? 1 : 0); };

/** Rozmiar źródła klipu w px (szablon = kadr projektu). */
function sourceSize(c) {
  const p = store.project;
  if (c.type === 'template') return { sw: p.width, sh: p.height };
  const m = p.media.find(m => m.id === c.mediaId);
  return { sw: m?.width || p.width, sh: m?.height || p.height };
}

// Prostokąt treści szablonu (px względem środka kadru, przy skali 1) – z kanału alfa, kilka chwil animacji.
const bboxCache = new Map();
function contentRect(c) {
  const { sw, sh } = sourceSize(c);
  const full = { x0: -sw / 2, y0: -sh / 2, x1: sw / 2, y1: sh / 2 };
  if (c.type !== 'template') return full;
  const def = TPL?.[c.templateId];
  if (!def) return full;
  const key = c.templateId + '|' + c.duration + '|' + sw + 'x' + sh + '|' + JSON.stringify(c.params || {});
  if (bboxCache.has(key)) return bboxCache.get(key);
  const q = 6, w = Math.max(32, Math.round(sw / q)), hh = Math.max(32, Math.round(sh / q));
  const cv = new OffscreenCanvas(w, hh), ctx = cv.getContext('2d', { willReadFrequently: true });
  let x0 = w, y0 = hh, x1 = -1, y1 = -1;
  for (const f of [0.35, 0.5, 0.65, 0.8]) {
    ctx.clearRect(0, 0, w, hh);
    try { def.draw(ctx, { t: c.duration * f, duration: c.duration, w, h: hh, params: c.params || {}, getImage: () => null }); } catch { /* ignoruj */ }
    const d = ctx.getImageData(0, 0, w, hh).data;
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 12) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  // Pełnoekranowy szablon (np. z tłem) albo pusty → cały kadr.
  const r = (x1 < 0 || ((x1 - x0) > w * 0.97 && (y1 - y0) > hh * 0.97)) ? full
    : { x0: x0 * sw / w - sw / 2 - 4, y0: y0 * sh / hh - sh / 2 - 4, x1: (x1 + 1) * sw / w - sw / 2 + 4, y1: (y1 + 1) * sh / hh - sh / 2 + 4 };
  if (bboxCache.size > 64) bboxCache.clear();
  bboxCache.set(key, r);
  return r;
}

/** Prostokąt treści po kadrowaniu (transform.cropL/T/R/B – zob. js/ui/layouts.js). */
function croppedRect(c) {
  const r = contentRect(c);
  const l = tf(c, 'cropL'), t = tf(c, 'cropT'), rr = tf(c, 'cropR'), b = tf(c, 'cropB');
  if (!(l || t || rr || b)) return r;
  const { sw, sh } = sourceSize(c);
  const q = { x0: -sw / 2 + l * sw, y0: -sh / 2 + t * sh, x1: sw / 2 - rr * sw, y1: sh / 2 - b * sh };
  return { x0: Math.max(r.x0, q.x0), y0: Math.max(r.y0, q.y0), x1: Math.min(r.x1, q.x1), y1: Math.min(r.y1, q.y1) };
}

/** Geometria klipu w pikselach projektu (środek kadru = 0, y w dół). */
function geom(c) {
  const { sw, sh } = sourceSize(c), p = store.project;
  const s = tf(c, 'scale'), rot = tf(c, 'rotation') * Math.PI / 180;
  const f = Math.min(p.width / sw, p.height / sh) * s;
  const r = croppedRect(c);
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const fo = followOffset(p, c, localT(c)); // klip jadący za śledzonym obiektem
  const T = { x: tf(c, 'x') + fo.x, y: tf(c, 'y') + fo.y };
  const map = (qx, qy) => ({ x: cos * f * qx - sin * f * qy + T.x, y: sin * f * qx + cos * f * qy + T.y });
  return { s, rot, f, r, c: { x: cx, y: cy }, T, map, P: map(cx, cy), w: (r.x1 - r.x0) * f, hgt: (r.y1 - r.y0) * f, sw, sh };
}

function hit(c, px, py) {
  const g = geom(c);
  const dx = px - g.T.x, dy = py - g.T.y, cos = Math.cos(-g.rot), sin = Math.sin(-g.rot);
  const qx = (cos * dx - sin * dy) / g.f, qy = (sin * dx + cos * dy) / g.f;
  return qx >= g.r.x0 && qx <= g.r.x1 && qy >= g.r.y0 && qy <= g.r.y1;
}

// ---------- zapis właściwości (z obsługą klatek kluczowych) ----------
function setProps(c, vals) {
  const lt = localT(c);
  for (const [key, v] of Object.entries(vals)) {
    const path = 'transform.' + key, kf = c.keyframes?.[path];
    if (kf?.length) {
      const k = kf.find(f => Math.abs(f.t - lt) < halfFrame());
      if (k) k.v = v; else { kf.push({ t: lt, v, ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t); }
    } else c.transform[key] = v;
  }
}
const liveClip = id => store.findClip(id)?.clip;

// ---------- rysowanie ramki ----------
function selectedVisible() {
  const c = store.selectedClip();
  if (!c || store.playing) return null;
  const tr = store.findClip(c.id)?.track;
  if (!tr || tr.kind !== 'video' || tr.hidden) return null;
  if (store.playhead < c.start || store.playhead >= c.start + c.duration) return null;
  return c;
}

const refresh = rafBatch(() => {
  if (!overlay) return;
  const v = view();
  Object.assign(overlay.style, { left: canvas.style.left, top: canvas.style.top, width: canvas.style.width, height: canvas.style.height });
  const c = selectedVisible();
  box.hidden = !c;
  if (!c) return;
  const g = geom(c);
  const cx = (g.P.x + v.W / 2) * v.k, cy = (g.P.y + v.H / 2) * v.k;
  const bw = Math.max(8, g.w * v.k), bh = Math.max(8, g.hgt * v.k);
  Object.assign(box.style, { width: bw + 'px', height: bh + 'px', left: (cx - bw / 2) + 'px', top: (cy - bh / 2) + 'px', transform: `rotate(${g.rot}rad)` });
  drawGhost(c, g, bw, bh);
  label.textContent = `${Math.round(g.s * 100)}%` + (Math.abs(g.rot) > 1e-3 ? ` · ${Math.round(g.rot * 180 / Math.PI)}°` : '');
});

// Podgląd-duch: gdy szablon w bieżącej klatce jeszcze nic nie pokazuje (np. animacja wejścia),
// rysujemy w ramce półprzezroczysty kadr z jego środka, żeby było widać, co się ustawia.
let ghostKey = '';
function drawGhost(c, g, bw, bh) {
  const def = c.type === 'template' && TPL?.[c.templateId];
  if (!def) { ghost.hidden = true; return; }
  const lt = localT(c), sw = g.sw, sh = g.sh;
  // czy coś widać teraz? (szybki test w małej rozdzielczości)
  const tw = 96, th = Math.max(8, Math.round(96 * sh / sw));
  const tc = new OffscreenCanvas(tw, th), tx = tc.getContext('2d', { willReadFrequently: true });
  try { def.draw(tx, { t: lt, duration: c.duration, w: tw, h: th, params: c.params || {}, getImage: () => null }); } catch { /* */ }
  const d = tx.getImageData(0, 0, tw, th).data; let vis = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 40) vis++;
  if (vis > tw * th * 0.002) { ghost.hidden = true; return; }
  ghost.hidden = false;
  const dpr = devicePixelRatio || 1, W = Math.round(bw * dpr), H = Math.round(bh * dpr);
  const key = [c.id, W, H, c.duration, JSON.stringify(c.params || {})].join('|');
  if (key === ghostKey) return;
  ghostKey = key;
  ghost.width = W; ghost.height = H;
  const r = g.r, q = W / (r.x1 - r.x0);
  const fw = Math.round(sw * q), fh = Math.round(sh * q);
  if (fw * fh > 4096 * 4096) return;
  const fc = new OffscreenCanvas(fw, fh), fx = fc.getContext('2d');
  try { def.draw(fx, { t: c.duration * 0.6, duration: c.duration, w: fw, h: fh, params: c.params || {}, getImage: () => null }); } catch { /* */ }
  const gx = ghost.getContext('2d'); gx.clearRect(0, 0, W, H);
  gx.drawImage(fc, (r.x0 + sw / 2) * q, (r.y0 + sh / 2) * q, W, H, 0, 0, W, H);
}

// ---------- gesty ----------
function toProject(e) {
  const v = view(), r = overlay.getBoundingClientRect();
  return { x: (e.clientX - r.left) / v.k - v.W / 2, y: (e.clientY - r.top) / v.k - v.H / 2, k: v.k };
}

function startGesture(e, mode, c) {
  e.preventDefault(); e.stopPropagation();
  const id = c.id, g0 = geom(c), p0 = toProject(e), fo = followOffset(store.project, c, localT(c));
  const d0 = Math.hypot(p0.x - g0.P.x, p0.y - g0.P.y) || 1;
  const a0 = Math.atan2(p0.y - g0.P.y, p0.x - g0.P.x);
  store.beginGesture();
  overlay.setPointerCapture(e.pointerId);
  overlay.classList.add('dragging');
  const move = ev => {
    const p = toProject(ev), clip = liveClip(id); if (!clip) return;
    if (mode === 'move') {
      let nx = g0.T.x + (p.x - p0.x), ny = g0.T.y + (p.y - p0.y);
      // przyciąganie środka treści do osi kadru
      const snap = 8 / p.k; let sv = false, sh = false;
      if (!ev.altKey) {
        const pcx = nx + (g0.P.x - g0.T.x), pcy = ny + (g0.P.y - g0.T.y);
        if (Math.abs(pcx) < snap) { nx -= pcx; sv = true; }
        if (Math.abs(pcy) < snap) { ny -= pcy; sh = true; }
      }
      guideV.hidden = !sv; guideH.hidden = !sh;
      store.live(() => setProps(clip, { x: round(nx - fo.x), y: round(ny - fo.y) }));
    } else if (mode === 'scale') {
      const d = Math.hypot(p.x - g0.P.x, p.y - g0.P.y);
      let s = Math.max(0.02, Math.min(20, g0.s * d / d0));
      if (ev.shiftKey) s = Math.round(s * 20) / 20;
      const f = g0.f * s / g0.s, cos = Math.cos(g0.rot), sin = Math.sin(g0.rot);
      const T = { x: g0.P.x - (cos * f * g0.c.x - sin * f * g0.c.y), y: g0.P.y - (sin * f * g0.c.x + cos * f * g0.c.y) };
      store.live(() => setProps(clip, { scale: +s.toFixed(4), x: round(T.x - fo.x), y: round(T.y - fo.y) }));
    } else if (mode === 'rotate') {
      let rot = g0.rot + Math.atan2(p.y - g0.P.y, p.x - g0.P.x) - a0;
      let deg = rot * 180 / Math.PI;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
      deg = ((deg + 180) % 360 + 360) % 360 - 180;
      rot = deg * Math.PI / 180;
      const cos = Math.cos(rot), sin = Math.sin(rot), f = g0.f;
      const T = { x: g0.P.x - (cos * f * g0.c.x - sin * f * g0.c.y), y: g0.P.y - (sin * f * g0.c.x + cos * f * g0.c.y) };
      store.live(() => setProps(clip, { rotation: +deg.toFixed(2), x: round(T.x - fo.x), y: round(T.y - fo.y) }));
    }
  };
  const up = () => {
    overlay.removeEventListener('pointermove', move);
    overlay.removeEventListener('pointerup', up);
    overlay.removeEventListener('pointercancel', up);
    overlay.classList.remove('dragging');
    guideV.hidden = guideH.hidden = true;
    store.commitGesture();
    bus.emit('project:changed', { reason: 'transform' });
  };
  overlay.addEventListener('pointermove', move);
  overlay.addEventListener('pointerup', up);
  overlay.addEventListener('pointercancel', up);
}
const round = v => Math.round(v * 10) / 10;

function onOverlayDown(e) {
  if (e.button !== 0) return;
  const p = toProject(e);
  const cur = selectedVisible();
  if (cur && hit(cur, p.x, p.y)) return startGesture(e, 'move', cur);
  // klik w kadr: wybierz najwyższy klip pod kursorem
  const hits = activeVideoClips(store.project, store.playhead).filter(({ track }) => !track.locked).reverse();
  const found = hits.find(({ clip }) => hit(clip, p.x, p.y));
  if (found) { store.select([found.clip.id]); refresh(); startGesture(e, 'move', found.clip); }
  else if (store.selection.length) store.select([]);
}

// ---------- upuszczanie z biblioteki ----------
const DROP_TYPES = ['application/x-kadr-template', 'application/x-kadr-media'];
function onDragOver(e) {
  if (!DROP_TYPES.some(t => e.dataTransfer.types.includes(t))) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  overlay.classList.add('drop-target');
}
async function onDrop(e) {
  overlay.classList.remove('drop-target');
  const tplId = e.dataTransfer.getData('application/x-kadr-template');
  const mediaId = e.dataTransfer.getData('application/x-kadr-media');
  if (!tplId && !mediaId) return;
  e.preventDefault(); e.stopPropagation();
  const p = toProject(e);
  let id = null;
  if (tplId) id = await addTemplateClip(tplId, store.playhead, topVideoTrackId());
  else {
    const m = store.project.media.find(m => m.id === mediaId);
    if (!m || m.kind === 'audio') { if (m) addMediaClip(mediaId, store.playhead); return; }
    id = addMediaClip(mediaId, store.playhead, topVideoTrackId());
  }
  const c = id && liveClip(id); if (!c) return;
  const m = store.project.media.find(m => m.id === c.mediaId);
  if (c.type === 'media' && m?.kind === 'video') { refresh(); return; } // wideo zostaje na pełnym kadrze
  // obraz: mniejszy, wyśrodkowany w miejscu upuszczenia; szablon: treść wyśrodkowana w miejscu upuszczenia
  store.update(() => {
    const cl = liveClip(id); if (!cl) return;
    if (cl.type === 'media') cl.transform.scale = 0.5;
    const g = geom(cl);
    cl.transform.x = round(p.x - (g.P.x - g.T.x));
    cl.transform.y = round(p.y - (g.P.y - g.T.y));
  }, 'drop-on-viewer');
  refresh();
}
function topVideoTrackId() {
  // najwyższa ścieżka wideo wolna w głowicy, inaczej najwyższa
  const vids = store.project.tracks.filter(t => t.kind === 'video' && !t.locked);
  const free = vids.find(t => !t.clips.some(c => store.playhead >= c.start && store.playhead < c.start + c.duration));
  return (free || vids[0])?.id || null;
}

// ---------- montaż ----------
export function initGizmo() {
  stage = document.getElementById('viewer-stage');
  canvas = document.getElementById('preview-canvas');
  if (!stage || !canvas) return;
  const handles = ['nw', 'ne', 'se', 'sw'].map(pos => {
    const el = h('div.gz-handle.' + pos);
    el.addEventListener('pointerdown', e => { const c = selectedVisible(); if (c && e.button === 0) startGesture(e, 'scale', c); });
    return el;
  });
  const rot = h('div.gz-rotate', { title: 'Obróć (Shift: co 15°)' });
  rot.addEventListener('pointerdown', e => { const c = selectedVisible(); if (c && e.button === 0) startGesture(e, 'rotate', c); });
  label = h('div.gz-label');
  ghost = h('canvas.gz-ghost', { hidden: true });
  box = h('div.gz-box', { hidden: true }, ghost, ...handles, h('div.gz-rotate-stem'), rot, label);
  guideV = h('div.gz-guide.v', { hidden: true });
  guideH = h('div.gz-guide.h', { hidden: true });
  overlay = h('div.gz-overlay', { title: '' }, guideV, guideH, box);
  overlay.addEventListener('pointerdown', onOverlayDown);
  overlay.addEventListener('dblclick', async e => {
    e.preventDefault();
    const c = selectedVisible(); if (c?.type !== 'template') return;
    // dwuklik w tytuł/belkę: edycja tekstu w dymku przy grafice (reszta ustawień – zakładka Szablon)
    const m = await tryImport('../templates/inline.js');
    if (!m?.openInlineEditor(c.id, box.getBoundingClientRect())) bus.emit('ui:inspector-tab', { tab: 'template' });
  });
  stage.insertBefore(overlay, stage.querySelector('.viewer-empty'));
  for (const t of [stage, overlay]) {
    t.addEventListener('dragover', onDragOver);
    t.addEventListener('dragleave', e => { if (e.target === t) overlay.classList.remove('drop-target'); });
    t.addEventListener('drop', onDrop);
  }
  new ResizeObserver(refresh).observe(canvas);
  new MutationObserver(refresh).observe(canvas, { attributes: true, attributeFilter: ['style'] });
  for (const ev of ['project:changed', 'selection:changed', 'playhead:changed', 'playback:state']) bus.on(ev, refresh);
  refresh();
}
