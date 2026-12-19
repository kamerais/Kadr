// Kadr – usuwanie tła bez green screena (OPCJONALNE, domyślnie wyłączone).
// Maska postaci liczona lokalnie modelem segmentacji (transformers.js w Web Workerze, WebGPU na karcie graficznej).
// Bez API i bez tokenów: model pobiera się raz z huggingface.co i zostaje w pamięci przeglądarki.
//
// clip.bgRemove = {enabled, model:'portrait'|'general', mode:'transparent'|'blur'|'color', color:'#rrggbb', threshold, softness, grow}
// matteFor(project, clip, frame, srcT, mode) → obiekt maski dla kompozytora (applyMatte) albo null.
// Tryb testowy bez modelu: ?bgMock=1 albo window.__kadrBgMock = true (prosta elipsa + jasność – tylko do testów).
import { bus } from '../core/bus.js';

export const BG_MODELS = {
  portrait: { id: 'Xenova/modnet', label: 'Szybki – ludzie (MODNet)', size: 512, mb: 25,
    note: 'Dobry dla 1–2 osób na w miarę spokojnym tle. Włosy wychodzą miękko, przedmioty trzymane w ręku czasem znikają. Na RTX 4070 zwykle płynnie w podglądzie.' },
  general: { id: 'onnx-community/BiRefNet_lite-ONNX', label: 'Dokładny – dowolne obiekty (BiRefNet lite)', size: 1024, mb: 115,
    note: 'Ostrzejsze krawędzie, działa też na przedmiotach i zwierzętach. Wolniejszy (kilka klatek/s) – podgląd może się spóźniać, eksport trwa dłużej.' },
};
export const DEFAULT_BG = () => ({ enabled: false, model: 'portrait', mode: 'transparent', color: '#101114', threshold: 0.5, softness: 0.1, grow: 0 });

export const mockEnabled = () => !!(globalThis.__kadrBgMock || /[?&]bgMock=1/.test(globalThis.location?.search || ''));

const CACHE_MAX = 300;
const cache = new Map();      // key -> {bitmap, w, h}
const pending = new Map();    // key -> Promise
export const status = { phase: 'idle', progress: 0, device: null, error: null, ms: 0 };
const setStatus = s => { Object.assign(status, s); bus.emit('bg:status', { ...status }); };

let worker = null, seq = 0;
const waiters = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./bg.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'status') { setStatus({ phase: data.phase, progress: data.progress ?? status.progress, device: data.device ?? status.device, error: null }); return; }
    const w = waiters.get(data.id); if (!w) return;
    waiters.delete(data.id);
    if (data.type === 'error') { setStatus({ phase: 'error', error: data.message }); w.reject(new Error(data.message)); }
    else { if (data.ms) setStatus({ phase: 'ready', ms: data.ms, device: data.device }); w.resolve(data); }
  };
  worker.onerror = e => { setStatus({ phase: 'error', error: e.message || 'błąd wątku' }); for (const w of waiters.values()) w.reject(new Error('wątek usuwania tła przerwany')); waiters.clear(); worker = null; };
  return worker;
}
function call(msg, transfer = []) {
  const id = ++seq;
  return new Promise((resolve, reject) => { waiters.set(id, { resolve, reject }); getWorker().postMessage({ ...msg, id }, transfer); });
}

/** Wczytuje model (pobranie przy pierwszym użyciu). */
export async function preloadModel(model = 'portrait') {
  if (mockEnabled()) { setStatus({ phase: 'ready', device: 'mock' }); return; }
  setStatus({ phase: 'loading', error: null });
  await call({ type: 'load', model: BG_MODELS[model]?.id || BG_MODELS.portrait.id });
}

function remember(key, v) {
  cache.set(key, v);
  if (cache.size > CACHE_MAX) { const k = cache.keys().next().value; cache.get(k)?.bitmap?.close?.(); cache.delete(k); }
}

