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
const EASE = { linear: x => x, easeIn: x => x * x, easeOut: x => 1 - (1 - x) * (1 - x), easeInOut: x => x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2 };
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
// Klipy aktywne w czasie t, od dolnej ścieżki wideo do górnej (kolejność kompozycji).
export function activeVideoClips(p, t) {
  const out = [];
  const vids = p.tracks.filter(tr => tr.kind === 'video' && !tr.hidden);
  for (let i = vids.length - 1; i >= 0; i--) for (const c of vids[i].clips) if (t >= c.start && t < clipEnd(c)) out.push({ track: vids[i], clip: c });
  return out;
}
