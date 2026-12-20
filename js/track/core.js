// Śledzenie ruchu – dane i przeliczenia (czyste funkcje, bez DOM). Używane przez silnik (kompozytor), gizmo i panele.
//
// Punkt śledzenia należy do klipu wideo, na którym go policzono:
//   clip.trackers = [{ id, name, color, w, h, samples: [[s, x, y, conf], …] }]
//   s – czas ŹRÓDŁA (s), x/y – środek obiektu jako ułamek klatki źródła (0..1, y od góry), conf – pewność 0..1,
//   w/h – rozmiar zaznaczenia (ułamek klatki źródła). Próbki posortowane po s.
// Dzięki czasom źródła ścieżka zostaje poprawna po przesunięciu, przycięciu czy podziale klipu.
//
// Podążanie:
//   clip.follow = { trackerId, ref: {x, y} }            – cały klip (np. tekst, grafika) jedzie za obiektem
//   effect.follow = { trackerId, ref: {x, y} }          – obszar efektu (maska, rozmycie obszaru, maska rysowana)
//   ref – położenie punktu śledzenia (px projektu względem środka kadru) w chwili podpięcia; przesunięcie = punkt(t) − ref.
import { valueAt } from '../core/model.js';

export const TRACKER_COLORS = ['#3ee0a0', '#ffb347', '#6aa8ff', '#ff6b8b', '#c38bff', '#f5e050'];

/** Wszystkie punkty śledzenia w projekcie: [{tracker, clip, track}]. */
export function allTrackers(project) {
  const out = [];
  for (const track of project?.tracks || []) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) for (const tracker of clip.trackers || []) out.push({ tracker, clip, track });
  }
  return out;
}

export function findTracker(project, id) {
  if (!id) return null;
  for (const track of project?.tracks || []) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      const tracker = clip.trackers?.find(t => t.id === id);
      if (tracker) return { tracker, clip, track };
    }
  }
  return null;
}

/** Położenie w czasie źródła s (interpolacja liniowa; poza zakresem – skrajna próbka). */
export function sampleAt(tracker, s) {
  const a = tracker?.samples;
  if (!a?.length) return null;
  if (s <= a[0][0]) return { x: a[0][1], y: a[0][2], conf: a[0][3] ?? 1, edge: s < a[0][0] - 1e-3 };
  const last = a[a.length - 1];
  if (s >= last[0]) return { x: last[1], y: last[2], conf: last[3] ?? 1, edge: s > last[0] + 1e-3 };
  let lo = 0, hi = a.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m][0] <= s) lo = m; else hi = m; }
  const p = a[lo], q = a[hi], k = (s - p[0]) / ((q[0] - p[0]) || 1);
  return { x: p[1] + (q[1] - p[1]) * k, y: p[2] + (q[2] - p[2]) * k, conf: Math.min(p[3] ?? 1, q[3] ?? 1), edge: false };
}

export const srcTimeOf = (clip, localT) => (clip.in || 0) + Math.max(0, localT) * (clip.speed || 1);

/** Rozmiar źródła klipu w px (szablon = kadr projektu). */
export function sourceSize(project, clip) {
  if (clip.type === 'template') return { sw: project.width, sh: project.height };
  const m = project.media?.find(x => x.id === clip.mediaId);
  return { sw: m?.width || project.width, sh: m?.height || project.height };
}

const tfv = (clip, key, lt, def) => { const v = +valueAt(clip, 'transform.' + key, lt); return Number.isFinite(v) ? v : def; };

/** Geometria umieszczenia klipu (jak Compositor.placement): skala dopasowania, obrót, przesunięcie (bez podążania). */
export function placementOf(project, clip, localT) {
  const { sw, sh } = sourceSize(project, clip);
  const s = tfv(clip, 'scale', localT, 1);
  const fit = Math.min(project.width / sw, project.height / sh) * s;
  const rot = tfv(clip, 'rotation', localT, 0) * Math.PI / 180;
  return { sw, sh, fit, rot, x: tfv(clip, 'x', localT, 0), y: tfv(clip, 'y', localT, 0) };
}

