// Kadr – warstwy korekcyjne i klipy zagnieżdżone (operacje montażowe z undo).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { createClip, createTrack, clipEnd } from '../core/model.js';
import { compoundOf } from '../core/compound.js';
import { trackOf, withLinked, sortTrack, pruneSelection } from './edit.js';
import { deepClone } from './util.js';
import { toast } from './widgets.js';

const EPS = 1e-6;
const free = (tr, s, e, ignore = new Set()) => !tr.locked && tr.role !== 'subtitles' && !tr.clips.some(c => !ignore.has(c.id) && c.start < e - EPS && clipEnd(c) > s + EPS);
/** Indeks, pod którym można wstawić nową ścieżkę wideo na samej górze (ścieżka napisów zostaje pierwsza). */
const topVideoIndex = p => (p.tracks[0]?.role === 'subtitles' ? 1 : 0);
function newVideoTrackAt(p, idx) {
  const n = p.tracks.filter(t => t.kind === 'video').length + 1;
  const tr = createTrack('video', 'V' + n);
  p.tracks.splice(Math.max(0, Math.min(idx, p.tracks.length)), 0, tr);
  return tr;
}
function newAudioTrack(p) {
  const tr = createTrack('audio', 'A' + (p.tracks.filter(t => t.kind === 'audio').length + 1));
  p.tracks.push(tr); return tr;
}

// ───────── warstwa korekcyjna ─────────
/** Wstawia warstwę korekcyjną nad wszystkimi ścieżkami wideo (w głowicy albo na zakres zaznaczenia). */
export function addAdjustmentLayer(t = store.playhead, duration = null) {
  let s = t, e = t + (duration || 5);
  const sel = store.selection.map(id => store.findClip(id)).filter(f => f && f.track.kind === 'video');
  if (!duration && sel.length) { s = Math.min(...sel.map(f => f.clip.start)); e = Math.max(...sel.map(f => clipEnd(f.clip))); }
  let id = null;
  store.update(p => {
    const vids = p.tracks.filter(tr => tr.kind === 'video');
    // najwyższa ścieżka wideo z wolnym miejscem, ale nad wszystkimi zajętymi w tym czasie
    let tr = null;
    for (const v of vids) { if (v.role === 'subtitles') continue; if (free(v, s, e)) tr = v; else break; }
    if (!tr) tr = newVideoTrackAt(p, topVideoIndex(p));
    const c = createClip({ type: 'adjust', start: Math.max(0, s), duration: Math.max(1 / (p.fps || 30), e - s), name: 'Warstwa korekcyjna' });
    tr.clips.push(c); sortTrack(tr); id = c.id;
  }, 'adjust-add');
  store.select([id]);
  bus.emit('ui:inspector-tab', { tab: 'color' });
  toast('Warstwa korekcyjna: kolor i efekty działają na wszystko pod nią. Krycie = siła.', { ms: 4200 });
  return id;
}

// ───────── zagnieżdżanie ─────────
export function canNest(p, ids) {
  const fs = ids.map(id => store.findClip(id)).filter(Boolean);
  return fs.length > 0 && !fs.some(f => f.track.locked || f.track.role === 'subtitles');
}

/** Zamienia zaznaczone klipy w jeden klip zagnieżdżony (z ich obrazem i dźwiękiem). Zwraca id klipu. */
export function nestSelection(ids = store.selection, name = null) {
  const p0 = store.project;
  ids = withLinked(p0, ids).filter(id => { const f = store.findClip(id); return f && !f.track.locked && f.track.role !== 'subtitles'; });
  if (!ids.length) { toast('Zaznacz klipy do zagnieżdżenia', { kind: 'warn' }); return null; }
  let newId = null;
  store.update(p => {
    const set = new Set(ids);
    const picked = []; // [{tr, clips}]
    for (const tr of p.tracks) { const cs = tr.clips.filter(c => set.has(c.id)); if (cs.length) picked.push({ tr, clips: cs }); }
    const s = Math.min(...picked.flatMap(o => o.clips.map(c => c.start)));
    const e = Math.max(...picked.flatMap(o => o.clips.map(clipEnd)));
    p.compounds ||= {};
    const cid = uid('cmp');
    const n = Object.keys(p.compounds).length + 1;
    const comp = { id: cid, name: name || `Zagnieżdżenie ${n}`, duration: e - s, tracks: [] };
    for (const { tr, clips } of picked) {
      const itr = createTrack(tr.kind, tr.name);
      itr.clips = clips.map(c => ({ ...deepClone(c), start: c.start - s })).sort((a, b) => a.start - b.start);
      comp.tracks.push(itr);
      tr.clips = tr.clips.filter(c => !set.has(c.id));
    }
    p.compounds[cid] = comp;
    // miejsce dla klipu zagnieżdżonego: najwyższa użyta ścieżka wideo (albo audio), jeśli wolna – inaczej nowa ścieżka nad nią
    const hasVideo = comp.tracks.some(t => t.kind === 'video');
    const src = picked.find(o => o.tr.kind === (hasVideo ? 'video' : 'audio'))?.tr;
    let target = src && free(src, s, e) ? src : null;
    if (!target) target = hasVideo ? newVideoTrackAt(p, Math.max(topVideoIndex(p), p.tracks.indexOf(src))) : newAudioTrack(p);
    const c = createClip({ type: 'compound', start: s, in: 0, duration: e - s, name: comp.name });
    c.compoundId = cid;
    target.clips.push(c); sortTrack(target); newId = c.id;
  }, 'nest');
  store.select([newId]);
  toast('Zagnieżdżono. Prawy klik → „Rozwiń zagnieżdżenie”, aby wrócić do zwykłych klipów.', { ms: 4200 });
  return newId;
}

