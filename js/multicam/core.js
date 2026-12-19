// Multikamera – logika (synchronizacja, przełączanie ujęć, auto-montaż wg mówiącego). Bez DOM.
//
// project.multicam = [{ id, name, trackId, start, duration, angles: [{ id, n, name, mediaId, offset, audioMediaId }] }]
//   offset – czas źródła kamery w chwili początku grupy (start); kamera pokrywa [start - offset, start - offset + długość pliku).
// Klipy programu (ścieżka trackId) to zwykłe klipy mediów z polem clip.mc = { groupId, angleId }.
// Dzięki temu silnik, eksport, napisy i reszta edytora działają na nich bez zmian.
import { uid } from '../core/ids.js';
import { createClip, createTrack, clipEnd } from '../core/model.js';

const EPS = 1e-4;

// ───────────────────────── synchronizacja dźwiękiem ─────────────────────────
function fft(re, im, inv = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = 2 * Math.PI / len * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
/** Obwiednia głośności przygotowana do korelacji (log, bez średniej, „rozbłyski” wyostrzone różnicą). */
function envelope(peaks) {
  const e = new Float32Array(peaks.length);
  for (let i = 0; i < peaks.length; i++) e[i] = Math.log1p(40 * peaks[i]);
  const d = new Float32Array(e.length);
  for (let i = 1; i < e.length; i++) d[i] = Math.max(0, e[i] - e[i - 1]); // narastanie dźwięku (sylaby, klaśnięcia)
  let m = 0; for (const v of d) m += v; m /= d.length || 1;
  let s = 0; for (let i = 0; i < d.length; i++) { d[i] -= m; s += d[i] * d[i]; }
  s = Math.sqrt(s) || 1; for (let i = 0; i < d.length; i++) d[i] /= s;
  return d;
}
/**
 * Przesunięcie b względem a (w sekundach): dźwięk b w czasie x odpowiada dźwiękowi a w czasie x + lag.
 * peaksA/peaksB – szczyty z getPeaks (sps na sekundę). Zwraca {lag, confidence 0..1}.
 */
export function audioLag(peaksA, peaksB, sps = 100, maxLagSec = 600) {
  if (!peaksA?.length || !peaksB?.length) return null;
  const a = envelope(peaksA), b = envelope(peaksB);
  let n = 1; while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  // korelacja: A · conj(B)
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i], im = ai[i] * br[i] - ar[i] * bi[i];
    ar[i] = r; ai[i] = im;
  }
  fft(ar, ai, true);
  const maxLag = Math.min(Math.round(maxLagSec * sps), n / 2);
  const minOverlap = Math.min(a.length, b.length) * 0.25;
  let best = -Infinity, bestK = 0;
  const score = new Map();
  for (let k = -maxLag; k <= maxLag; k++) {
    // lag k: a[i + k] ~ b[i]
    const overlap = Math.min(a.length, b.length + k) - Math.max(0, k);
    if (overlap < minOverlap) continue;
    const v = ar[(k + n) % n] / n;
    score.set(k, v);
    if (v > best) { best = v; bestK = k; }
  }
  if (!Number.isFinite(best)) return null;
  // pewność: przewaga nad drugim najlepszym szczytem (poza ±0,5 s)
  let second = 0;
  for (const [k, v] of score) if (Math.abs(k - bestK) > sps * 0.5 && v > second) second = v;
  const conf = best > 0 ? Math.max(0, Math.min(1, (best - second) / best * 1.6)) : 0;
  // podpróbkowa poprawka (parabola)
  const l = score.get(bestK - 1) ?? best, r = score.get(bestK + 1) ?? best, den = l - 2 * best + r;
  const sub = Math.abs(den) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den)) : 0;
  return { lag: (bestK + sub) / sps, confidence: conf };
}

// ───────────────────────── tworzenie grupy ─────────────────────────
/**
 * Tworzy grupę z klipów (mutuje projekt). sources: [{clip, track, lag?}] – kamery (klipy wideo) w kolejności,
 * pierwszy = odniesienie. lag (s) – przesunięcie dźwięku względem odniesienia (audioLag) albo null = pozycja na osi.
 * Zwraca grupę.
 */
