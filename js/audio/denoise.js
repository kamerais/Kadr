// Kadr – odszumianie mowy klipu (OPCJONALNE, domyślnie wyłączone: clip.audio.denoise = {enabled, strength}).
// Liczone raz w Web Workerze dla pary (plik, siła) i trzymane w pamięci; do tego czasu mikser gra oryginał.
// Zdarzenie: 'audio:denoise' {mediaId, strength, progress (0..1), done, error}.
import { bus } from '../core/bus.js';

export const DENOISE_DEFAULTS = () => ({ enabled: false, strength: 0.6 });
const cache = new Map();    // key -> {buffer|null, promise, progress}
const keyOf = (mediaId, strength) => `${mediaId}:${(+strength).toFixed(2)}`;
let worker = null, seq = 0;
const jobs = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./denoise.worker.js', import.meta.url));
  worker.onmessage = e => {
    const j = jobs.get(e.data.id); if (!j) return;
    if (e.data.progress != null) j.onProgress(e.data.progress);
    if (e.data.done) { jobs.delete(e.data.id); j.resolve(e.data.channels); }
    if (e.data.error) { jobs.delete(e.data.id); j.reject(new Error(e.data.error)); }
  };
  return worker;
}

/** Odszumiony bufor, jeśli gotowy (bez czekania). */
export function getDenoised(mediaId, strength) { return cache.get(keyOf(mediaId, strength))?.buffer || null; }
export function denoiseProgress(mediaId, strength) { const e = cache.get(keyOf(mediaId, strength)); return e ? (e.buffer ? 1 : e.progress) : null; }

/** Startuje (lub zwraca trwające) odszumianie bufora. → Promise<AudioBuffer|null> */
export function ensureDenoised(mediaId, strength, srcBuffer) {
  const key = keyOf(mediaId, strength);
  let e = cache.get(key);
  if (e) return e.promise;
  e = { buffer: null, progress: 0, promise: null };
  cache.set(key, e);
  const s = +(+strength).toFixed(2);
  e.promise = new Promise((resolve, reject) => {
    const id = ++seq;
    const channels = [...Array(srcBuffer.numberOfChannels)].map((_, c) => srcBuffer.getChannelData(c).slice());
    jobs.set(id, {
      resolve, reject,
      onProgress: p => { e.progress = p; bus.emit('audio:denoise', { mediaId, strength: s, progress: p }); },
    });
    getWorker().postMessage({ id, channels, strength: s }, channels.map(c => c.buffer));
  }).then(chs => {
    const out = new AudioBuffer({ length: srcBuffer.length, numberOfChannels: chs.length, sampleRate: srcBuffer.sampleRate });
    chs.forEach((d, c) => out.copyToChannel(d, c));
    e.buffer = out; e.progress = 1;
    bus.emit('audio:denoise', { mediaId, strength: s, progress: 1, done: true });
    return out;
  }).catch(err => {
    console.warn('[denoise] błąd odszumiania', mediaId, err?.message || err);
    cache.delete(key);
    bus.emit('audio:denoise', { mediaId, strength: s, error: String(err?.message || err) });
    return null;
  });
  return e.promise;
}

/** Zwolnij pamięć odszumionych wersji pliku (np. po podmianie). */
export function forgetDenoised(mediaId) { for (const k of [...cache.keys()]) if (k.startsWith(mediaId + ':')) cache.delete(k); }