/** Rozwija klip zagnieżdżony z powrotem do zwykłych klipów (tylko widoczny fragment zawartości). */
export function unnestClip(clipId) {
  const f = store.findClip(clipId);
  if (!f || f.clip.type !== 'compound' || f.track.locked) return false;
  const created = [];
  store.update(p => {
    const tr0 = trackOf(p, clipId), outer = tr0.clips.find(c => c.id === clipId);
    const comp = compoundOf(p, outer); if (!comp) return;
    const sp = outer.speed || 1, winA = outer.in || 0, winB = winA + outer.duration * sp;
    tr0.clips = tr0.clips.filter(c => c.id !== clipId);
    const relink = new Map();
    let vIdx = p.tracks.indexOf(tr0);
    for (const itr of comp.tracks) {
      const pieces = [];
      for (const ic of itr.clips) {
        const a = Math.max(ic.start, winA), b = Math.min(clipEnd(ic), winB);
        if (b - a <= EPS) continue;
        const n = deepClone(ic);
        n.id = uid('clip'); n.effects = (n.effects || []).map(x => ({ ...x, id: uid('fx') }));
        const d = a - ic.start;
        if (d > EPS) { n.in = (n.in || 0) + d * (n.speed || 1); n.transitionIn = null; for (const k of Object.keys(n.keyframes || {})) n.keyframes[k] = n.keyframes[k].map(x => ({ ...x, t: x.t - d })); }
        n.start = outer.start + (a - winA) / sp;
        n.duration = (b - a) / sp;
        if (sp !== 1) n.speed = (n.speed || 1) * sp;
        if (n.link) { if (!relink.has(n.link)) relink.set(n.link, uid('lnk')); n.link = relink.get(n.link); }
        pieces.push(n);
      }
      if (!pieces.length) continue;
      let dst = null;
      if (itr.kind === 'video') {
        // od ścieżki zagnieżdżenia w dół; zajęte – nowa ścieżka
        for (let i = vIdx; i < p.tracks.length; i++) { const t = p.tracks[i]; if (t.kind === 'video' && pieces.every(c => free(t, c.start, clipEnd(c)))) { dst = t; vIdx = i + 1; break; } }
        if (!dst) { dst = newVideoTrackAt(p, vIdx); vIdx++; }
      } else {
        dst = p.tracks.find(t => t.kind === 'audio' && pieces.every(c => free(t, c.start, clipEnd(c)))) || newAudioTrack(p);
      }
      dst.clips.push(...pieces); sortTrack(dst);
      created.push(...pieces.map(c => c.id));
    }
    // zawartość zostaje w projekcie, dopóki używa jej inny klip
    const used = [...p.tracks, ...Object.values(p.compounds).filter(k => k !== comp).flatMap(k => k.tracks)].some(t => t.clips.some(c => c.type === 'compound' && c.compoundId === comp.id));
    if (!used) delete p.compounds[comp.id];
  }, 'unnest');
  store.select(created);
  pruneSelection();
  return true;
}

/** Długość zawartości zagnieżdżenia (do przycinania klipu). */
export function compoundDuration(p, clip) { return compoundOf(p, clip)?.duration ?? Infinity; }
