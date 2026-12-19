// Proxy – lżejsze kopie ciężkich plików (np. 4K, HEVC) do płynnego podglądu i przewijania.
//  * Plik proxy: H.264 MP4 (mediabunny Conversion, WebCodecs; sprzętowo gdy się da), krótsza krawędź 540/720/1080 px,
//    klatka kluczowa co 0,5 s (szybkie przewijanie), bez dźwięku (mikser gra dźwięk z oryginału).
//  * Zapis: IndexedDB 'proxies' (klucz = media.id) {file, width, height, createdAt, sourceSize, sourceName}.
//  * Użycie: tylko podgląd (pula <video>, miniatury, pasek klatek) – przez mediaRegistry.previewUrl().
//    Eksport i dokładne klatki ZAWSZE czytają oryginał (mediaRegistry.file).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { mediaRegistry } from '../core/media.js';
import { idb } from '../core/db.js';

const MB_PATH = '../../vendor/mediabunny.min.mjs';
const LS = { enabled: 'kadr.proxy.enabled', size: 'kadr.proxy.size', auto: 'kadr.proxy.auto' };
export const PROXY_SIZES = [540, 720, 1080];
const HEAVY_BYTES = 1024 ** 3;
const HEAVY_SHORT_SIDE = 1440;

const recs = new Map();   // mediaId -> {file, url, width, height, createdAt, sourceSize, sourceName}
const jobs = new Map();   // mediaId -> {status:'queued'|'running', progress, conv, cancelled}
const codecs = new Map(); // mediaId -> kodek obrazu (z sondy) – do oceny „ciężkości”
const order = [];         // kolejka mediaId
let running = false;

// ───────────── ustawienia ─────────────
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* prywatny tryb */ } };
export const proxySettings = {
  get enabled() { return lsGet(LS.enabled, '1') === '1'; },
  get size() { const s = +lsGet(LS.size, 720); return PROXY_SIZES.includes(s) ? s : 720; },
  set size(v) { lsSet(LS.size, String(v)); },
  get auto() { return lsGet(LS.auto, '0') === '1'; },
  set auto(v) { lsSet(LS.auto, v ? '1' : '0'); },
};

const emit = (mediaId, extra = {}) => bus.emit('proxy:changed', { mediaId, ...extra });
const mediaById = id => store.project.media.find(m => m.id === id);

/** Proxy pasuje do bieżącego pliku (nie po podmianie/przekodowaniu oryginału). */
function valid(mediaId) {
  const r = recs.get(mediaId);
  if (!r) return false;
  const f = mediaRegistry.file(mediaId);
  if (!f) return false;
  return !r.sourceSize || r.sourceSize === f.size;
}
export const hasProxy = mediaId => valid(mediaId);
export const proxyInfo = mediaId => (valid(mediaId) ? recs.get(mediaId) : null);
export const proxyJob = mediaId => jobs.get(mediaId) || null;
/** Czy podgląd tego medium idzie teraz z proxy. */
export const usingProxy = mediaId => proxySettings.enabled && valid(mediaId);
/** Czy jakikolwiek plik projektu jest teraz odtwarzany z proxy. */
export const anyProxyInUse = () => proxySettings.enabled && store.project.media.some(m => valid(m.id));

function setRec(mediaId, rec) {
  const old = recs.get(mediaId);
  if (old?.url) URL.revokeObjectURL(old.url);
  if (rec) recs.set(mediaId, { ...rec, url: URL.createObjectURL(rec.file) }); else recs.delete(mediaId);
}

// Odświeża wszystko, co trzyma adres pliku podglądu (pula <video>, miniatury).
async function refreshPreview(mediaId) {
  const [fs, th] = await Promise.all([import('../engine/frameSource.js').catch(() => null), import('../ui/thumbs.js').catch(() => null)]);
  fs?.forgetPreview?.(mediaId);
  th?.forgetThumbs?.(mediaId);
  bus.emit('render:request');
}

