// Składanie klatki projektu w czasie t: zbiera źródła aktywnych klipów (podgląd lub dokładne) i woła kompozytor.
import { store } from '../core/store.js';
import { activeVideoClips, clipEnd, sourceTimeAt, speedAt, DEFAULT_COLOR } from '../core/model.js';
import { compoundOf, subProject, MAX_NEST_DEPTH } from '../core/compound.js';
import { matteFor } from '../bg/engine.js';
import { Compositor, loadRegistries, templates, warnOnce } from './compositor.js';
import { preloadProjectLuts } from '../fx/lut.js';
import { getPreviewFrame, getExactFrame, beginFrame, endFrame, getImageSync, loadImage } from './frameSource.js';

let previewComp = null;
const comps = new WeakMap();   // canvas -> Compositor
let exactCanvas = null;

export function setPreviewCanvas(canvas) {
  previewComp = compFor(canvas);
  return previewComp;
}
export const previewCompositor = () => previewComp;

// Obserwatorzy narysowanej klatki podglądu (miniatury projektów, wektoroskopy).
// Wołani synchronicznie zaraz po rysowaniu – wtedy bufor WebGL jest jeszcze czytelny (drawImage).
const drawnHooks = new Set();
export function onPreviewDrawn(fn) { drawnHooks.add(fn); return () => drawnHooks.delete(fn); }
function emitDrawn(playing) {
  if (!drawnHooks.size || !previewComp) return;
  for (const fn of drawnHooks) { try { fn(previewComp.canvas, { playing }); } catch (e) { warnOnce('drawnHook', 'hook podglądu', e); } }
}

function compFor(canvas, opts) {
  let c = comps.get(canvas);
  if (!c) { c = new Compositor(canvas, opts); comps.set(canvas, c); }
  return c;
}

// ───────── szablony ─────────
const tplCanvases = { preview: new Map(), exact: new Map() }; // clipId -> OffscreenCanvas

function mediaParamKeys(def) {
  return (def.params || []).filter(p => p.type === 'media').map(p => p.key);
}
function templateParams(def, clip) {
  const d = {};
  for (const p of def.params || []) d[p.key] = p.default;
  return { ...d, ...(clip.params || {}) };
}
async function preloadTemplateImages(def, params) {
  await Promise.all(mediaParamKeys(def).map(k => params[k] ? loadImage(params[k]) : null));
}

