// Operacje montażowe na modelu (czyste funkcje na projekcie + akcje przez store.update).
// Używane przez oś czasu, skróty, bibliotekę mediów i (w przyszłości) reżysera AI.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { createClip, createTrack, clipEnd, valueAt, sourceTimeAt, localTimeForSource, hasSpeedRamp } from '../core/model.js';
import { tryImport, deepClone } from './util.js';

const EPS = 1e-6;
export const frameDur = p => 1 / (p.fps || 30);
export const trackOf = (p, clipId) => p.tracks.find(t => t.clips.some(c => c.id === clipId));
export const sortTrack = tr => tr.clips.sort((a, b) => a.start - b.start);
export const mediaOf = (p, clip) => clip?.mediaId ? p.media.find(m => m.id === clip.mediaId) : null;

// ------------- połączone klipy (obraz + jego dźwięk na ścieżce audio) -------------
// Klipy z tym samym `link` są edytowane razem: zaznaczanie, przesuwanie, przycinanie, cięcie, usuwanie.
// Klip wideo, którego dźwięk leży osobno na ścieżce audio, ma `audio.detached = true` (mikser go nie gra).
export function linkedOf(p, clip) {
  if (!clip?.link) return [];
  const out = [];
  for (const tr of p.tracks) for (const c of tr.clips) if (c.link === clip.link && c.id !== clip.id) out.push(c);
  return out;
}
/** Uzupełnia listę id o klipy połączone. */
export function withLinked(p, ids) {
  const set = new Set(ids);
  for (const id of ids) { const c = trackOf(p, id)?.clips.find(c => c.id === id); for (const o of linkedOf(p, c)) set.add(o.id); }
  return [...set];
}
/** Odłącza klipy od partnerów (dźwięk zostaje na ścieżce audio, obraz pozostaje bez dźwięku). */
export function unlinkClips(ids = store.selection) {
  store.update(p => { for (const id of withLinked(p, ids)) { const c = trackOf(p, id)?.clips.find(c => c.id === id); if (c) delete c.link; } }, 'unlink');
}
/** Łączy zaznaczony klip wideo z zaznaczonym klipem audio tego samego pliku. */
export function linkClips(ids = store.selection) {
  store.update(p => {
    const cs = ids.map(id => ({ tr: trackOf(p, id), c: trackOf(p, id)?.clips.find(c => c.id === id) })).filter(o => o.c);
    const v = cs.find(o => o.tr.kind === 'video' && o.c.type === 'media'), a = cs.find(o => o.tr.kind === 'audio' && o.c.mediaId === v?.c.mediaId);
    if (!v || !a) return;
    const L = uid('lnk'); v.c.link = L; a.c.link = L; v.c.audio.detached = true;
  }, 'link');
}
/** Klip wideo, którego dźwięk gra jeszcze z obrazu (np. ze starszego projektu) – można go wyodrębnić na ścieżkę audio. */
export function canExtractAudio(p, clipId) {
  const tr = trackOf(p, clipId), c = tr?.clips.find(c => c.id === clipId), m = mediaOf(p, c);
  return !!(tr?.kind === 'video' && c?.type === 'media' && m?.kind === 'video' && m.hasAudio !== false && !c.audio?.detached);
}
/** Przenosi dźwięk klipu wideo na połączony klip na ścieżce audio (z jego ustawieniami głośności, EQ itd.). */
export function extractAudio(clipId) {
  let aid = null;
  store.update(p => {
    if (!canExtractAudio(p, clipId)) return;
    const c = trackOf(p, clipId).clips.find(c => c.id === clipId);
    const atr = pickTrack(p, 'audio', null);
    const a = createClip({ type: 'media', mediaId: c.mediaId, start: c.start, in: c.in, duration: c.duration, name: c.name });
    a.speed = c.speed || 1; a.audio = deepClone(c.audio);
    for (const k of Object.keys(c.keyframes || {})) if (k.startsWith('audio.') || k === 'speed') a.keyframes[k] = deepClone(c.keyframes[k]);
    c.link = a.link = uid('lnk'); c.audio.detached = true;
    overwriteRange(p, atr, a.start, clipEnd(a));
    atr.clips.push(a); sortTrack(atr); aid = a.id;
  }, 'extract-audio');
  if (aid) store.select([clipId, aid]);
}
export function canLink(p, ids) {
  const cs = ids.map(id => ({ tr: trackOf(p, id), c: trackOf(p, id)?.clips.find(c => c.id === id) })).filter(o => o.c);
  if (cs.length !== 2 || cs.some(o => o.c.link)) return false;
  const v = cs.find(o => o.tr.kind === 'video' && o.c.type === 'media'), a = cs.find(o => o.tr.kind === 'audio');
  return !!(v && a && v.c.mediaId === a.c.mediaId);
}