export async function setProxyEnabled(on) {
  lsSet(LS.enabled, on ? '1' : '0');
  for (const id of recs.keys()) await refreshPreview(id);
  emit(null, { enabled: !!on });
}

// ───────────── ocena „ciężkości” ─────────────
async function probeCodec(m) {
  if (codecs.has(m.id)) return codecs.get(m.id);
  let codec = null;
  try {
    const MB = await import(MB_PATH);
    const input = new MB.Input({ source: new MB.BlobSource(mediaRegistry.file(m.id)), formats: MB.ALL_FORMATS });
    try { codec = (await input.getPrimaryVideoTrack())?.codec || null; } finally { input.dispose?.(); }
  } catch { /* nieczytelny plik – zajmie się tym okno przekodowania */ }
  codecs.set(m.id, codec);
  return codec;
}
/** Powód, dla którego plik warto zastąpić proxy (lub null). */
export async function heavyReason(m) {
  if (!m || m.kind !== 'video' || !mediaRegistry.file(m.id)) return null;
  if (Math.min(m.width || 0, m.height || 0) >= HEAVY_SHORT_SIDE) return `${m.width}×${m.height}`;
  if ((m.size || mediaRegistry.file(m.id).size) > HEAVY_BYTES) return 'plik ponad 1 GB';
  if (await probeCodec(m) === 'hevc') return 'HEVC';
  return null;
}
export async function heavyMediaWithoutProxy() {
  const out = [];
  for (const m of store.project.media) if (!valid(m.id) && !jobs.has(m.id) && await heavyReason(m)) out.push(m);
  return out;
}

// ───────────── kolejka ─────────────
/** Dodaje plik do kolejki tworzenia proxy. */
export function createProxy(mediaId, { size } = {}) {
  const m = mediaById(mediaId);
  if (!m || m.kind !== 'video' || !mediaRegistry.file(mediaId) || jobs.has(mediaId)) return false;
  jobs.set(mediaId, { status: 'queued', progress: 0, size: size || proxySettings.size, cancelled: false, conv: null });
  order.push(mediaId);
  emit(mediaId, { status: 'queued' });
  pump();
  return true;
}
export function cancelProxy(mediaId) {
  const j = jobs.get(mediaId);
  if (!j) return;
  j.cancelled = true;
  if (j.conv) j.conv.cancel().catch(() => {});
  if (j.status === 'queued') { order.splice(order.indexOf(mediaId), 1); jobs.delete(mediaId); emit(mediaId, { status: 'cancelled' }); }
}
export async function removeProxy(mediaId) {
  cancelProxy(mediaId);
  setRec(mediaId, null);
  try { await idb('proxies', 'readwrite', s => s.delete(mediaId)); } catch (e) { console.warn('[proxy] usuwanie', e); }
  await refreshPreview(mediaId);
  emit(mediaId, { status: 'removed' });
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (order.length) {
      const id = order.shift();
      const j = jobs.get(id);
      if (!j || j.cancelled) { jobs.delete(id); continue; }
      j.status = 'running'; emit(id, { status: 'running', progress: 0 });
      try {
        const rec = await generate(id, j);
        if (j.cancelled) throw Object.assign(new Error('anulowano'), { name: 'ConversionCanceledError' });
        await idb('proxies', 'readwrite', s => s.put(rec, id));
        setRec(id, rec);
        jobs.delete(id);
        if (proxySettings.enabled) await refreshPreview(id);
        emit(id, { status: 'done' });
      } catch (e) {
        jobs.delete(id);
        const canceled = e?.name === 'ConversionCanceledError' || j.cancelled;
        if (!canceled) console.warn('[proxy] nie udało się utworzyć proxy', e);
        emit(id, { status: canceled ? 'cancelled' : 'error', message: e?.message || String(e) });
      }
    }
  } finally { running = false; }
}

