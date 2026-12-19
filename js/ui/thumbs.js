// Miniatury mediów: plakat (dla biblioteki) i pasek klatek (dla klipów na osi czasu).
// Generowane w tle przez ukryty <video> + seek + canvas; kolejka po jednym zadaniu naraz.
import { mediaRegistry } from '../core/media.js';
import { store } from '../core/store.js';

const posters = new Map();   // mediaId -> Promise<canvas|null>
const strips = new Map();    // mediaId -> {step, frames: (ImageBitmap|canvas)[], done}
const listeners = new Set();
export const onThumbs = fn => (listeners.add(fn), () => listeners.delete(fn));
const notify = () => listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } });

const TW = 160, TH = 90;
let queue = Promise.resolve();
const enqueue = job => (queue = queue.then(job, job));

function frameToCanvas(src, sw, sh) {
  const c = document.createElement('canvas'); c.width = TW; c.height = TH;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, TW, TH);
  const s = Math.max(TW / sw, TH / sh);
  g.drawImage(src, (TW - sw * s) / 2, (TH - sh * s) / 2, sw * s, sh * s);
  return c;
}

function seek(v, t) {
  return new Promise(res => {
    const done = () => { v.removeEventListener('seeked', done); clearTimeout(to); res(); };
    const to = setTimeout(done, 1500);
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}
function loadVideo(url) {
  return new Promise((res) => {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    v.onloadeddata = () => res(v); v.onerror = () => res(null);
    setTimeout(() => res(v.readyState >= 2 ? v : null), 8000);
    v.src = url;
  });
}

/** Plakat (canvas 160×90) lub null; dla audio null. */
export function getPoster(media) {
  if (!media) return Promise.resolve(null);
  if (posters.has(media.id)) return posters.get(media.id);
  const url = mediaRegistry.previewUrl(media.id); // proxy, jeśli jest – szybciej
  if (!url || media.kind === 'audio') return Promise.resolve(null);
  const p = enqueue(async () => {
    if (media.kind === 'image') {
      const im = new Image(); im.src = url;
      try { await im.decode(); return frameToCanvas(im, im.naturalWidth, im.naturalHeight); } catch { return null; }
    }
    const v = await loadVideo(url); if (!v) return null;
    await seek(v, Math.min(1, (media.duration || 2) * 0.15));
    const c = frameToCanvas(v, v.videoWidth, v.videoHeight);
    v.removeAttribute('src'); v.load();
    return c;
  });
  posters.set(media.id, p);
  return p;
}

/** Pasek klatek: {step, frames[]} (może być częściowy – generowanie trwa); null gdy niedostępny. */
export function getStrip(mediaId) {
  const s = strips.get(mediaId);
  if (s) return s;
  const media = store.project.media.find(m => m.id === mediaId);
  const url = mediaRegistry.previewUrl(mediaId);
  if (!media || !url || media.kind === 'audio') return null;
  const st = { step: 1, frames: [], done: false };
  strips.set(mediaId, st);
  if (media.kind === 'image') {
    getPoster(media).then(c => { if (c) { st.frames = [c]; st.step = 1e9; } st.done = true; notify(); });
    return st;
  }
  const dur = media.duration || 1;
  st.step = Math.max(0.5, dur / 150);
  enqueue(async () => {
    const v = await loadVideo(url); if (!v) { st.done = true; return; }
    let last = performance.now();
    for (let t = 0; t < dur; t += st.step) {
      await seek(v, Math.min(dur - 0.05, t + 0.02));
      const c = frameToCanvas(v, v.videoWidth, v.videoHeight);
      st.frames.push(typeof createImageBitmap === 'function' ? await createImageBitmap(c) : c);
      if (performance.now() - last > 250) { last = performance.now(); notify(); }
    }
    v.removeAttribute('src'); v.load();
    st.done = true; notify();
  });
  return st;
}
/** Klatka paska najbliższa czasowi źródła t. */
export function stripFrameAt(st, t) {
  if (!st || !st.frames.length) return null;
  const i = Math.max(0, Math.round(t / st.step));
  if (i >= st.frames.length) return st.done ? st.frames[st.frames.length - 1] : null;
  return st.frames[i];
}
export function forgetThumbs(mediaId) { posters.delete(mediaId); strips.delete(mediaId); }
