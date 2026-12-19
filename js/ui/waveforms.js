// Szczyty fali dźwiękowej dla osi czasu. Najpierw getPeaks z modułu audio (../audio/waveform.js),
// a gdy go brak – własne dekodowanie (decodeAudioData) jako zapas.
import { mediaRegistry } from '../core/media.js';
import { tryImport } from './util.js';

export const PEAKS_PER_SEC = 100;
const cache = new Map(); // mediaId -> {peaks: Float32Array|null, pending}
const listeners = new Set();
export const onPeaks = fn => (listeners.add(fn), () => listeners.delete(fn));

let ctx;
async function fallbackPeaks(mediaId, sps) {
  const file = mediaRegistry.file(mediaId); if (!file) return null;
  ctx ||= new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  const n = Math.ceil(buf.duration * sps), out = new Float32Array(n);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const per = buf.sampleRate / sps;
  for (let i = 0; i < n; i++) {
    let m = 0; const a = Math.floor(i * per), b = Math.min(buf.length, Math.floor((i + 1) * per));
    for (const ch of chans) for (let j = a; j < b; j += 2) { const v = Math.abs(ch[j]); if (v > m) m = v; }
    out[i] = m;
  }
  return out;
}

/** Zwraca Float32Array (0..1, PEAKS_PER_SEC wartości na sekundę źródła) lub null (ładowanie w tle). */
export function peaksFor(mediaId) {
  const c = cache.get(mediaId);
  if (c) return c.peaks;
  if (!mediaRegistry.file(mediaId)) return null;
  const entry = { peaks: null };
  cache.set(mediaId, entry);
  (async () => {
    let peaks = null;
    try {
      const mod = await tryImport('../audio/waveform.js');
      if (mod?.getPeaks) peaks = await mod.getPeaks(mediaId, PEAKS_PER_SEC);
    } catch (e) { console.warn('[Kadr UI] getPeaks:', e.message); }
    if (!peaks) { try { peaks = await fallbackPeaks(mediaId, PEAKS_PER_SEC); } catch (e) { console.warn('[Kadr UI] fala:', e.message); } }
    if (peaks) {
      // normalizacja do 0..1 (moduł audio może zwracać inną skalę)
      let mx = 0; for (let i = 0; i < peaks.length; i++) mx = Math.max(mx, Math.abs(peaks[i]));
      if (mx > 1) peaks = peaks.map(v => Math.abs(v) / mx);
    }
    entry.peaks = peaks || new Float32Array(0);
    listeners.forEach(f => f());
  })();
  return null;
}
