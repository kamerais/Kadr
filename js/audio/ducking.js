// Kadr – automatyczne ściszanie muzyki pod mową (ducking). OPCJONALNE, domyślnie wyłączone.
// Deterministyczne: obwiednia aktywności mowy liczona z zdekodowanych buforów klipów ścieżek „Mowa”,
// zamieniana na krzywą wzmocnienia (dB) w czasie projektu. Mikser nakłada ją na klipy ścieżek „Muzyka”
// tak samo w podglądzie i w eksporcie (renderOffline).
import { clipEnd, sourceTimeAt } from '../core/model.js';

export const DUCK_DEFAULTS = () => ({
  enabled: false,
  amountDb: -12,     // o ile ściszyć muzykę podczas mowy
  threshold: -38,    // próg mowy (dBFS RMS); im niżej, tym czulej
  attack: 0.15,      // s – czas zejścia w dół (z wyprzedzeniem, muzyka cichnie tuż przed mową)
  release: 0.6,      // s – czas powrotu po mowie
  hold: 0.35,        // s – przerwy krótsze niż to nie podnoszą muzyki
});
export const ROLES = [
  { value: 'auto', label: 'Auto' },
  { value: 'voice', label: 'Mowa' },
  { value: 'music', label: 'Muzyka' },
  { value: 'none', label: '—' },
];

export function duckSettings(project) { return { ...DUCK_DEFAULTS(), ...(project?.ducking || {}) }; }

const STEP = 0.02;          // 20 ms – rozdzielczość obwiedni
const RMS_RATE = 100;       // 10 ms – rozdzielczość cache RMS źródła

const isVoiceName = n => /mow|mów|głos|glos|lektor|voice|vo\b|dialog|wywiad|narrac/i.test(n || '');
const isMusicName = n => /muz|muzyk|music|podkład|podklad|tło|tlo|bgm|song/i.test(n || '');

/** Ścieżki z dźwiękiem w kolejności z projektu. */
function soundTracks(p) {
  return p.tracks.filter(t => t.clips.some(c => c.type === 'media' && c.mediaId && (t.kind === 'audio' || !c.audio?.detached)));
}

/** Rola ścieżki: jawna (track.duckRole) albo zgadnięta. Zwraca 'voice' | 'music' | 'none'. */
export function trackRole(p, track) {
  const r = track.duckRole;
  if (r && r !== 'auto') return r;
  return autoRoles(p).get(track.id) || 'none';
}

/** Zgadywanie ról: nazwy ścieżek, dźwięk z nagrań wideo = mowa, pliki audio = muzyka. */
export function autoRoles(p) {
  const out = new Map();
  const list = soundTracks(p);
  const kindOf = c => p.media.find(m => m.id === c.mediaId)?.kind;
  for (const t of list) {
    if (isVoiceName(t.name)) out.set(t.id, 'voice');
    else if (isMusicName(t.name)) out.set(t.id, 'music');
    else if (t.kind === 'video' || t.clips.some(c => c.link || kindOf(c) === 'video')) out.set(t.id, 'voice');
    else out.set(t.id, 'music');
  }
  // bez ścieżki z mową: pierwsza ścieżka dźwiękowa = mowa (np. lektor nagrany jako plik audio)
  const vals = [...out.values()];
  if (!vals.includes('voice') && list.length > 1) out.set(list[0].id, 'voice');
  if (!vals.includes('music') && vals.filter(v => v === 'voice').length === list.length && list.length > 1) out.set(list[list.length - 1].id, 'music');
  return out;
}

// ─────────────── RMS źródła (cache po mediaId) ───────────────
const rmsCache = new WeakMap(); // AudioBuffer -> Float32Array (średnia moc na 10 ms, mono)
function sourcePower(buf) {
  let r = rmsCache.get(buf);
  if (r) return r;
  const sr = buf.sampleRate, win = Math.max(1, Math.round(sr / RMS_RATE));
  const n = Math.ceil(buf.length / win), ch = buf.numberOfChannels;
  r = new Float32Array(n);
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let s = 0; const a = i * win, b = Math.min(d.length, a + win);
      for (let k = a; k < b; k++) s += d[k] * d[k];
      r[i] += s / Math.max(1, b - a) / ch;
    }
  }
  rmsCache.set(buf, r);
  return r;
}

// ─────────────── obwiednia ───────────────
let cache = { key: '', env: null };

/**
 * Krzywa ściszenia muzyki: {step, db: Float32Array} (0 = bez zmian, amountDb = pełne ściszenie) albo null,
 * gdy ducking wyłączony / brak mowy. getBuffer(mediaId) → AudioBuffer|null.
 */