/** Ułamek klatki źródła (0..1, y od góry) → px projektu względem środka kadru. */
export function sourceToProject(project, clip, localT, u, v, follow = true) {
  const g = placementOf(project, clip, localT);
  const qx = (u - 0.5) * g.sw * g.fit, qy = (v - 0.5) * g.sh * g.fit;
  const c = Math.cos(g.rot), s = Math.sin(g.rot);
  const fo = follow ? followOffset(project, clip, localT, 1) : ZERO;
  return { x: c * qx - s * qy + g.x + fo.x, y: s * qx + c * qy + g.y + fo.y };
}
/** Odwrotność: px projektu → ułamek klatki źródła klipu. */
export function projectToSource(project, clip, localT, px, py, follow = true) {
  const g = placementOf(project, clip, localT);
  const fo = follow ? followOffset(project, clip, localT, 1) : ZERO;
  const dx = px - g.x - fo.x, dy = py - g.y - fo.y;
  const c = Math.cos(-g.rot), s = Math.sin(-g.rot);
  const qx = c * dx - s * dy, qy = s * dx + c * dy;
  return { u: qx / (g.sw * g.fit) + 0.5, v: qy / (g.sh * g.fit) + 0.5 };
}

/**
 * Punkt śledzenia w czasie projektu t → px projektu (względem środka kadru), z uwzględnieniem
 * transformu klipu, na którym go policzono. Poza klipem – skrajne położenie.
 */
export function trackerPoint(project, trackerId, t, depth = 0) {
  const f = findTracker(project, trackerId);
  if (!f || !f.tracker.samples?.length) return null;
  const lt = Math.min(Math.max(t - f.clip.start, 0), f.clip.duration);
  const sp = sampleAt(f.tracker, srcTimeOf(f.clip, lt));
  if (!sp) return null;
  // właściciel też może podążać (łańcuch) – ograniczamy głębokość, żeby nie zapętlić
  const p = sourceToProject(project, f.clip, lt, sp.x, sp.y, depth < 2);
  return { ...p, conf: sp.conf, edge: sp.edge };
}

const ZERO = Object.freeze({ x: 0, y: 0 });
/** Przesunięcie klipu podążającego za obiektem (px projektu). */
export function followOffset(project, clip, localT, depth = 0) {
  const f = clip?.follow;
  if (!f?.trackerId || !project || depth > 2) return ZERO;
  const owner = findTracker(project, f.trackerId);
  if (!owner || owner.clip.id === clip.id) return ZERO; // klip nie podąża sam za sobą
  const p = trackerPoint(project, f.trackerId, clip.start + localT, depth + 1);
  if (!p) return ZERO;
  return { x: p.x - (f.ref?.x || 0), y: p.y - (f.ref?.y || 0) };
}

/**
 * Przesunięcie obszaru efektu (ułamek kadru klipu, y od góry) dla effect.follow.
 * Liniowa część odwrotnego umieszczenia klipu: px projektu → ułamek jego klatki.
 */
export function effectShift(project, clip, fx, localT) {
  const f = fx?.follow;
  if (!f?.trackerId || !project) return null;
  const p = trackerPoint(project, f.trackerId, clip.start + localT);
  if (!p) return null;
  const g = placementOf(project, clip, localT);
  const dx = p.x - (f.ref?.x || 0), dy = p.y - (f.ref?.y || 0);
  const c = Math.cos(-g.rot), s = Math.sin(-g.rot);
  return { x: (c * dx - s * dy) / (g.sw * g.fit), y: (s * dx + c * dy) / (g.sh * g.fit) };
}

/** Wstawia nowe próbki (zastępuje stare w ich zakresie czasu). */
export function mergeSamples(old = [], fresh = []) {
  if (!fresh.length) return old.slice();
  let a = Infinity, b = -Infinity;
  for (const s of fresh) { if (s[0] < a) a = s[0]; if (s[0] > b) b = s[0]; }
  const keep = old.filter(s => s[0] < a - 1e-4 || s[0] > b + 1e-4);
  return keep.concat(fresh).sort((p, q) => p[0] - q[0]);
}

/** Zakres czasu źródła pokryty próbkami. */
export function coverage(tracker) {
  const a = tracker?.samples;
  return a?.length ? { from: a[0][0], to: a[a.length - 1][0], n: a.length } : null;
}