export function buildGroup(p, sources, { name = 'Multikamera', audioClips = [] } = {}) {
  const ref = sources[0];
  // położenie każdego klipu na osi po synchronizacji (in bez zmian)
  const placed = sources.map((s, i) => {
    let start = s.clip.start;
    if (i > 0 && s.lag != null) {
      // źródło s w czasie x ↔ źródło ref w czasie x + lag; ref.in leży na osi w ref.start
      start = ref.clip.start + (s.clip.in || 0) + s.lag - (ref.clip.in || 0);
    }
    return { ...s, start };
  });
  const media = id => p.media.find(m => m.id === id);
  const G0 = Math.max(0, Math.min(...placed.map(s => s.start)));
  const G1 = Math.max(...placed.map(s => s.start + s.clip.duration));
  const group = { id: uid('mc'), name, start: G0, duration: G1 - G0, angles: [], trackId: null };
  placed.forEach((s, i) => {
    const m = media(s.clip.mediaId);
    group.angles.push({
      id: uid('ang'), n: i + 1, name: `Kamera ${i + 1}`, file: m?.name || '', mediaId: s.clip.mediaId,
      offset: +((s.clip.in || 0) - (s.start - G0)).toFixed(4),
      from: +(s.start - G0).toFixed(4), to: +(s.start - G0 + s.clip.duration).toFixed(4), // zakres użyteczny (przycięcie klipu)
    });
  });

  // dźwięk: połączone klipy audio kamer przesuwamy razem z obrazem; klipy grające z obrazu – wyodrębniamy
  const audioTracks = [];
  const newAudioTrack = label => { const t = createTrack('audio', label); const lastA = p.tracks.length; p.tracks.splice(lastA, 0, t); audioTracks.push(t); return t; };
  placed.forEach((s, i) => {
    const delta = s.start - s.clip.start;
    const linked = s.clip.link ? p.tracks.flatMap(tr => tr.clips.map(c => ({ c, tr }))).filter(o => o.c.link === s.clip.link && o.c.id !== s.clip.id) : [];
    if (linked.length) {
      for (const o of linked) {
        o.tr.clips = o.tr.clips.filter(c => c.id !== o.c.id);
        const t = newAudioTrack(`${group.angles[i].name} (dźwięk)`);
        o.c.start = +(o.c.start + delta).toFixed(4); delete o.c.link;
        t.clips.push(o.c);
      }
    } else if (!s.clip.audio?.detached && media(s.clip.mediaId)?.hasAudio !== false) {
      const t = newAudioTrack(`${group.angles[i].name} (dźwięk)`);
      const a = createClip({ type: 'media', mediaId: s.clip.mediaId, start: s.start, in: s.clip.in, duration: s.clip.duration, name: group.angles[i].name });
      a.audio = JSON.parse(JSON.stringify(s.clip.audio || a.audio)); delete a.audio.detached;
      t.clips.push(a);
    }
  });
  // dodatkowe nagrania audio (np. rejestrator): przesunięte o własny lag
  for (const ac of audioClips) {
    if (ac.lag == null) continue;
    const ns = ref.clip.start + (ac.clip.in || 0) + ac.lag - (ref.clip.in || 0);
    ac.clip.start = +Math.max(0, ns).toFixed(4);
  }
  // usuń klipy kamer z ich ścieżek; ścieżki opróżnione przez multikamerę znikają (puste z wcześniej zostają)
  const ids = new Set(sources.map(s => s.clip.id));
  const hadClips = new Set(p.tracks.filter(t => t.clips.length && !audioTracks.includes(t)).map(t => t.id));
  for (const tr of p.tracks) tr.clips = tr.clips.filter(c => !ids.has(c.id));
  p.tracks = p.tracks.filter(t => !(hadClips.has(t.id) && !t.clips.length && t.role !== 'subtitles'));
  // ścieżka programu na samej górze (pod napisami)
  const prog = createTrack('video', 'Multikamera');
  prog.role = 'multicam';
  const at = p.tracks.findIndex(t => t.kind === 'video' && t.role !== 'subtitles');
  p.tracks.splice(Math.max(0, at), 0, prog);
  group.trackId = prog.id;
  (p.multicam ||= []).push(group);
  // ujęcie początkowe: kamera 1 tam, gdzie jest, w lukach – pierwsza dostępna
  rebuildFromPlan(p, group, planFromAngles(group, () => group.angles[0].id));
  // wyczyść puste ścieżki audio pozostawione przez przeniesione klipy
  return group;
}

const covers = (a, g0, g1) => g0 >= a.from - EPS && g1 <= a.to + EPS;
export const angleAt = (group, g) => group.angles.filter(a => g >= a.from - EPS && g < a.to - EPS);

/** Plan [ {g0, g1, angleId} ] w czasie grupy, z wyborem pick(g) i fallbackiem na dostępną kamerę. */
function planFromAngles(group, pick, step = 0.5) {
  const plan = [];
  for (let g = 0; g < group.duration - EPS; g += step) {
    const g1 = Math.min(group.duration, g + step);
    let id = pick(g);
    const a = group.angles.find(x => x.id === id);
    if (!a || !covers(a, g, g1)) id = angleAt(group, g)[0]?.id || id;
    const last = plan[plan.length - 1];
    if (last && last.angleId === id) last.g1 = g1; else plan.push({ g0: g, g1, angleId: id });
  }
  return plan;
}