export function duckEnvelope(project, getBuffer) {
  const s = duckSettings(project);
  if (!s.enabled) return null;
  const voice = [];
  for (const t of project.tracks) {
    if (t.muted || trackRole(project, t) !== 'voice') continue;
    for (const c of t.clips) {
      if (c.type !== 'media' || !c.mediaId || c.audio?.mute) continue;
      if (t.kind === 'video' && c.audio?.detached) continue;
      voice.push({ c, t });
    }
  }
  if (!voice.length) return null;
  const key = JSON.stringify([s, voice.map(({ c, t }) => [c.mediaId, c.start, c.in, c.duration, c.speed || 1, JSON.stringify(c.keyframes?.speed || null), c.audio?.gainDb || 0, t.gainDb || 0, getBuffer(c.mediaId) ? 1 : 0])]);
  if (cache.key === key) return cache.env;
  let end = 0; for (const { c } of voice) end = Math.max(end, clipEnd(c));
  const n = Math.ceil(end / STEP) + 2;
  const pow = new Float32Array(n);
  let any = false;
  for (const { c, t } of voice) {
    const buf = getBuffer(c.mediaId); if (!buf) continue;
    any = true;
    const src = sourcePower(buf);
    const g = Math.pow(10, ((c.audio?.gainDb || 0) + (t.gainDb || 0)) / 10); // moc
    const f0 = Math.max(0, Math.floor(c.start / STEP)), f1 = Math.min(n, Math.ceil(clipEnd(c) / STEP));
    for (let f = f0; f < f1; f++) {
      const tt = f * STEP;
      if (tt < c.start || tt >= clipEnd(c)) continue;
      const a = Math.floor(sourceTimeAt(c, tt - c.start) * RMS_RATE);
      const b = Math.max(a + 1, Math.floor(sourceTimeAt(c, tt + STEP - c.start) * RMS_RATE));
      let m = 0, k = 0;
      for (let i = a; i < b && i < src.length; i++, k++) m += src[i];
      if (k) pow[f] += m / k * g;
    }
  }
  if (!any) { cache = { key, env: null }; return null; }
  // aktywność z histerezą i podtrzymaniem; próg nie niżej niż ~9 dB nad szumem tła nagrania mowy
  const dbs = new Float32Array(n);
  for (let f = 0; f < n; f++) dbs[f] = pow[f] > 1e-12 ? 10 * Math.log10(pow[f]) : -120;
  const sorted = [...dbs].filter(v => v > -119).sort((x, y) => x - y);
  const floor = sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : -120;
  const on = Math.max(s.threshold, floor + 9), off = Math.max(on - 6, floor + 6), holdN = Math.round(s.hold / STEP);
  const act = new Uint8Array(n);
  let state = 0, holdLeft = 0;
  for (let f = 0; f < n; f++) {
    const db = dbs[f];
    if (db >= on) { state = 1; holdLeft = holdN; }
    else if (state && db < off) { if (holdLeft-- <= 0) state = 0; }
    else if (state) holdLeft = holdN;
    act[f] = state;
  }
  // wyprzedzenie: muzyka zaczyna cichnąć attack sekund przed mową
  const lead = Math.round(s.attack / STEP);
  const tgt = new Float32Array(n);
  for (let f = 0; f < n; f++) if (act[f]) for (let k = Math.max(0, f - lead); k <= f; k++) tgt[k] = 1;
  // wygładzenie: liniowe zejście (attack) i powrót (release) w dB
  const db = new Float32Array(n);
  const down = s.attack > 0 ? STEP / s.attack : 1, up = s.release > 0 ? STEP / s.release : 1;
  let v = 0;
  for (let f = 0; f < n; f++) {
    v = tgt[f] > v ? Math.min(tgt[f], v + down) : Math.max(tgt[f], v - up);
    db[f] = v * s.amountDb;
  }
  const env = { step: STEP, db };
  cache = { key, env };
  return env;
}

/** Wartość krzywej (dB) w czasie projektu t. */
export function duckDbAt(env, t) {
  if (!env) return 0;
  const x = t / env.step, i = Math.floor(x);
  if (i < 0) return env.db[0] || 0;
  if (i >= env.db.length - 1) return env.db[env.db.length - 1] || 0;
  return env.db[i] + (env.db[i + 1] - env.db[i]) * (x - i);
}

/**
 * Planuje krzywą na AudioParam (liniowe wzmocnienie) dla przedziału projektu [t0, t1), czas kontekstu = toCtx(t).
 * Punkty tylko tam, gdzie krzywa się zmienia (oszczędnie przy długich projektach).
 */
export function scheduleDuck(param, env, t0, t1, toCtx) {
  const lin = d => Math.pow(10, d / 20);
  param.setValueAtTime(lin(duckDbAt(env, t0)), toCtx(t0));
  const f0 = Math.floor(t0 / env.step) + 1, f1 = Math.min(env.db.length - 1, Math.ceil(t1 / env.step));
  let prev = duckDbAt(env, t0);
  for (let f = f0; f <= f1; f++) {
    const cur = env.db[f], nxt = env.db[f + 1] ?? cur, prv = env.db[f - 1];
    // punkt załamania: zmiana nachylenia
    if (Math.abs((nxt - cur) - (cur - prv)) > 1e-3 || f === f1) {
      const tt = Math.min(t1, f * env.step);
      if (tt > t0 && Math.abs(cur - prev) + Math.abs(nxt - cur) > 1e-4) param.linearRampToValueAtTime(lin(cur), toCtx(tt));
      prev = cur;
    }
  }
}

/** Sygnatura ustawień do wykrywania zmian w mikserze. */
export function duckSig(project, getBuffer) {
  const env = duckEnvelope(project, getBuffer);
  return env ? cache.key.length + ':' + djb(cache.key) : '0';
}
function djb(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h; }