/** Maksymalna długość klipu wynikająca ze źródła (Infinity dla obrazów/szablonów). */
export function maxSourceDur(p, clip) {
  if (clip?.type === 'compound') { const k = p.compounds?.[clip.compoundId]; return k ? (k.duration - (clip.in || 0)) / (clip.speed || 1) : Infinity; }
  const m = mediaOf(p, clip);
  if (!m || m.kind === 'image' || !isFinite(m.duration) || !m.duration) return Infinity;
  return hasSpeedRamp(clip) ? localTimeForSource(clip, m.duration) : (m.duration - clip.in) / (clip.speed || 1);
}

/** Przesuwa keyframe'y klipu o -d (po przycięciu początku o d sekund). */
function shiftKeyframes(clip, d) {
  for (const k of Object.keys(clip.keyframes || {})) clip.keyframes[k] = clip.keyframes[k].map(f => ({ ...f, t: f.t - d }));
}
/** Przycina początek klipu o d sekund (d>0 skraca). */
export function trimHead(clip, d) {
  const newIn = sourceTimeAt(clip, d);
  // rampa prędkości: zachowaj kształt krzywej na granicy cięcia
  if (d > 0 && hasSpeedRamp(clip)) {
    const v = valueAt(clip, 'speed', d);
    clip.keyframes.speed = [{ t: d, v, ease: 'linear' }, ...clip.keyframes.speed.filter(f => f.t > d + EPS)];
  }
  clip.start += d; clip.in = newIn; clip.duration -= d; shiftKeyframes(clip, d);
  if (clip.transitionIn) clip.transitionIn.duration = Math.min(clip.transitionIn.duration, clip.duration);
}

function cloneClip(c) {
  const n = deepClone(c); n.id = uid('clip');
  n.effects = (n.effects || []).map(e => ({ ...e, id: uid('fx') }));
  return n;
}

/** Dzieli klip w czasie t (oś). Zwraca nowy (prawy) klip albo null. Mutuje projekt. */
export function splitClipAt(p, clipId, t, noLinked = false) {
  const tr = trackOf(p, clipId); if (!tr) return null;
  const c = tr.clips.find(c => c.id === clipId);
  const fd = frameDur(p);
  if (t <= c.start + fd / 2 || t >= clipEnd(c) - fd / 2) return null;
  const local = t - c.start;
  const right = cloneClip(c);
  const rightIn = sourceTimeAt(c, local); // przed zmianą keyframe'ów (rampa prędkości)
  // keyframe'y: wstaw wartości graniczne, żeby animacja przechodziła ciągle przez cięcie
  for (const path of Object.keys(c.keyframes || {})) {
    const v = valueAt(c, path, local);
    const ease = 'linear';
    c.keyframes[path] = [...c.keyframes[path].filter(f => f.t < local - EPS), { t: local, v, ease }];
    right.keyframes[path] = [{ t: 0, v, ease }, ...right.keyframes[path].filter(f => f.t > local + EPS).map(f => ({ ...f, t: f.t - local }))];
  }
  c.duration = local;
  right.start = t; right.in = rightIn; right.duration -= local;
  right.transitionIn = null;
  if (c.audio) { c.audio.fadeOut = 0; right.audio.fadeIn = 0; }
  if (c.transitionIn) c.transitionIn.duration = Math.min(c.transitionIn.duration, c.duration);
  tr.clips.splice(tr.clips.indexOf(c) + 1, 0, right);
  if (c.link && !noLinked) {
    const L = uid('lnk'); right.link = L;
    for (const o of linkedOf(p, c)) { if (o.id === right.id) continue; const r2 = splitClipAt(p, o.id, t, true); if (r2) r2.link = L; }
  }
  return right;
}