/** Zastępuje klipy programu grupy planem ujęć. */
export function rebuildFromPlan(p, group, plan) {
  const tr = p.tracks.find(t => t.id === group.trackId); if (!tr) return;
  const keep = tr.clips.filter(c => c.mc?.groupId !== group.id);
  const fresh = plan.filter(s => s.g1 - s.g0 > EPS).map(s => makeClip(p, group, s.angleId, group.start + s.g0, s.g1 - s.g0));
  tr.clips = keep.concat(fresh).sort((a, b) => a.start - b.start);
}

function makeClip(p, group, angleId, start, duration, base = null) {
  const a = group.angles.find(x => x.id === angleId) || group.angles[0];
  const c = base ? JSON.parse(JSON.stringify(base)) : createClip({ type: 'media' });
  if (base) c.id = uid('clip');
  c.mediaId = a.mediaId; c.start = +start.toFixed(5); c.duration = +duration.toFixed(5);
  c.in = +(a.offset + (start - group.start)).toFixed(5); c.speed = 1;
  c.name = a.name; c.mc = { groupId: group.id, angleId: a.id };
  c.audio = { ...(c.audio || {}), detached: true };
  delete c.link;
  return c;
}

/** Ustawia kamerę klipu programu (zachowuje kolor/efekty/transform klipu). */
export function setClipAngle(p, group, clip, angleId) {
  const a = group.angles.find(x => x.id === angleId); if (!a) return false;
  clip.mediaId = a.mediaId; clip.in = +(a.offset + (clip.start - group.start)).toFixed(5);
  clip.name = a.name; clip.mc = { groupId: group.id, angleId };
  const g0 = clip.start - group.start, g1 = g0 + clip.duration;
  return covers(a, g0, g1);
}

/**
 * Przełączenie ujęcia w czasie t (s projektu).
 * mode 'cut' – cięcie w t, od t do końca bieżącego ujęcia nowa kamera (jak przełączanie na żywo);
 * mode 'replace' – zmiana kamery całego ujęcia pod głowicą.
 * Zwraca {ok, covered}.
 */
export function switchAngle(p, groupId, angleId, t, mode = 'cut') {
  const group = p.multicam?.find(g => g.id === groupId); if (!group) return { ok: false };
  const tr = p.tracks.find(x => x.id === group.trackId); if (!tr) return { ok: false };
  const fps = p.fps || 30, fr = 1 / fps;
  t = Math.round(t * fps) / fps;
  const clip = tr.clips.find(c => c.mc?.groupId === groupId && t >= c.start - EPS && t < clipEnd(c) - EPS);
  if (!clip) return { ok: false };
  if (clip.mc.angleId === angleId) return { ok: true, covered: true, same: true };
  let target = clip;
  if (mode === 'cut' && t - clip.start > fr * 0.5 && clipEnd(clip) - t > fr * 0.5) {
    const right = makeClip(p, group, clip.mc.angleId, t, clipEnd(clip) - t, clip);
    clip.duration = +(t - clip.start).toFixed(5);
    tr.clips.push(right); tr.clips.sort((a, b) => a.start - b.start);
    target = right;
  }
  // kamera nie nagrywała w całym ujęciu: nowa kamera tylko tam, gdzie ma obraz (reszta zostaje jak była)
  const a = group.angles.find(x => x.id === angleId);
  if (a) {
    const lo = group.start + a.from, hi = group.start + a.to;
    if (t < lo - EPS || t >= hi - EPS) return { ok: false, covered: false, outside: true };
    const splitAt = x => {
      if (x - target.start <= fr * 0.5 || clipEnd(target) - x <= fr * 0.5) return;
      const right = makeClip(p, group, target.mc.angleId, x, clipEnd(target) - x, target);
      target.duration = +(x - target.start).toFixed(5);
      tr.clips.push(right);
      return right;
    };
    if (target.start < lo - EPS) { const r = splitAt(lo); if (r) target = r; }
    if (clipEnd(target) > hi + EPS) splitAt(hi);
    tr.clips.sort((x, y) => x.start - y.start);
  }
  const covered = setClipAngle(p, group, target, angleId);
  mergeSame(tr, groupId);
  return { ok: true, covered };
}

/** Łączy sąsiednie ujęcia tej samej kamery (bez efektów różniących je). */
export function mergeSame(tr, groupId) {
  const out = [];
  for (const c of tr.clips.sort((a, b) => a.start - b.start)) {
    const l = out[out.length - 1];
    if (l && c.mc?.groupId === groupId && l.mc?.groupId === groupId && l.mc.angleId === c.mc.angleId &&
        Math.abs(clipEnd(l) - c.start) < EPS * 10 && JSON.stringify(l.effects) === JSON.stringify(c.effects) &&
        JSON.stringify(l.color) === JSON.stringify(c.color) && !c.transitionIn) {
      l.duration = +(clipEnd(c) - l.start).toFixed(5);
    } else out.push(c);
  }
  tr.clips = out;
}

