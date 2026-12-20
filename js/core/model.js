// Model projektu. Czysty JSON (bez File/Blob) – pliki trzyma mediaRegistry w pamięci.
import { uid } from './ids.js';

export const DEFAULT_COLOR = () => ({
  exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0,
  lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0],   // koła kolorów, każde -1..1 na kanał R,G,B
  highlights: 0, shadows: 0, vibrance: 0, vignette: 0, lut: null,
});
export const DEFAULT_TRANSFORM = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
export const DEFAULT_AUDIO = () => ({ gainDb: 0, pan: 0, fadeIn: 0, fadeOut: 0, eq: { low: 0, mid: 0, high: 0 }, compressor: false, mute: false, denoise: { enabled: false, strength: 0.6 } });

export function createProject(opts = {}) {
  return {
    version: 1, id: uid('prj'), name: opts.name || 'Nowy projekt',
    fps: opts.fps || 30, width: opts.width || 1920, height: opts.height || 1080, sampleRate: 48000,
    preset: opts.preset || 'youtube-1080p',
    media: [],   // {id, name, kind:'video'|'audio'|'image', duration, width, height, hasAudio}
    tracks: [
      createTrack('video', 'V2'), createTrack('video', 'V1'),
      createTrack('audio', 'A1'), createTrack('audio', 'A2'),
    ],
    markers: [], // {id, t, label, note}
    ai: { plan: null, notes: [] }, // miejsce na przyszłego "reżysera AI"
  };
}

export function createTrack(kind, name) {
  return { id: uid('trk'), kind, name, muted: false, locked: false, hidden: false, clips: [] };
}

// Klip: type 'media' (wideo/audio/obraz z biblioteki) lub 'template' (animowany szablon B-roll / tytuł).
export function createClip(o) {
  return {
    id: uid('clip'), type: o.type || 'media',
    mediaId: o.mediaId ?? null, templateId: o.templateId ?? null, params: o.params || {},
    start: o.start ?? 0,       // czas na osi (s)
    in: o.in ?? 0,             // punkt wejścia w źródle (s)
    duration: o.duration ?? 5, // długość na osi (s)
    speed: 1,
    name: o.name || '',
    transform: DEFAULT_TRANSFORM(),
    color: DEFAULT_COLOR(),
    effects: [],               // [{id, type, enabled, params:{}}]  – typy z rejestru fx
    transitionIn: null,        // {type, duration} – przejście na początku klipu (z poprzednim klipem / z czerni)
    keyframes: {},             // {'transform.scale': [{t (s od początku klipu), v, ease:'linear'|'easeInOut'|'easeOut'|'easeIn'}]}
    audio: DEFAULT_AUDIO(),
  };
}

export const clipEnd = c => c.start + c.duration;
export function projectDuration(p) {
  let d = 0; for (const t of p.tracks) for (const c of t.clips) d = Math.max(d, clipEnd(c)); return d;
}
// Wartość parametru z uwzględnieniem keyframe'ów. path np. 'transform.scale'.
export const EASE = { linear: x => x, hold: () => 0, easeIn: x => x * x, easeOut: x => 1 - (1 - x) * (1 - x), easeInOut: x => x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2 };
export function valueAt(clip, path, localT) {
  const kf = clip.keyframes?.[path];
  if (!kf || !kf.length) return path.split('.').reduce((o, k) => o?.[k], clip);
  if (localT <= kf[0].t) return kf[0].v;
  for (let i = 0; i < kf.length - 1; i++) {
    const a = kf[i], b = kf[i + 1];
    if (localT <= b.t) { const x = (localT - a.t) / (b.t - a.t || 1); return a.v + (b.v - a.v) * (EASE[b.ease || 'linear'] || EASE.linear)(x); }
  }
  return kf[kf.length - 1].v;
}
// ───────── prędkość klipu (stała `clip.speed` albo rampa: keyframe'y na ścieżce 'speed') ─────────
export const MIN_SPEED = 0.05, MAX_SPEED = 16;
const clampSpeed = v => Math.min(MAX_SPEED, Math.max(MIN_SPEED, Number.isFinite(+v) && +v > 0 ? +v : 1));
export const hasSpeedRamp = clip => (clip?.keyframes?.speed?.length || 0) > 0;
/** Chwilowa prędkość klipu w czasie lokalnym (s od początku klipu). */
export function speedAt(clip, localT) {
  return clampSpeed(hasSpeedRamp(clip) ? valueAt(clip, 'speed', localT) : clip.speed || 1);
}
const RAMP_STEP = 1 / 240;
const rampCache = new Map(); // klucz: keyframe'y + długość → skumulowana całka prędkości
function rampTable(clip) {
  const kf = clip.keyframes.speed;
  const dur = Math.max(0, clip.duration || 0) + 1;
  const key = JSON.stringify(kf) + '|' + Math.ceil(dur);
  let tab = rampCache.get(key);
  if (tab) return tab;
  const n = Math.ceil(dur / RAMP_STEP) + 1;
  tab = new Float64Array(n);
  let acc = 0, prev = speedAt(clip, 0);
  for (let i = 1; i < n; i++) { const v = speedAt(clip, i * RAMP_STEP); acc += (prev + v) * 0.5 * RAMP_STEP; tab[i] = acc; prev = v; }
  if (rampCache.size > 64) rampCache.delete(rampCache.keys().next().value);
  rampCache.set(key, tab);
  return tab;
}
/** Ile sekund źródła zużywa klip od początku do czasu lokalnego localT (całka prędkości). */
export function sourceSpan(clip, localT) {
  if (!(localT > 0)) return (localT || 0) * speedAt(clip, 0); // przed początkiem (np. wydłużanie głowy klipu)
  const lt = localT;
  if (!hasSpeedRamp(clip)) return lt * (clip.speed || 1);
  const tab = rampTable(clip);
  const x = lt / RAMP_STEP, i = Math.floor(x);
  if (i >= tab.length - 1) return tab[tab.length - 1] + (lt - (tab.length - 1) * RAMP_STEP) * speedAt(clip, lt);
  return tab[i] + (tab[i + 1] - tab[i]) * (x - i);
}
/** Czas w źródle (s) dla czasu lokalnego klipu: in + ∫ prędkość. */
export const sourceTimeAt = (clip, localT) => (clip.in || 0) + sourceSpan(clip, localT);
/** Odwrotność: czas lokalny, w którym klip dochodzi do danego czasu źródła (prędkość > 0, więc monotoniczne). */
export function localTimeForSource(clip, srcT) {
  const span = srcT - (clip.in || 0);
  if (span <= 0) return 0;
  if (!hasSpeedRamp(clip)) return span / (clip.speed || 1);
  let lo = 0, hi = Math.max(1, clip.duration || 1);
  while (sourceSpan(clip, hi) < span && hi < 1e6) hi *= 2;
  for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (sourceSpan(clip, m) < span) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// Klipy aktywne w czasie t, od dolnej ścieżki wideo do górnej (kolejność kompozycji).
export function activeVideoClips(p, t) {
  const out = [];
  const vids = p.tracks.filter(tr => tr.kind === 'video' && !tr.hidden);
  for (let i = vids.length - 1; i >= 0; i--) for (const c of vids[i].clips) if (t >= c.start && t < clipEnd(c)) out.push({ track: vids[i], clip: c });
  return out;
}
