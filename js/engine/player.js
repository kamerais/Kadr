// Odtwarzacz: pętla rAF, zegar z miksera audio (lub performance.now()), przerysowania po zmianach w pauzie.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { projectDuration } from '../core/model.js';
import { setPreviewCanvas, renderPreview } from './render.js';
import { loadRegistries } from './compositor.js';
import { prepareForPlayback, stopPlayback, pruneMedia } from './frameSource.js';

let mixer = null;
async function loadMixer() {
  try { const m = await import('../audio/mixer.js'); mixer = m.mixer || null; }
  catch (e) { mixer = null; console.warn('[engine] brak ../audio/mixer.js – zegar z performance.now()', e?.message); }
}
const safe = (fn, fb) => { try { return fn(); } catch (e) { console.warn('[engine] mixer:', e); return fb; } };

let playing = false;
let loop = false;
let clock = null;      // {t0, p0, useMixer}
let rafId = 0;
let lastFrameIdx = -1;
let playSession = 0;
const stats = { frames: 0, dropped: 0, since: 0 };

const fpsOf = () => store.project.fps || 30;
const endOf = () => projectDuration(store.project);

function now() {
  if (clock?.useMixer && mixer) {
    const t = safe(() => mixer.now(), NaN);
    if (Number.isFinite(t) && safe(() => mixer.isRunning?.() ?? true, true)) return t;
  }
  return clock ? clock.t0 + (performance.now() - clock.p0) / 1000 : store.playhead;
}

async function startClock(t) {
  clock = { t0: t, p0: performance.now(), useMixer: false };
  if (mixer?.play) {
    try { await mixer.play(t); clock.useMixer = true; } catch (e) { console.warn('[engine] mixer.play nie powiódł się', e); }
  }
  clock.p0 = performance.now();
}
function stopClock() {
  if (clock?.useMixer || mixer) safe(() => mixer?.stop?.());
  clock = null;
}

function emitStats(force) {
  const n = performance.now();
  if (!stats.since) stats.since = n;
  const dt = n - stats.since;
  if (dt >= 500 || force) {
    bus.emit('engine:stats', { fps: dt > 0 ? Math.round(stats.frames * 1000 / dt * 10) / 10 : 0, dropped: stats.dropped });
    stats.frames = 0; stats.since = n;
  }
}

let rendering = false;
function tick() {
  if (!playing) return;
  rafId = requestAnimationFrame(tick);
  const end = endOf();
  let t = now();
  if (t >= end) {
    if (loop && end > 0) { seek(0); return; }
    store.setPlayhead(end);
    pause();
    return;
  }
  store.setPlayhead(t);
  const fps = fpsOf();
  const idx = Math.floor(t * fps + 1e-6);
  if (idx === lastFrameIdx) return; // ta sama klatka projektu – nie renderujemy ponownie
  if (rendering) return;            // poprzedni render jeszcze trwa (liczy się jako zgubiona klatka przy następnym)
  if (lastFrameIdx >= 0 && idx > lastFrameIdx + 1) stats.dropped += idx - lastFrameIdx - 1;
  lastFrameIdx = idx;
  rendering = true;
  renderPreview(t, { playing: true })
    .then(ok => { if (ok) stats.frames++; })
    .catch(e => console.error('[engine] render', e))
    .finally(() => { rendering = false; emitStats(); });
}

// ───────── render w pauzie (zlewany przez rAF) ─────────
let pendingRaf = 0;
function requestRender() {
  if (playing || pendingRaf) return;
  pendingRaf = requestAnimationFrame(() => {
    pendingRaf = 0;
    if (playing) return;
    renderPreview(store.playhead, { playing: false }).catch(e => console.error('[engine] render', e));
  });
}

export async function play() {
  if (playing) return;
  let t = store.playhead;
  const end = endOf();
  if (end <= 0) return;
  if (t >= end - 0.5 / fpsOf()) t = 0;
  playing = true; store.playing = true;
  const session = ++playSession;
  store.setPlayhead(t);
  await prepareForPlayback(store.project, t);
  if (!playing || session !== playSession) return;
  await startClock(t);
  if (!playing || session !== playSession) { stopClock(); return; }
  // zdarzenie po starcie zegara – mixer ma już właściwą pozycję
  bus.emit('playback:state', { playing: true });
  lastFrameIdx = -1; stats.dropped = 0; stats.frames = 0; stats.since = performance.now();
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}

export function pause() {
  if (!playing) return;
  playing = false; store.playing = false; playSession++;
  cancelAnimationFrame(rafId); rafId = 0;
  stopClock();
  stopPlayback();
  emitStats(true);
  bus.emit('playback:state', { playing: false });
  // dokładna klatka w miejscu zatrzymania
  const fps = fpsOf();
  store.setPlayhead(Math.round(store.playhead * fps) / fps);
  requestRender();
}

export function seek(t) {
  const end = endOf();
  t = Math.max(0, Math.min(Number.isFinite(t) ? t : 0, end > 0 ? end : 0));
  if (!playing) { store.setPlayhead(t); return; }
  // w trakcie odtwarzania: przestaw zegar, audio i elementy wideo
  const session = ++playSession;
  cancelAnimationFrame(rafId);
  stopClock();
  store.setPlayhead(t);
  (async () => {
    await prepareForPlayback(store.project, t);
    if (!playing || session !== playSession) return;
    await startClock(t);
    if (!playing || session !== playSession) { stopClock(); return; }
    lastFrameIdx = -1;
    rafId = requestAnimationFrame(tick);
  })();
}

export const player = {
  play, pause, seek,
  toggle() { playing ? pause() : play(); },
  stepFrames(n) {
    if (playing) pause();
    const fps = fpsOf();
    const idx = Math.round(store.playhead * fps) + (n | 0);
    seek(idx / fps);
  },
  isPlaying: () => playing,
  setLoop(v) { loop = !!v; },
  getLoop: () => loop,
  requestRender,
};

/** Inicjalizacja silnika podglądu na danym <canvas>. */
export async function initEngine(canvas) {
  await Promise.all([loadMixer(), loadRegistries()]);
  setPreviewCanvas(canvas);
  bus.on('project:changed', ({ reason } = {}) => {
    if (reason === 'load') pruneMedia(store.project);
    requestRender();
  });
  bus.on('playhead:changed', () => { if (!playing) requestRender(); });
  bus.on('render:request', () => { if (playing) { lastFrameIdx = -1; } else requestRender(); });
  bus.on('media:added', () => requestRender());
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) pause(); });
  window.__player = player;
  requestRender();
  return player;
}