/** Kamera widoczna w programie w czasie t. */
export function programAngle(p, group, t) {
  const tr = p.tracks.find(x => x.id === group.trackId);
  const c = tr?.clips.find(c => c.mc?.groupId === group.id && t >= c.start - EPS && t < clipEnd(c) - EPS);
  return c?.mc.angleId || null;
}

/** Rozbija grupę: klipy zostają jako zwykłe klipy, znika tylko powiązanie. */
export function dissolveGroup(p, groupId) {
  for (const tr of p.tracks) for (const c of tr.clips) if (c.mc?.groupId === groupId) delete c.mc;
  const g = p.multicam?.find(x => x.id === groupId);
  const tr = g && p.tracks.find(t => t.id === g.trackId);
  if (tr) { delete tr.role; tr.name = 'Multikamera (klipy)'; }
  p.multicam = (p.multicam || []).filter(x => x.id !== groupId);
}

// ───────────────────────── auto-montaż wg mówiącego ─────────────────────────
/**
 * levels: Map(angleId → Float32Array szczytów, sps na sekundę ŹRÓDŁA danej kamery (getPeaks)).
 * Zwraca plan ujęć: najgłośniejsza kamera (przewaga ≥ margin dB), ujęcie min. minShot s,
 * przy rozmowie kilku osób naraz albo ciszy dłuższej niż 2 s – kamera szeroka (wideId), jeśli wybrana.
 */
export function speakerPlan(group, levels, { sps = 100, minShot = 2, marginDb = 4, wideId = null, step = 0.1 } = {}) {
  const N = Math.ceil(group.duration / step);
  const ids = group.angles.filter(a => levels.get(a.id)?.length).map(a => a.id);
  if (!ids.length) return null;
  // RMS-podobna miara z okna 0,4 s, w dB
  const lv = new Map();
  for (const id of ids) {
    const a = group.angles.find(x => x.id === id), pk = levels.get(id);
    const arr = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const g = i * step;
      if (g < a.from || g >= a.to) { arr[i] = -120; continue; }
      const s = a.offset + g, i0 = Math.max(0, Math.floor((s - 0.2) * sps)), i1 = Math.min(pk.length, Math.ceil((s + 0.2) * sps));
      let acc = 0, n = 0; for (let k = i0; k < i1; k++) { acc += pk[k] * pk[k]; n++; }
      arr[i] = n ? 10 * Math.log10(acc / n + 1e-9) : -120;
    }
    lv.set(id, arr);
  }
  // próg ciszy: 20. percentyl najgłośniejszej ścieżki + 8 dB
  const all = []; for (const arr of lv.values()) for (const v of arr) if (v > -119) all.push(v);
  all.sort((x, y) => x - y);
  const floor = (all[Math.floor(all.length * 0.2)] ?? -60) + 8;
  const want = new Array(N);
  let quiet = 0;
  for (let i = 0; i < N; i++) {
    let best = null, bv = -Infinity, second = -Infinity;
    for (const id of ids) { const v = lv.get(id)[i]; if (v > bv) { second = bv; bv = v; best = id; } else if (v > second) second = v; }
    if (bv < floor) { quiet++; want[i] = quiet * step > 2 && wideId ? wideId : null; continue; }
    quiet = 0;
    if (bv - second < marginDb) want[i] = second > floor && wideId ? wideId : null; // kilka osób naraz
    else want[i] = best;
  }
  // histereza: zmiana dopiero, gdy nowa kamera „wygrywa” przez ≥0,5 s i bieżące ujęcie trwa ≥ minShot
  const plan = [];
  let cur = want.find(Boolean) || ids[0], since = 0, run = 0, cand = null;
  for (let i = 0; i < N; i++) {
    const w = want[i];
    if (w && w !== cur) { if (w === cand) run++; else { cand = w; run = 1; } } else { cand = null; run = 0; }
    if (cand && run * step >= 0.5 && (i - since) * step >= minShot) {
      plan.push({ g0: since * step, g1: (i - run + 1) * step, angleId: cur });
      since = i - run + 1; cur = cand; cand = null; run = 0;
    }
  }
  plan.push({ g0: since * step, g1: group.duration, angleId: cur });
  // kamery bez obrazu w danym fragmencie → dostępna
  return plan.map(s => {
    const a = group.angles.find(x => x.id === s.angleId);
    if (a && covers(a, s.g0, s.g1)) return s;
    const alt = group.angles.find(x => covers(x, s.g0, s.g1));
    return { ...s, angleId: alt?.id || s.angleId };
  }).filter(s => s.g1 - s.g0 > 1e-3);
}
export { rebuildFromPlan as applyPlan };
