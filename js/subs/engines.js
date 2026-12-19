// Kadr – silniki rozpoznawania mowy dla napisów.
//  • whisper-turbo – lokalnie (Whisper large-v3 turbo z czasami słów, WebGPU na karcie graficznej; zapas: procesor)
//  • elevenlabs    – w chmurze (ElevenLabs Scribe; wysyła dźwięk do ElevenLabs, wymaga klucza API)
//  • mock          – testowy (bez modelu), włączany przez ?subsMock=1 albo window.__kadrSubsMock = true
// Wynik: słowa z czasami na osi projektu [{w, s, e}].
import { store } from '../core/store.js';
import { decodeMedia, buildGraph } from '../audio/mixer.js';

export const ENGINES = [
  { id: 'whisper-turbo', label: 'Whisper large-v3 turbo (lokalnie, GPU)', model: 'onnx-community/whisper-large-v3-turbo_timestamped', local: true,
    note: 'Działa na Twoim komputerze (karta graficzna przez WebGPU). Przy pierwszym użyciu pobiera model (ok. 1,5 GB) – potem działa bez internetu.' },
  { id: 'elevenlabs', label: 'ElevenLabs Scribe v2 (chmura, najdokładniejszy)', model: 'scribe_v2', local: false,
    note: 'Bardzo dobra jakość po polsku. Dźwięk jest wysyłany do ElevenLabs; płatne wg Twojego planu, wymaga klucza API.' },
];
export const LANGUAGES = [
  ['pl', 'Polski'], ['en', 'Angielski'], ['de', 'Niemiecki'], ['uk', 'Ukraiński'], ['es', 'Hiszpański'], ['fr', 'Francuski'], ['it', 'Włoski'], ['cs', 'Czeski'], ['ru', 'Rosyjski'],
];
export const KEY_STORAGE = 'kadr.subs.elevenlabsKey';
export const mockEnabled = () => !!(globalThis.__kadrSubsMock || /[?&]subsMock=1/.test(location.search));

const SR = 16000;
const abortErr = () => new DOMException('Przerwano', 'AbortError');

// ───────────────────────── dźwięk ─────────────────────────
/** Ścieżki, które mają dźwięk (do wyboru „ścieżki z mową”). */
export function audibleTracks(p = store.project) {
  return p.tracks.filter(t => t.clips.some(c => c.type === 'media' && c.mediaId && !(t.kind === 'video' && c.audio?.detached) && p.media.find(m => m.id === c.mediaId && m.kind !== 'image' && m.hasAudio !== false)));
}

/** Miks wybranych ścieżek w zakresie [from, to) → mono 16 kHz Float32Array (bez limitera, z głośnością klipów). */
export async function renderSpeechAudio(from, to, trackIds) {
  const project = JSON.parse(JSON.stringify(store.project));
  for (const t of project.tracks) if (trackIds && !trackIds.includes(t.id)) t.muted = true;
  const ids = new Set(); for (const t of project.tracks) if (!t.muted) for (const c of t.clips) if (c.mediaId) ids.add(c.mediaId);
  await Promise.all([...ids].map(id => decodeMedia(id)));
  const length = Math.max(1, Math.ceil((to - from) * SR));
  const off = new OfflineAudioContext({ numberOfChannels: 1, length, sampleRate: SR });
  buildGraph(off, project, from, to, 0, off.destination);
  const buf = await off.startRendering();
  const data = buf.getChannelData(0);
  // normalizacja szczytowa (cichy materiał rozpoznaje się gorzej)
  let peak = 0; for (let i = 0; i < data.length; i += 4) peak = Math.max(peak, Math.abs(data[i]));
  if (peak > 1e-4 && peak < 0.5) { const g = 0.7 / peak; for (let i = 0; i < data.length; i++) data[i] *= g; }
  return data;
}

/**
 * Dzieli dźwięk na kawałki ≤ 29 s, tnąc w najcichszym miejscu (żeby nie przeciąć słowa).
 * Kawałki prawie ciche są pomijane – Whisper potrafi „dopowiadać” zdania w ciszy.
 */