/** "Nadpisanie": usuwa/przycina klipy ścieżki nachodzące na [s,e), z pominięciem klipów keepIds. */
export function overwriteRange(p, tr, s, e, keepIds = []) {
  const keep = new Set(keepIds);
  for (const c of [...tr.clips]) {
    if (keep.has(c.id)) continue;
    const cs = c.start, ce = clipEnd(c);
    if (ce <= s + EPS || cs >= e - EPS) continue;
    if (cs >= s - EPS && ce <= e + EPS) { tr.clips.splice(tr.clips.indexOf(c), 1); continue; }
    if (cs < s && ce > e) { const r = splitClipAt(p, c.id, e, true); c.duration = s - cs; if (r) { r.transitionIn = null; if (c.link) r.link = uid('lnk'); } continue; }
    if (cs < s) { c.duration = s - cs; continue; }
    trimHead(c, e - cs);
  }
  sortTrack(tr);
}
export function resolveOverlapsFor(p, clipIds) {
  for (const id of clipIds) {
    const tr = trackOf(p, id); if (!tr) continue;
    const c = tr.clips.find(c => c.id === id);
    overwriteRange(p, tr, c.start, clipEnd(c), clipIds);
  }
}

/** Ścieżka danego rodzaju: preferowana (jeśli pasuje), inaczej najbliższa; tworzy nową gdy brak. */
export function pickTrack(p, kind, preferId) {
  const pref = p.tracks.find(t => t.id === preferId);
  if (pref && pref.kind === kind && !pref.locked) return pref;
  const idx = pref ? p.tracks.indexOf(pref) : -1;
  // ścieżki z rolą (Napisy, Lektor…) dostają klipy tylko wprost – nie przy automatycznym wyborze
  const cands = p.tracks.map((t, i) => ({ t, i })).filter(o => o.t.kind === kind && !o.t.locked && !o.t.role);
  if (cands.length) {
    if (idx < 0) return kind === 'video' ? cands[cands.length - 1].t : cands[0].t;
    cands.sort((a, b) => Math.abs(a.i - idx) - Math.abs(b.i - idx));
    return cands[0].t;
  }
  return addTrackTo(p, kind);
}
export function addTrackTo(p, kind) {
  const n = p.tracks.filter(t => t.kind === kind).length + 1;
  const tr = createTrack(kind, (kind === 'video' ? 'V' : 'A') + n);
  if (kind === 'video') { p.tracks.unshift(tr); } else p.tracks.push(tr);
  return tr;
}

// ------------- akcje (z undo) -------------
export function addTrack(kind) {
  store.update(p => addTrackTo(p, kind), 'track-add');
}
export function removeTrack(trackId) {
  store.update(p => {
    const i = p.tracks.findIndex(t => t.id === trackId);
    if (i >= 0) p.tracks.splice(i, 1);
  }, 'track-remove');
  pruneSelection();
}
export function pruneSelection() {
  const ids = store.selection.filter(id => store.findClip(id));
  if (ids.length !== store.selection.length) store.select(ids);
}

/** Tworzy klip z biblioteki mediów w czasie t. Film z dźwiękiem dostaje połączony klip na ścieżce audio. Zwraca id klipu. */
export function addMediaClip(mediaId, t = store.playhead, trackId = null) {
  const m = store.project.media.find(m => m.id === mediaId);
  if (!m) return null;
  const kind = m.kind === 'audio' ? 'audio' : 'video';
  let id = null; const ids = [];
  store.update(p => {
    const tr = pickTrack(p, kind, trackId);
    const c = createClip({ type: 'media', mediaId, start: Math.max(0, t), duration: m.kind === 'image' ? 5 : (m.duration || 5), name: m.name.replace(/\.[^.]+$/, '') });
    overwriteRange(p, tr, c.start, clipEnd(c));
    tr.clips.push(c); sortTrack(tr); id = c.id; ids.push(c.id);
    if (m.kind === 'video' && m.hasAudio !== false) {
      const atr = pickTrack(p, 'audio', null);
      const a = createClip({ type: 'media', mediaId, start: c.start, duration: c.duration, name: c.name });
      c.link = a.link = uid('lnk'); c.audio.detached = true;
      overwriteRange(p, atr, a.start, clipEnd(a));
      atr.clips.push(a); sortTrack(atr); ids.push(a.id);
    }
  }, 'clip-add');
  store.select(ids);
  return id;
}

export async function addTemplateClip(templateId, t = store.playhead, trackId = null) {
  const reg = await tryImport('../templates/registry.js');
  const tpl = reg?.TEMPLATES?.[templateId];
  const params = {};
  for (const prm of tpl?.params || []) params[prm.key] = deepClone(prm.default ?? null);
  let id = null;
  store.update(p => {
    const tr = pickTrack(p, 'video', trackId);
    const c = createClip({ type: 'template', templateId, params, start: Math.max(0, t), duration: tpl?.defaultDuration || 4, name: tpl?.name || templateId });
    overwriteRange(p, tr, c.start, clipEnd(c));
    tr.clips.push(c); sortTrack(tr); id = c.id;
  }, 'template-add');
  store.select([id]);
  bus.emit('ui:inspector-tab', { tab: 'template' });
  return id;
}