/** Maska z obrazu (ImageBitmap w rozmiarze wejścia modelu). */
async function computeMask(bitmap, modelKey) {
  if (mockEnabled()) return mockMask(bitmap);
  const r = await call({ type: 'segment', model: BG_MODELS[modelKey]?.id || BG_MODELS.portrait.id, bitmap }, [bitmap]);
  return r.mask;
}
function mockMask(bitmap) {
  const w = bitmap.width, h = bitmap.height;
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  const g = x.createRadialGradient(w / 2, h * 0.55, h * 0.18, w / 2, h * 0.55, h * 0.42);
  g.addColorStop(0, '#fff'); g.addColorStop(1, '#000');
  x.fillStyle = g; x.beginPath(); x.ellipse(w / 2, h * 0.55, w * 0.22, h * 0.45, 0, 0, Math.PI * 2); x.fill();
  bitmap.close?.();
  return createImageBitmap(c);
}

const hexRgb = hex => { const n = parseInt(String(hex || '#000000').slice(1), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const frameKey = (clip, srcT, model) => `${clip.mediaId}|${model}|${Math.round(srcT * 30)}`;

function toMatte(entry, key, o) {
  return {
    image: entry.bitmap, width: entry.w, height: entry.h, key: 'bgm|' + key, static: true,
    mode: o.mode || 'transparent', color: hexRgb(o.color), threshold: o.threshold ?? 0.5, softness: o.softness ?? 0.1, grow: o.grow ?? 0,
  };
}
/** Najbliższa gotowa maska tego samego pliku (podczas odtwarzania, zanim policzy się bieżąca). */
function nearest(clip, srcT, model, maxFrames = 15) {
  const f0 = Math.round(srcT * 30);
  for (let d = 1; d <= maxFrames; d++) for (const s of [-1, 1]) {
    const k = `${clip.mediaId}|${model}|${f0 + s * d}`;
    const e = cache.get(k); if (e) return { e, k };
  }
  return null;
}

let playInflight = false;
/**
 * @param frame {image, width, height} – klatka źródła (HTMLVideoElement / VideoFrame / ImageBitmap)
 * @param mode 'play' | 'seek' | 'exact'
 */
export async function matteFor(clip, frame, srcT, mode) {
  const o = { ...DEFAULT_BG(), ...(clip.bgRemove || {}) };
  if (!o.enabled || !frame?.image) return null;
  const model = BG_MODELS[o.model] ? o.model : 'portrait';
  const key = frameKey(clip, srcT, model);
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return toMatte(hit, key, o); }
  const size = BG_MODELS[model].size;
  const k = Math.min(1, size / Math.max(frame.width, frame.height));
  const w = Math.max(16, Math.round(frame.width * k)), h = Math.max(16, Math.round(frame.height * k));
  const run = () => {
    if (pending.has(key)) return pending.get(key);
    const p = (async () => {
      const bmp = await createImageBitmap(frame.image, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' });
      const mask = await computeMask(bmp, model);
      const entry = { bitmap: mask, w: mask.width, h: mask.height };
      remember(key, entry);
      return entry;
    })().finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  };
  if (mode === 'play') {
    // nie blokuj odtwarzania: jedna maska naraz, w tym czasie najbliższa gotowa
    if (!playInflight) {
      playInflight = true;
      run().then(() => bus.emit('render:request')).catch(() => {}).finally(() => { playInflight = false; });
    }
    const n = nearest(clip, srcT, model);
    return n ? toMatte(n.e, n.k, o) : null;
  }
  try {
    const entry = await run();
    return toMatte(entry, key, o);
  } catch (e) {
    console.warn('[bg] maska niedostępna', e?.message || e);
    if (mode === 'exact') throw new Error('Usuwanie tła: ' + (e?.message || e));
    return null;
  }
}

/** Czy któryś klip projektu ma włączone usuwanie tła (np. ostrzeżenie o czasie eksportu). */
export const anyBgRemove = p => p.tracks.some(t => t.clips.some(c => c.bgRemove?.enabled));
export function forgetMasks() { for (const e of cache.values()) e.bitmap?.close?.(); cache.clear(); }