function drawTemplate(clip, localT, W, H, cacheName, underlay = null) {
  const def = templates()[clip.templateId];
  if (!def?.draw) { warnOnce('tpl:' + clip.templateId, 'nieznany szablon', clip.templateId); return null; }
  const cache = tplCanvases[cacheName];
  let cv = cache.get(clip.id);
  if (!cv || cv.width !== W || cv.height !== H) { cv = new OffscreenCanvas(W, H); cache.set(clip.id, cv); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  try {
    def.draw(ctx, {
      t: localT, duration: clip.duration, w: W, h: H, params: templateParams(def, clip), getImage: getImageSync,
      underlay: underlay?.image || null, underlaySize: underlay ? { w: underlay.width, h: underlay.height } : null,
    });
  } catch (e) { warnOnce('tpld:' + clip.templateId, 'błąd rysowania szablonu', clip.templateId, e); }
  ctx.restore();
  if (cache.size > 64) for (const k of cache.keys()) { if (k !== clip.id) { cache.delete(k); break; } }
  return { image: cv, width: W, height: H, key: 't' + clip.id, static: false };
}

// ───────── źródło klipu ─────────
/**
 * @param mode 'seek' | 'play' | 'exact'
 * @param hold – klip pokazywany jako stopklatka (poprzedni klip w przejściu)
 */
async function sourceFor(project, clip, localT, mode, ctx) {
  const W = project.width, H = project.height;
  // warstwa korekcyjna: bez własnego obrazu – kompozytor stosuje jej kolor/efekty do tego, co pod nią
  if (clip.type === 'adjust') return { adjust: true, width: W, height: H };
  // klip zagnieżdżony: warstwy jego osi w czasie wewnętrznym (składane przez kompozytor do osobnego bufora)
  if (clip.type === 'compound') {
    const comp = compoundOf(project, clip);
    if (!comp || (ctx.depth || 0) >= MAX_NEST_DEPTH) return null;
    const innerT = (clip.in || 0) + Math.max(0, localT) * (clip.speed || 1);
    const g = await gather(subProject(project, comp), innerT, mode, { closers: ctx.closers, mediaUse: ctx.mediaUse, depth: (ctx.depth || 0) + 1 }, true);
    return { nested: g.layers, width: W, height: H, key: 'n' + clip.id };
  }
  if (clip.type === 'template') {
    const def = templates()[clip.templateId];
    if (def && mode !== 'play') {
      await preloadTemplateImages(def, templateParams(def, clip));
      if (def.prepare) { try { await def.prepare(templateParams(def, clip)); } catch (e) { warnOnce('prep:' + clip.templateId, 'prepare szablonu', e); } }
    }
    // rysowanie odroczone: po zebraniu klatek mediów (podkład = materiał pod szablonem), zob. gather()
    return { deferredTemplate: true, clip, localT, W, H, cacheName: mode === 'exact' ? 'exact' : 'preview' };
  }
  if (!clip.mediaId) return null;
  const m = project.media.find(x => x.id === clip.mediaId);
  if (!m || m.kind === 'audio') return null;
  const srcT = sourceTimeAt(clip, Math.max(0, localT));
  if (mode === 'exact') {
    // osobny strumień dekodowania tylko gdy to samo medium występuje w tej klatce ponownie
    const n = ctx.mediaUse.get(clip.mediaId) || 0; ctx.mediaUse.set(clip.mediaId, n + 1);
    const f = await getExactFrame(clip.mediaId, srcT, { slot: n ? clip.id : '' });
    if (f && !f.static) ctx.closers.push(f);
    if (f && m.kind === 'video') f.opaque = true;
    if (f && clip.bgRemove?.enabled) f.matte = await matteFor(clip, f, srcT, 'exact');
    return f;
  }
  const f = await getPreviewFrame(clip.mediaId, srcT, {
    clipId: clip.id, mode: mode === 'play' ? (ctx.hold ? 'hold' : 'play') : 'seek',
    speed: speedAt(clip, Math.max(0, localT)), fps: project.fps,
  });
  if (f && m.kind === 'video') f.opaque = true;
  if (f && clip.bgRemove?.enabled) { const mt = await matteFor(clip, f, srcT, mode === 'play' ? 'play' : 'seek'); return mt ? { ...f, matte: mt } : f; }
  return f;
}

function prevClipOnTrack(track, clip, fps) {
  let best = null;
  for (const c of track.clips) {
    if (c === clip || c.start >= clip.start) continue;
    if (clipEnd(c) < clip.start - 1 / fps) continue;
    if (!best || c.start > best.start) best = c;
  }
  return best;
}

function transitionParams(tr) {
  const u = {};
  for (const k in tr.params || {}) u['u_' + k] = tr.params[k];
  return u;
}

/** Podczas odtwarzania: przygotuj (seek + pauza) elementy <video> klipów, które zaczną się za chwilę. */
function prerollUpcoming(project, t) {
  for (const tr of project.tracks) {
    if (tr.kind !== 'video' || tr.hidden) continue;
    for (const c of tr.clips) {
      if (c.type !== 'media' || !c.mediaId || !(c.start > t && c.start - t <= 0.75)) continue;
      const m = project.media.find(x => x.id === c.mediaId);
      if (m?.kind !== 'video') continue;
      getPreviewFrame(c.mediaId, c.in || 0, { clipId: c.id, mode: 'preroll', fps: project.fps });
    }
  }
}

/**
 * Podkład dla szablonu: klatka najwyższego aktywnego klipu mediów (wideo/obraz) na ścieżkach wideo
 * PONIŻEJ ścieżki szablonu. Używa źródła już pobranego dla tej warstwy (bez ponownego dekodowania);
 * zamykanie VideoFrame zostaje w gestii `closers` (po narysowaniu kompozycji).
 */
function underlayFor(layers, ti) {
  let best = null, bestTi = Infinity;
  for (const L of layers) {
    if (!(L.ti > ti) || L.ti >= bestTi) continue;
    // w przejściu: klip docelowy, a gdy go brak – poprzedni
    const cand = [L, L.transition?.from].find(x => x && x.clip.type === 'media' && x.src?.image);
    if (cand) { best = cand.src; bestTi = L.ti; }
  }
  return best;
}
function resolveTemplates(layers) {
  const res = (X, ti) => {
    const s = X?.src;
    if (!s?.deferredTemplate) return;
    X.src = drawTemplate(s.clip, s.localT, s.W, s.H, s.cacheName, underlayFor(layers, ti));
  };
  for (const L of layers) { res(L, L.ti); res(L.transition?.from, L.ti); }
}

/** Zbiera warstwy klatki (bez rysowania). */
async function gather(project, t, mode, parentCtx = null, nested = false) {
  const fps = project.fps || 30;
  const act = activeVideoClips(project, t);
  const plans = [];
  const asFrom = new Set();
  for (const { track, clip } of act) {
    const localT = t - clip.start;
    const tr = clip.transitionIn;
    let trans = null;
    if (tr && tr.duration > 0 && localT < tr.duration && clip.type !== 'adjust') {
      const prev = prevClipOnTrack(track, clip, fps);
      let from = null;
      if (prev) {
        asFrom.add(prev.id);
        const pl = t - prev.start;
        const live = pl < prev.duration;
        from = { clip: prev, localT: live ? pl : Math.max(0, prev.duration - 0.5 / fps), hold: !live };
      }
      trans = { type: tr.type, progress: Math.min(1, Math.max(0, localT / tr.duration)), from, params: transitionParams(tr) };
    }
    plans.push({ clip, localT, trans, ti: project.tracks.indexOf(track) });
  }
  const ctx = parentCtx || { closers: [], mediaUse: new Map(), depth: 0 };
  const layers = [];
  const jobs = [];
  for (const p of plans) {
    if (asFrom.has(p.clip.id)) continue; // narysuje się w przejściu
    const L = { clip: p.clip, localT: p.localT, src: null, transition: null, ti: p.ti };
    jobs.push(sourceFor(project, p.clip, p.localT, mode, ctx).then(s => { L.src = s; }));
    if (p.trans) {
      L.transition = { type: p.trans.type, progress: p.trans.progress, params: p.trans.params, from: null };
      const f = p.trans.from;
      if (f) {
        const FL = { clip: f.clip, localT: f.localT, src: null };
        L.transition.from = FL;
        jobs.push(sourceFor(project, f.clip, f.localT, mode, { ...ctx, hold: f.hold })
          .then(s => { FL.src = s; }));
      }
    }
    layers.push(L);
  }
  await Promise.all(jobs);
  resolveTemplates(layers);
  if (mode === 'play' && !nested) prerollUpcoming(project, t);
  return { layers, closers: ctx.closers };
}

/** Wspólne: zbiera źródła i rysuje kompozytorem. */
async function renderWith(comp, project, t, mode) {
  await loadRegistries();
  if (mode === 'exact') await preloadProjectLuts(project); // eksport: LUT-y muszą być gotowe przed pierwszą klatką
  if (mode !== 'exact') beginFrame();
  let g;
  try { g = await gather(project, t, mode); }
  finally { if (mode !== 'exact') endFrame(); }
  return { g, draw: () => { try { comp.render(project, g.layers); } finally { for (const c of g.closers) c.close(); } } };
}

/**
 * Renderuje kompozycję w czasie t.
 * @param {number} t
 * @param {{exact?:boolean, canvas?:HTMLCanvasElement|OffscreenCanvas, project?:object, hideTrackRoles?:string[]}} opts
 * @returns {Promise<HTMLCanvasElement|OffscreenCanvas>}
 */
let foreignExactAt = -1e9;
/** Czy ktoś inny niż cache renderu (np. eksport) używał właśnie dokładnego renderu – cache wtedy czeka. */
export const exactBusy = () => performance.now() - foreignExactAt < 2500;

export async function renderAt(t, { exact = false, canvas = null, project = store.project, hideTrackRoles = null, cacheWork = false } = {}) {
  if (exact && !cacheWork) foreignExactAt = performance.now();
  // Ukrycie ścieżek o danej roli (np. 'subtitles' – eksport z przekadrowaniem rysuje napisy osobno w rozdzielczości wyjścia).
  if (hideTrackRoles?.length && project.tracks.some(tr => hideTrackRoles.includes(tr.role))) {
    project = { ...project, tracks: project.tracks.map(tr => hideTrackRoles.includes(tr.role) ? { ...tr, hidden: true } : tr) };
  }
  let comp;
  if (canvas) comp = compFor(canvas, { preserveDrawingBuffer: true });
  else if (exact) {
    if (!exactCanvas || exactCanvas.width !== project.width || exactCanvas.height !== project.height) {
      exactCanvas = new OffscreenCanvas(project.width, project.height);
    }
    comp = compFor(exactCanvas, { preserveDrawingBuffer: true });
  } else {
    comp = previewComp;
    if (!comp) throw new Error('Silnik nie zainicjowany (initEngine)');
  }
  const r = await renderWith(comp, project, t, exact ? 'exact' : 'seek');
  r.draw();
  return comp.canvas;
}

// ───────── podgląd z odrzucaniem starych klatek ─────────
let previewToken = 0;
/**
 * Render podglądu. playing=true – nie czeka na seeki (wideo grają natywnie).
 * @returns {Promise<boolean>} czy klatka została narysowana (false = nowsza prośba ją zastąpiła)
 */
let rcache = null;
import('./rcache.js').then(m => { rcache = m; m.initRenderCache(); }).catch(e => console.warn('[engine] cache renderu niedostępny', e));

export async function renderPreview(t, { playing = false, project = store.project } = {}) {
  if (!previewComp) return false;
  const token = ++previewToken;
  // Odtwarzanie ciężkiego fragmentu: gotowa klatka z cache renderu (bez składania warstw).
  const cached = playing ? rcache?.cachedFrame(t, project) : null;
  if (cached) {
    previewComp.drawImageFull(cached, project.width, project.height);
    prerollUpcoming(project, t);
    emitDrawn(playing);
    return true;
  }
  const r = await renderWith(previewComp, project, t, playing ? 'play' : 'seek');
  if (token !== previewToken) { for (const c of r.g.closers) c.close(); return false; }
  if (compare) { try { compare.comp.render(project, beforeLayers(r.g.layers)); } catch (e) { warnOnce('compare', 'podgląd przed/po', e); } }
  r.draw();
  emitDrawn(playing);
  return true;
}

// ───────── podgląd „przed / po” ─────────
// Drugi kompozytor rysuje tę samą klatkę bez korekcji koloru i efektów (na tych samych źródłach),
// a interfejs (js/viewer/overlays.js) pokazuje go nad podglądem z przesuwanym podziałem.
let compare = null; // {comp, only:Set<clipId>|null}
/** Włącza (canvas) lub wyłącza (null) podgląd „przed”. only – ograniczenie do wybranych klipów (null = wszystkie). */
export function setPreviewCompare(canvas, { only = null } = {}) {
  compare = canvas ? { comp: compFor(canvas), only: only?.length ? new Set(only) : null } : null;
}
const FX_PATH = /^(color|effects)\./;
function neutralClip(clip) {
  if (!clip || (compare.only && !compare.only.has(clip.id))) return clip;
  const kf = {};
  for (const [k, v] of Object.entries(clip.keyframes || {})) if (!FX_PATH.test(k)) kf[k] = v;
  return { ...clip, color: DEFAULT_COLOR(), effects: [], keyframes: kf };
}
function beforeLayers(layers) {
  return layers.map(L => ({
    ...L, clip: neutralClip(L.clip),
    transition: L.transition && { ...L.transition, from: L.transition.from && { ...L.transition.from, clip: neutralClip(L.transition.from.clip) } },
  }));
}