export async function addEffectToClip(clipId, type) {
  const reg = await tryImport('../fx/registry.js');
  const def = reg?.EFFECTS?.[type];
  const params = {};
  for (const prm of def?.params || []) params[prm.key] = prm.default ?? 0;
  store.update(p => {
    const c = trackOf(p, clipId)?.clips.find(c => c.id === clipId); if (!c) return;
    (c.effects ||= []).push({ id: uid('fx'), type, enabled: true, params });
  }, 'effect-add');
  store.select([clipId]);
  bus.emit('ui:inspector-tab', { tab: 'effects' });
}

export function setTransition(clipId, type, duration = 0.5) {
  store.update(p => {
    const c = trackOf(p, clipId)?.clips.find(c => c.id === clipId); if (!c) return;
    c.transitionIn = type ? { type, duration: Math.min(duration, c.duration) } : null;
  }, 'transition');
  store.select([clipId]);
  bus.emit('ui:inspector-tab', { tab: 'transition' });
}

/** Dzieli zaznaczone klipy (lub wszystkie pod głowicą, gdy brak zaznaczenia) w czasie t. */
export function splitAtPlayhead(t = store.playhead) {
  const p = store.project;
  let ids = store.selection.filter(id => { const f = store.findClip(id); return f && t > f.clip.start && t < clipEnd(f.clip); });
  if (!ids.length) ids = p.tracks.filter(tr => !tr.locked).flatMap(tr => tr.clips.filter(c => t > c.start && t < clipEnd(c)).map(c => c.id));
  if (!ids.length) return false;
  const created = [];
  store.update(p => { for (const id of ids) { const r = splitClipAt(p, id, t); if (r) created.push(r.id); } }, 'split');
  if (store.selection.length) store.select(withLinked(store.project, created));
  return created.length > 0;
}
export function splitClip(clipId, t) {
  let ok = false;
  store.update(p => { ok = !!splitClipAt(p, clipId, t); }, 'split');
  return ok;
}

export function deleteClips(ids = store.selection, ripple = false) {
  if (!ids.length) return;
  store.update(p => {
    for (const tr of p.tracks) {
      if (tr.locked) continue;
      const dels = tr.clips.filter(c => ids.includes(c.id)).sort((a, b) => b.start - a.start);
      for (const d of dels) {
        tr.clips.splice(tr.clips.indexOf(d), 1);
        if (ripple) for (const c of tr.clips) if (c.start >= clipEnd(d) - EPS) c.start -= d.duration;
      }
    }
  }, ripple ? 'ripple-delete' : 'delete');
  store.select([]);
}

export function duplicateClips(ids = store.selection) {
  const created = [];
  store.update(p => {
    const relink = new Map();
    for (const id of ids) {
      const tr = trackOf(p, id); if (!tr || tr.locked) continue;
      const c = tr.clips.find(c => c.id === id);
      const n = cloneClip(c); n.start = clipEnd(c);
      if (n.link) { if (!relink.has(n.link)) relink.set(n.link, uid('lnk')); n.link = relink.get(n.link); }
      overwriteRange(p, tr, n.start, clipEnd(n));
      tr.clips.push(n); sortTrack(tr); created.push(n.id);
    }
  }, 'duplicate');
  store.select(created);
}

export function addMarker(t = store.playhead, label) {
  let id;
  store.update(p => {
    p.markers ||= [];
    id = uid('mrk');
    p.markers.push({ id, t, label: label || `Znacznik ${p.markers.length + 1}`, note: '', color: 'yellow', chapter: true });
    p.markers.sort((a, b) => a.t - b.t);
  }, 'marker');
  return id;
}
export function removeMarker(id) { store.update(p => { p.markers = (p.markers || []).filter(m => m.id !== id); }, 'marker'); }
export function renameMarker(id, label) { store.update(p => { const m = p.markers.find(m => m.id === id); if (m) m.label = label; }, 'marker'); }
/** Zmienia pola znacznika: {label?, note?, color?, chapter?, t?}. */
export function updateMarker(id, patch) {
  store.update(p => {
    const m = (p.markers || []).find(m => m.id === id); if (!m) return;
    Object.assign(m, patch);
    if ('t' in patch) p.markers.sort((a, b) => a.t - b.t);
  }, 'marker');
}