export function splitChunks(data, maxS = 29, minS = 14) {
  const win = SR / 10; // 100 ms
  const rms = new Float32Array(Math.ceil(data.length / win));
  for (let k = 0; k < rms.length; k++) {
    let s = 0; const a = k * win, b = Math.min(data.length, a + win);
    for (let i = a; i < b; i++) s += data[i] * data[i];
    rms[k] = Math.sqrt(s / Math.max(1, b - a));
  }
  const chunks = [];
  let start = 0;
  while (start < rms.length) {
    let end = Math.min(rms.length, start + maxS * 10);
    if (end < rms.length) {
      let best = end, bv = Infinity;
      for (let k = start + minS * 10; k < end; k++) { const v = rms[k] + 0.5 * (rms[k - 1] || 0) + 0.5 * (rms[k + 1] || 0); if (v < bv) { bv = v; best = k; } }
      end = best;
    }
    let energy = 0; for (let k = start; k < end; k++) energy = Math.max(energy, rms[k]);
    if (energy > 0.01) chunks.push({ offset: start / 10, data: data.subarray(start * win, Math.min(data.length, end * win)) });
    start = end;
  }
  return chunks;
}

/** Słowa z modelu → czyste słowa (interpunkcja dołączona do poprzedniego słowa, bez pustych). */
export function cleanWords(raw) {
  const out = [];
  for (const r of raw) {
    const t = String(r.w ?? r.text ?? '').trim();
    if (!t || !isFinite(r.s)) continue;
    const e = isFinite(r.e) && r.e > r.s ? r.e : r.s + 0.2;
    if (/^[.,!?…:;)\]»”"'-]+$/.test(t) && out.length) { out[out.length - 1].w += t; out[out.length - 1].e = Math.max(out[out.length - 1].e, e); continue; }
    if (/^\[.*\]$|^\(.*\)$/.test(t)) continue; // [muzyka], (śmiech)
    out.push({ w: t, s: r.s, e });
  }
  // usuń pętle powtórzeń (te same 1–3 słowa > 4 razy z rzędu – typowa halucynacja)
  for (let n = 1; n <= 3; n++) {
    for (let i = 0; i + n * 5 <= out.length; i++) {
      const key = j => out.slice(j, j + n).map(x => x.w.toLowerCase()).join(' ');
      const k0 = key(i); let r = 1;
      while (key(i + r * n) === k0 && i + (r + 1) * n <= out.length) r++;
      if (r > 4) out.splice(i + n, (r - 1) * n);
    }
  }
  return out;
}

// ───────────────────────── Whisper (lokalnie) ─────────────────────────
let worker = null, seq = 0;
const waiting = new Map();
let progressFn = null;
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./whisper.worker.js', import.meta.url), { type: 'module', name: 'kadr-whisper' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress' || data.type === 'loaded') { progressFn?.(data); return; }
    const w = waiting.get(data.id); if (!w) return;
    waiting.delete(data.id);
    data.type === 'error' ? w.rej(new Error(data.message)) : w.res(data);
  };
  worker.onerror = e => { for (const w of waiting.values()) w.rej(new Error(e.message || 'Błąd wątku rozpoznawania mowy')); waiting.clear(); worker = null; };
  return worker;
}
function call(msg, transfer = []) {
  const id = ++seq;
  return new Promise((res, rej) => { waiting.set(id, { res, rej }); getWorker().postMessage({ ...msg, id }, transfer); });
}
/** Zatrzymuje wątek (przerwanie w trakcie). Model zostaje w pamięci podręcznej przeglądarki. */
export function killWorker() { if (worker) { worker.terminate(); worker = null; for (const w of waiting.values()) w.rej(abortErr()); waiting.clear(); } }

