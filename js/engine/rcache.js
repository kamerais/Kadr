// Kadr – cache renderu: ciężkie fragmenty osi czasu (kilka warstw, efekty, szablony, przejścia) są w tle,
// gdy nic się nie dzieje, renderowane klatka po klatce do pamięci (ImageBitmap w rozdzielczości podglądu).
// Podczas odtwarzania gotowe klatki są tylko wyświetlane – płynny podgląd zamiast gubienia klatek.
// Każdy fragment ma podpis z treści klipów, które go tworzą: zmiana klipu unieważnia tylko jego fragment.
// Eksport zawsze renderuje od nowa w pełnej jakości (cache służy wyłącznie podglądowi).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { clipEnd } from '../core/model.js';

const LS = { enabled: 'kadr.rcache.enabled', mb: 'kadr.rcache.mb', size: 'kadr.rcache.size' };
const settings = {
  enabled: localStorage.getItem(LS.enabled) !== '0',
  mb: +(localStorage.getItem(LS.mb) || 1024),
  size: +(localStorage.getItem(LS.size) || 540),   // wysokość klatki w pamięci (540 / 720 / 1080)
};
export const QUALITY = [{ value: 540, label: '540p – najwięcej sekund w pamięci' }, { value: 720, label: '720p' }, { value: 1080, label: '1080p – najostrzej' }];
export const BUDGETS = [512, 1024, 2048, 4096];

/** Koszt klatki w czasie t: 0 = lekka. Fragment jest „ciężki”, gdy koszt ≥ HEAVY. */
const HEAVY = 3;
function frameCost(p, t) {
  let cost = 0, layers = 0;
  const vids = p.tracks.filter(tr => tr.kind === 'video' && !tr.hidden);
  for (const tr of vids) for (const c of tr.clips) {
    if (!(t >= c.start && t < clipEnd(c))) continue;
    layers++;
    if (c.type === 'template') cost += tr.role === 'subtitles' ? 0.5 : 2;
    for (const fx of c.effects || []) if (fx && fx.enabled !== false) cost += 1.5;
    if (c.color?.lut) cost += 1;
    if (c.transitionIn?.duration > 0 && t - c.start < c.transitionIn.duration) cost += 2.5;
    if (c.keyframes && Object.keys(c.keyframes).length) cost += 0.25;
  }
  if (layers > 1) cost += (layers - 1) * 1.25;
  return cost;
}

// djb2 – szybki podpis tekstu
function hash(s) { let x = 5381; for (let i = 0; i < s.length; i++) x = (x * 33 + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36); }

let segments = [];            // [{from, to, f0, f1, sig}]  (f0..f1-1 – indeksy klatek)
const frames = new Map();     // frameIdx -> {sig, bmp, bytes}
let bytes = 0;
let projectSig = '';

/** Przelicza ciężkie fragmenty i ich podpisy; zostawia klatki, których fragment się nie zmienił. */
function recompute() {
  const p = store.project, fps = p.fps || 30;
  projectSig = `${p.width}x${p.height}@${fps}|${settings.size}`;
  const cuts = new Set([0]);
  for (const tr of p.tracks) if (tr.kind === 'video') for (const c of tr.clips) {
    cuts.add(c.start); cuts.add(clipEnd(c));
    if (c.transitionIn?.duration > 0) cuts.add(c.start + c.transitionIn.duration);
  }
  const ts = [...cuts].sort((a, b) => a - b);
  const segs = [];
  for (let i = 0; i < ts.length - 1; i++) {
    const a = ts[i], b = ts[i + 1];
    if (b - a < 0.5 / fps) continue;
    if (frameCost(p, (a + b) / 2) < HEAVY) continue;
    const last = segs[segs.length - 1];
    if (last && Math.abs(last.to - a) < 1e-6) last.to = b; else segs.push({ from: a, to: b });
  }
  for (const s of segs) {
    s.f0 = Math.ceil(s.from * fps - 1e-6); s.f1 = Math.ceil(s.to * fps - 1e-6);
    // podpis: wszystko, co wpływa na obraz fragmentu (klipy wideo, które go dotykają – także poprzednie w przejściach)
    const parts = [projectSig];
    p.tracks.forEach((tr, ti) => {
      if (tr.kind !== 'video') return;
      for (const c of tr.clips) {
        if (clipEnd(c) < s.from - 1 || c.start > s.to) continue;
        parts.push(ti + ':' + (tr.hidden ? 'h' : '') + JSON.stringify(c, (k, v) => (k === 'audio' || k === 'name' || k === 'link' ? undefined : v)));
      }
    });
    s.sig = hash(parts.join('\n'));
  }
  segments = segs;
  // unieważnienie
  for (const [idx, f] of frames) {
    const s = segAt(idx);
    if (!s || s.sig !== f.sig) drop(idx);
  }
  emitState();
}
function segAt(idx) { for (const s of segments) if (idx >= s.f0 && idx < s.f1) return s; return null; }
function drop(idx) { const f = frames.get(idx); if (!f) return; f.bmp.close?.(); bytes -= f.bytes; frames.delete(idx); }

export function clearRenderCache() { for (const idx of [...frames.keys()]) drop(idx); emitState(); }

/** Klatka z cache dla czasu t (lub null). Wołane przez podgląd przy odtwarzaniu. */
export function cachedFrame(t, project = store.project) {
  if (!settings.enabled || project !== store.project || !frames.size) return null;
  const idx = Math.floor(t * (project.fps || 30) + 1e-6);
  const f = frames.get(idx);
  if (!f) return null;
  const s = segAt(idx);
  return s && s.sig === f.sig ? f.bmp : null;
}

