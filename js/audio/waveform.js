// Kadr – szczyty fali dźwiękowej dla osi czasu (moduł E).
import { decodeMedia } from './mixer.js';

const cache = new Map(); // `${mediaId}@${sps}` -> Promise<Float32Array>

/**
 * Szczyty (max |próbka| ze wszystkich kanałów) w kubełkach po 1/samplesPerSecond s.
 * Wynik ma długość ceil(duration * samplesPerSecond), wartości 0..1. Pusta tablica, gdy brak dźwięku.
 */
export function getPeaks(mediaId, samplesPerSecond = 100) {
  const key = `${mediaId}@${samplesPerSecond}`;
  if (cache.has(key)) return cache.get(key);
  const p = decodeMedia(mediaId).then(buf => {
    if (!buf) { cache.delete(key); return new Float32Array(0); }
    const n = Math.max(1, Math.ceil(buf.duration * samplesPerSecond));
    const out = new Float32Array(n);
    const step = buf.sampleRate / samplesPerSecond;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const a = Math.floor(i * step), b = Math.min(d.length, Math.floor((i + 1) * step));
        let m = out[i];
        for (let k = a; k < b; k++) { const v = d[k]; if (v > m) m = v; else if (-v > m) m = -v; }
        out[i] = m;
      }
    }
    return out;
  });
  cache.set(key, p);
  return p;
}

/** Szczyt (liniowy, 0..1+) fragmentu źródła [inT, outT) w sekundach – np. do normalizacji. */
export async function getSourcePeak(mediaId, inT, outT) {
  const buf = await decodeMedia(mediaId);
  if (!buf) return 0;
  const a = Math.max(0, Math.floor(inT * buf.sampleRate)), b = Math.min(buf.length, Math.ceil(outT * buf.sampleRate));
  let m = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let k = a; k < b; k++) { const v = d[k]; if (v > m) m = v; else if (-v > m) m = -v; }
  }
  return m;
}

/** Usuwa wykresy fali dla pliku (np. po podmianie na przekodowaną wersję). */
export function forgetPeaks(mediaId) { for (const k of [...cache.keys()]) if (k.startsWith(mediaId + '@')) cache.delete(k); }