async function whisperTranscribe(data, from, { engine, language, onProgress, signal }) {
  const onAbort = () => killWorker();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    progressFn = m => {
      if (m.type === 'loaded') onProgress?.({ phase: 'model-ready', device: m.device });
      else if (m.phase === 'download') onProgress?.({ phase: 'download', progress: m.progress, loaded: m.loaded, total: m.total });
      else if (m.phase === 'init') onProgress?.({ phase: 'init' });
      else if (m.phase === 'fallback') onProgress?.({ phase: 'fallback' });
    };
    onProgress?.({ phase: 'load' });
    const { device } = await call({ type: 'load', model: engine.model, prefer: 'webgpu' });
    if (signal?.aborted) throw abortErr();
    const chunks = splitChunks(data);
    const words = [];
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) throw abortErr();
      onProgress?.({ phase: 'transcribe', progress: i / chunks.length, chunk: i + 1, chunks: chunks.length, device });
      const audio = chunks[i].data.slice(); // kopia – przekazujemy bufor do wątku
      const r = await call({ type: 'run', audio, language }, [audio.buffer]);
      for (const w of r.words) words.push({ w: w.text, s: from + chunks[i].offset + (w.s ?? 0), e: from + chunks[i].offset + (w.e ?? w.s ?? 0) });
      onProgress?.({ phase: 'transcribe', progress: (i + 1) / chunks.length, chunk: i + 1, chunks: chunks.length, device, partial: cleanWords(words) });
    }
    return cleanWords(words);
  } finally { signal?.removeEventListener('abort', onAbort); progressFn = null; }
}

// ───────────────────────── ElevenLabs (chmura) ─────────────────────────
function wavBlob(data) {
  const n = data.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}
async function elevenTranscribe(data, from, { engine, language, onProgress, signal }) {
  const key = localStorage.getItem(KEY_STORAGE) || '';
  if (!key) throw new Error('Brak klucza API ElevenLabs – wpisz go w panelu Napisy.');
  onProgress?.({ phase: 'upload' });
  const fd = new FormData();
  fd.append('model_id', engine.model);
  if (language) fd.append('language_code', language);
  fd.append('timestamps_granularity', 'word');
  fd.append('tag_audio_events', 'false');
  fd.append('file', wavBlob(data), 'kadr-mowa.wav');
  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: fd, signal });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j?.detail?.message || j?.detail?.status || (typeof j?.detail === 'string' ? j.detail : msg); } catch { /* bez treści */ }
    throw new Error(res.status === 401 ? 'Nieprawidłowy klucz API ElevenLabs.' : `ElevenLabs: ${msg}`);
  }
  const j = await res.json();
  onProgress?.({ phase: 'transcribe', progress: 1 });
  return cleanWords((j.words || []).filter(w => w.type === 'word').map(w => ({ w: w.text, s: from + w.start, e: from + w.end })));
}

// ───────────────────────── test (bez modelu) ─────────────────────────
const MOCK_TEXT = 'Cześć, tu Kadr. To jest próbny tekst rozpoznanej mowy, który pokazuje, jak napisy układają się na osi czasu. Każde słowo ma swój czas, więc styl karaoke podświetla je dokładnie w rytm wypowiedzi. Możesz poprawić każdą planszę, podzielić ją albo połączyć z sąsiednią.';
async function mockTranscribe(data, from, { onProgress, signal }) {
  const tokens = MOCK_TEXT.split(' ');
  const dur = data.length / SR;
  const out = []; let t = 0.3;
  for (let i = 0; i < tokens.length && t < dur - 0.2; i++) {
    const d = 0.18 + tokens[i].length * 0.045;
    out.push({ w: tokens[i], s: from + t, e: from + t + d });
    t += d + (/[.,]$/.test(tokens[i]) ? 0.45 : 0.06);
  }
  for (let k = 1; k <= 4; k++) { if (signal?.aborted) throw abortErr(); onProgress?.({ phase: 'transcribe', progress: k / 4, chunk: k, chunks: 4, device: 'test' }); await new Promise(r => setTimeout(r, 60)); }
  return out;
}

/**
 * Rozpoznaje mowę w zakresie [from, to) wybranych ścieżek.
 * @returns {Promise<{w,s,e}[]>} słowa z czasami na osi projektu
 */
export async function transcribe({ engineId, language = 'pl', from, to, trackIds, onProgress, signal }) {
  onProgress?.({ phase: 'audio' });
  const data = await renderSpeechAudio(from, to, trackIds);
  if (signal?.aborted) throw abortErr();
  const engine = ENGINES.find(e => e.id === engineId) || ENGINES[0];
  if (mockEnabled()) return mockTranscribe(data, from, { onProgress, signal });
  if (engine.id === 'elevenlabs') return elevenTranscribe(data, from, { engine, language, onProgress, signal });
  return whisperTranscribe(data, from, { engine, language, onProgress, signal });
}
