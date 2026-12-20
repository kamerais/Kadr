// Kadr – klipy zagnieżdżone (compound) i warstwy korekcyjne: wspólne helpery modelu.
//
// project.compounds = { [id]: {id, name, duration, tracks:[…zwykłe ścieżki z klipami, czas od 0…]} }
// Klip zagnieżdżony: {type:'compound', compoundId, start, in, duration, speed, transform, color, effects, audio…} –
//   pokazuje fragment [in, in + duration·speed) swojej osi; obraz składany jak mały projekt, dźwięk grany przez mikser.
// Warstwa korekcyjna: {type:'adjust'} na ścieżce wideo – jej kolor i efekty działają na wszystko POD nią (krycie = siła).

export const MAX_NEST_DEPTH = 4;

export const compoundOf = (p, clip) => (clip?.type === 'compound' ? p.compounds?.[clip.compoundId] || null : null);

/** „Projekt” z zawartością zagnieżdżenia (te same media, rozmiar i fps). */
export function subProject(p, comp) {
  return { ...p, tracks: comp.tracks, markers: [] };
}

/** Czy zagnieżdżenie (pośrednio) zawiera samo siebie – zabezpieczenie przed nieskończoną rekurencją. */
export function containsCompound(p, comp, targetId, depth = 0) {
  if (!comp || depth > MAX_NEST_DEPTH) return true;
  for (const tr of comp.tracks) for (const c of tr.clips) {
    if (c.type !== 'compound') continue;
    if (c.compoundId === targetId) return true;
    if (containsCompound(p, p.compounds?.[c.compoundId], targetId, depth + 1)) return true;
  }
  return false;
}

/** Wszystkie media użyte w projekcie, także wewnątrz zagnieżdżeń. */
export function usesMedia(p, mediaId) {
  if (p.tracks.some(t => t.clips.some(c => c.mediaId === mediaId))) return true;
  return Object.values(p.compounds || {}).some(k => k.tracks.some(t => t.clips.some(c => c.mediaId === mediaId)));
}

const dbToGainDb = (a, b) => (a ?? 0) + (b ?? 0);

/**
 * Klipy dźwiękowe zagnieżdżenia przeliczone na czas osi głównej (wirtualne kopie z id `${outer.id}~${inner.id}`).
 * @param isAudible(track, clip, project) – ten sam filtr co dla zwykłych klipów
 */
export function flattenCompoundAudio(p, track, outer, isAudible, depth = 0) {
  const comp = compoundOf(p, outer);
  if (!comp || depth > MAX_NEST_DEPTH) return [];
  const sub = subProject(p, comp);
  const cs = outer.speed || 1, winA = outer.in || 0, winB = winA + outer.duration * cs;
  const out = [];
  const anySolo = comp.tracks.some(t => t.solo);
  for (const itr of comp.tracks) {
    if (itr.muted || (anySolo && !itr.solo)) continue;
    for (const ic of itr.clips) {
      const icEnd = ic.start + ic.duration;
      const a = Math.max(ic.start, winA), b = Math.min(icEnd, winB);
      if (b - a <= 1e-4) continue;
      const ics = ic.speed || 1;
      const v = {
        ...ic,
        id: `${outer.id}~${ic.id}`,
        start: outer.start + (a - winA) / cs,
        in: (ic.in || 0) + (a - ic.start) * ics,
        duration: (b - a) / cs,
        speed: ics * cs,
        audio: { ...(ic.audio || {}) },
        keyframes: {},
      };
      // keyframe'y głośności/panoramy: przesunięte o obcięty początek i przeskalowane prędkością zagnieżdżenia
      for (const k of ['audio.gainDb', 'audio.pan']) {
        const kf = ic.keyframes?.[k];
        if (kf?.length) v.keyframes[k] = kf.map(f => ({ ...f, t: (f.t - (a - ic.start)) / cs }));
      }
      v.audio.gainDb = dbToGainDb(dbToGainDb(ic.audio?.gainDb, itr.gainDb), outer.audio?.gainDb);
      v.audio.mute = !!(ic.audio?.mute || outer.audio?.mute);
      if (a > ic.start + 1e-4) v.audio.fadeIn = 0;
      if (b < icEnd - 1e-4) v.audio.fadeOut = 0;
      // wyciszenia samego zagnieżdżenia na jego krawędziach
      const oA = outer.audio || {};
      if (oA.fadeIn > 0 && Math.abs(v.start - outer.start) < 1e-4) v.audio.fadeIn = Math.max(v.audio.fadeIn || 0, Math.min(oA.fadeIn, v.duration));
      if (oA.fadeOut > 0 && Math.abs(v.start + v.duration - (outer.start + outer.duration)) < 1e-4) v.audio.fadeOut = Math.max(v.audio.fadeOut || 0, Math.min(oA.fadeOut, v.duration));
      if (ic.type === 'compound') out.push(...flattenCompoundAudio(sub, track, v, isAudible, depth + 1));
      else if (isAudible(itr, ic, sub)) out.push({ track, clip: v });
    }
  }
  return out;
}