// ───────── praca w tle ─────────
let timer = 0, busy = false, lastActivity = performance.now(), renderMod = null;
const touch = () => { lastActivity = performance.now(); };
function schedule(ms = 700) { clearTimeout(timer); if (settings.enabled) timer = setTimeout(work, ms); }

function nextTarget() {
  const fps = store.project.fps || 30, ph = Math.floor(store.playhead * fps);
  // najpierw fragmenty od głowicy w przód, potem reszta
  const order = [...segments].sort((a, b) => ((a.f1 <= ph) - (b.f1 <= ph)) || a.f0 - b.f0);
  for (const s of order) {
    const start = ph >= s.f0 && ph < s.f1 ? ph : s.f0;
    for (let i = start; i < s.f1; i++) if (!frames.has(i)) return { idx: i, seg: s };
    for (let i = s.f0; i < start; i++) if (!frames.has(i)) return { idx: i, seg: s };
  }
  return null;
}

let workCanvas = null;
async function work() {
  timer = 0;
  if (!settings.enabled || busy) return;
  // nie przeszkadzamy: odtwarzanie, przeciąganie, eksport, ukryte okno, świeża edycja
  const idle = performance.now() - lastActivity;
  renderMod ||= await import('./render.js');
  if (store.playing || document.hidden || idle < 600 || renderMod.exactBusy?.()) { schedule(800); return; }
  const fps = store.project.fps || 30;
  const capBytes = settings.mb * 1024 * 1024;
  busy = true;
  try {
    const t0 = performance.now();
    while (performance.now() - t0 < 40) { // porcja ~40 ms, potem oddajemy wątek interfejsowi
      if (bytes >= capBytes) { bus.emit('rcache:state', state()); return; }
      const tg = nextTarget();
      if (!tg) { emitState(); return; }
      const project = store.project;
      const t = (tg.idx + 0.5) / fps;
      const W = project.width, H = project.height;
      if (!workCanvas || workCanvas.width !== W || workCanvas.height !== H) workCanvas = new OffscreenCanvas(W, H);
      const cv = await renderMod.renderAt(t, { exact: true, canvas: workCanvas, project, cacheWork: true });
      if (project !== store.project || tg.seg.sig !== segAt(tg.idx)?.sig) break; // projekt zmienił się w trakcie
      const oh = Math.min(H, settings.size), ow = Math.max(2, Math.round(W * oh / H));
      const bmp = await createImageBitmap(cv, { resizeWidth: ow, resizeHeight: oh, resizeQuality: 'medium' });
      if (project !== store.project) { bmp.close(); break; }
      const b = ow * oh * 4;
      frames.set(tg.idx, { sig: tg.seg.sig, bmp, bytes: b }); bytes += b;
    }
    emitStateThrottled();
  } catch (e) {
    console.warn('[cache renderu]', e);
    schedule(3000); return;
  } finally { busy = false; }
  schedule(0);
}

// ───────── stan (oś czasu, menu) ─────────
export function state() {
  const fps = store.project.fps || 30;
  let heavy = 0, ready = 0;
  for (const s of segments) { heavy += s.f1 - s.f0; for (let i = s.f0; i < s.f1; i++) if (frames.has(i)) ready++; }
  return { enabled: settings.enabled, heavyFrames: heavy, readyFrames: ready, readySeconds: ready / fps, heavySeconds: heavy / fps, mb: Math.round(bytes / 1048576), budgetMb: settings.mb, size: settings.size, full: bytes >= settings.mb * 1048576 };
}
let stT = 0;
function emitState() { bus.emit('rcache:state', state()); }
function emitStateThrottled() { if (!stT) stT = setTimeout(() => { stT = 0; emitState(); }, 250); }

/** Odcinki do narysowania na linijce osi czasu: [{from, to, ready:boolean}] (sekundy). */
export function coverage() {
  const fps = store.project.fps || 30, out = [];
  if (!settings.enabled) return out;
  for (const s of segments) {
    let i = s.f0;
    while (i < s.f1) {
      const r = frames.has(i); let j = i + 1;
      while (j < s.f1 && frames.has(j) === r) j++;
      out.push({ from: i / fps, to: j / fps, ready: r }); i = j;
    }
  }
  return out;
}

export function getSettings() { return { ...settings }; }
export function setRenderCache(o = {}) {
  if ('enabled' in o) { settings.enabled = !!o.enabled; localStorage.setItem(LS.enabled, settings.enabled ? '1' : '0'); if (!settings.enabled) clearRenderCache(); }
  if (o.mb) { settings.mb = +o.mb; localStorage.setItem(LS.mb, String(settings.mb)); }
  if (o.size && o.size !== settings.size) { settings.size = +o.size; localStorage.setItem(LS.size, String(settings.size)); clearRenderCache(); }
  recompute(); touch(); schedule(200);
}

let inited = false;
export function initRenderCache() {
  if (inited) return; inited = true;
  let rT = 0;
  bus.on('project:changed', ({ reason } = {}) => {
    touch();
    if (reason === 'load') clearRenderCache();
    clearTimeout(rT); rT = setTimeout(() => { recompute(); schedule(); }, reason === 'live' ? 400 : 60);
  });
  bus.on('fonts:changed', () => { clearRenderCache(); schedule(); });
  bus.on('playback:state', ({ playing }) => { touch(); if (!playing) schedule(1200); });
  bus.on('playhead:changed', () => { if (!store.playing) { touch(); schedule(); } });
  for (const ev of ['pointerdown', 'keydown', 'wheel']) addEventListener(ev, touch, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  recompute(); schedule(1500);
  window.__rcache = { state, coverage, clear: clearRenderCache, settings: getSettings };
}