const even = v => Math.max(2, Math.round(v / 2) * 2);
function targetSize(m, short) {
  const w = m.width || 1920, hh = m.height || 1080;
  const s = Math.min(1, short / Math.min(w, hh));
  return { width: even(w * s), height: even(hh * s) };
}

async function generate(mediaId, job) {
  const MB = await import(MB_PATH);
  const m = mediaById(mediaId);
  const file = mediaRegistry.file(mediaId);
  if (!m || !file) throw new Error('brak pliku');
  const { width, height } = targetSize(m, job.size);
  let lastErr = null;
  // najpierw sprzętowo (NVDEC/NVENC), przy odmowie sterownika – bez wymuszania
  for (const hw of ['prefer-hardware', 'no-preference']) {
    if (job.cancelled) break;
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const target = new MB.BufferTarget();
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    try {
      const conv = await MB.Conversion.init({
        input, output, showWarnings: false,
        video: { codec: 'avc', width, height, fit: 'fill', forceTranscode: true, keyFrameInterval: 0.5, bitrate: MB.QUALITY_MEDIUM, hardwareAcceleration: hw },
        audio: { discard: true },
      });
      if (!conv.isValid) throw new Error('nie da się przekonwertować (' + conv.discardedTracks.map(d => d.reason).join(', ') + ')');
      job.conv = conv;
      conv.onProgress = p => { job.progress = p; emit(mediaId, { status: 'running', progress: p }); };
      if (job.cancelled) { await conv.cancel().catch(() => {}); break; }
      await conv.execute();
      const name = m.name.replace(/\.[^.]+$/, '') + `-proxy${Math.min(width, height)}p.mp4`;
      return {
        file: new File([target.buffer], name, { type: 'video/mp4' }), width, height,
        createdAt: Date.now(), sourceSize: file.size, sourceName: m.name,
      };
    } catch (e) {
      lastErr = e;
      if (e?.name === 'ConversionCanceledError' || job.cancelled) throw e;
      job.progress = 0; emit(mediaId, { status: 'running', progress: 0 });
    } finally { job.conv = null; input.dispose?.(); }
  }
  throw lastErr || Object.assign(new Error('anulowano'), { name: 'ConversionCanceledError' });
}

// ───────────── projekt: wczytanie i sprzątanie ─────────────
async function loadForProject(p) {
  const ids = (p.media || []).filter(m => m.kind === 'video').map(m => m.id);
  for (const id of ids) {
    if (recs.has(id)) continue;
    try {
      const rec = await idb('proxies', 'readonly', s => s.get(id));
      if (rec?.file && store.project === p) { setRec(id, rec); if (proxySettings.enabled) await refreshPreview(id); }
    } catch { /* brak bazy */ }
  }
  emit(null, { status: 'loaded' });
}

/** Usuwa z bazy proxy, których media nie używa już żaden projekt (wołane po usunięciu projektu). */
export async function pruneProxies(usedIds) {
  try {
    const keys = await idb('proxies', 'readonly', s => s.getAllKeys());
    const drop = (keys || []).filter(k => !usedIds.has(k));
    if (drop.length) await idb('proxies', 'readwrite', s => { for (const k of drop) s.delete(k); });
    for (const k of drop) setRec(k, null);
  } catch (e) { console.warn('[proxy] sprzątanie', e.message); }
}

// ───────────── start ─────────────
let inited = false;
export function initProxies({ suggest } = {}) {
  if (inited) return; inited = true;
  mediaRegistry.setPreviewResolver(id => (proxySettings.enabled && valid(id) ? recs.get(id).url : null));
  bus.on('project:changed', ({ reason }) => { if (reason === 'load') loadForProject(store.project); });
  bus.on('media:added', async ({ media }) => {
    const why = await heavyReason(media);
    if (!why) return;
    if (proxySettings.auto) createProxy(media.id);
    else suggest?.(media, why);
  });
  loadForProject(store.project);
  window.__kadrProxy = { recs, jobs, createProxy, removeProxy, usingProxy, setProxyEnabled, proxySettings };
}
