// Panel „Śledzenie” w inspektorze + nakładka na podglądzie (ramki śledzonych obiektów, rysowanie zaznaczenia).
// Kontrakt: renderTrackPanel(el, clip); followControl(clipId, effect) – wybór śledzenia dla obszaru efektu.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { clipEnd, createClip } from '../core/model.js';
import { h, timecode, rafBatch } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { section, button, select, toast, textInput } from '../ui/widgets.js';
import {
  allTrackers, findTracker, trackerPoint, sourceToProject, projectToSource, srcTimeOf, sampleAt, mergeSamples,
  coverage, TRACKER_COLORS, followOffset,
} from './core.js';

const REGION_TYPES = new Set(['maska', 'rozmycie-obszaru', 'maska-rysowana']);
let job = null; // {clipId, trackerId, ctrl, progress, label}

// ───────────────────────── nakładka na podglądzie ─────────────────────────
let ov = null; // {cv, focus:clipId|null, drawing}
function ensureOverlay() {
  if (ov) return ov;
  const stage = document.getElementById('viewer-stage'), canvas = document.getElementById('preview-canvas');
  if (!stage || !canvas) return null;
  const cv = h('canvas.trk-ov');
  stage.append(cv);
  ov = { cv, canvas, focus: null, drawing: null };
  const redraw = rafBatch(drawOverlay);
  for (const ev of ['project:changed', 'playhead:changed', 'selection:changed', 'playback:state']) bus.on(ev, redraw);
  new ResizeObserver(redraw).observe(canvas);
  new MutationObserver(redraw).observe(canvas, { attributes: true, attributeFilter: ['style'] });
  ov.redraw = redraw;
  return ov;
}
const view = () => {
  const c = ov.canvas, p = store.project;
  const w = parseFloat(c.style.width) || c.clientWidth;
  return { k: w / p.width, left: parseFloat(c.style.left) || 0, top: parseFloat(c.style.top) || 0, W: p.width, H: p.height };
};

function drawOverlay() {
  if (!ov) return;
  const { cv } = ov, v = view();
  Object.assign(cv.style, { left: v.left + 'px', top: v.top + 'px', width: v.W * v.k + 'px', height: v.H * v.k + 'px' });
  const dpr = devicePixelRatio || 1, Wd = Math.round(v.W * v.k * dpr), Hd = Math.round(v.H * v.k * dpr);
  if (cv.width !== Wd || cv.height !== Hd) { cv.width = Wd; cv.height = Hd; }
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, Wd, Hd);
  const show = ov.focus && !store.playing;
  cv.hidden = !show && !ov.drawing;
  if (!show) return;
  const f = store.findClip(ov.focus);
  if (!f) return;
  const P = store.project, clip = f.clip;
  const S = v.k * dpr, toScr = p => [(p.x + v.W / 2) * S, (p.y + v.H / 2) * S];
  const inClip = store.playhead >= clip.start && store.playhead < clipEnd(clip);
  const lt = Math.min(Math.max(store.playhead - clip.start, 0), clip.duration);
  for (const tr of clip.trackers || []) {
    if (!tr.samples?.length) continue;
    const col = tr.color || TRACKER_COLORS[0];
    // ścieżka: ±2 s wokół głowicy
    ctx.beginPath();
    let first = true;
    const s0 = srcTimeOf(clip, lt), sp = clip.speed || 1;
    for (const smp of tr.samples) {
      if (Math.abs(smp[0] - s0) > 2 * sp) continue;
      const l = (smp[0] - (clip.in || 0)) / sp;
      if (l < 0 || l > clip.duration) continue;
      const [x, y] = toScr(sourceToProject(P, clip, l, smp[1], smp[2]));
      if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = col; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (!inClip) continue;
    const s = sampleAt(tr, s0);
    if (!s) continue;
    const c = sourceToProject(P, clip, lt, s.x, s.y);
    const a = sourceToProject(P, clip, lt, s.x - tr.w / 2, s.y - tr.h / 2), b = sourceToProject(P, clip, lt, s.x + tr.w / 2, s.y + tr.h / 2);
    const [cx, cy] = toScr(c), [ax, ay] = toScr(a), [bx, by] = toScr(b);
    const weak = s.edge || s.conf < 0.5;
    ctx.strokeStyle = col; ctx.lineWidth = 2 * dpr; ctx.setLineDash(weak ? [5 * dpr, 4 * dpr] : []);
    ctx.strokeRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(cx, cy, 3.5 * dpr, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.font = `600 ${11 * dpr}px Inter, system-ui, sans-serif`; ctx.fillStyle = col;
    ctx.fillText(tr.name + (s.edge ? ' · poza zakresem' : weak ? ' · niepewne' : ''), Math.min(ax, bx), Math.min(ay, by) - 5 * dpr);
  }
}
export function setOverlayFocus(clipId) { if (!ensureOverlay()) return; ov.focus = clipId; ov.redraw(); }

/** Rysowanie prostokąta na podglądzie. Zwraca {x,y,w,h} (px projektu, x/y = środek) albo null (Esc). */
function drawRect(hint) {
  if (!ensureOverlay()) return Promise.resolve(null);
  return new Promise(res => {
    const v0 = view();
    const layer = h('div.trk-draw', { style: { left: v0.left + 'px', top: v0.top + 'px', width: v0.W * v0.k + 'px', height: v0.H * v0.k + 'px' } },
      h('div.trk-draw-hint', hint), h('div.trk-draw-box', { hidden: true }));
    ov.canvas.parentElement.append(layer);
    ov.drawing = true;
    const box = layer.querySelector('.trk-draw-box');
    let a = null;
    const pt = e => { const r = layer.getBoundingClientRect(), v = view(); return { x: (e.clientX - r.left) / v.k - v.W / 2, y: (e.clientY - r.top) / v.k - v.H / 2, sx: e.clientX - r.left, sy: e.clientY - r.top }; };
    const done = val => { layer.remove(); ov.drawing = false; removeEventListener('keydown', key, true); ov.redraw(); res(val); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(null); } };
    addEventListener('keydown', key, true);
    layer.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); layer.setPointerCapture(e.pointerId); a = pt(e); box.hidden = false; });
    layer.addEventListener('pointermove', e => {
      if (!a) return; const b = pt(e);
      Object.assign(box.style, { left: Math.min(a.sx, b.sx) + 'px', top: Math.min(a.sy, b.sy) + 'px', width: Math.abs(b.sx - a.sx) + 'px', height: Math.abs(b.sy - a.sy) + 'px' });
    });
    layer.addEventListener('pointerup', e => {
      if (!a) return; const b = pt(e);
      const w = Math.abs(b.x - a.x), hh = Math.abs(b.y - a.y);
      if (w < 6 || hh < 6) { a = null; box.hidden = true; return; } // przypadkowy klik – rysuj dalej
      done({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w, h: hh });
    });
  });
}

/** Klik na podglądzie → punkt w px projektu (pipeta). */
export function pickPoint(hint) {
  if (!ensureOverlay()) return Promise.resolve(null);
  return new Promise(res => {
    const v0 = view();
    const layer = h('div.trk-draw.pick', { style: { left: v0.left + 'px', top: v0.top + 'px', width: v0.W * v0.k + 'px', height: v0.H * v0.k + 'px' } }, h('div.trk-draw-hint', hint));
    ov.canvas.parentElement.append(layer);
    const done = val => { layer.remove(); removeEventListener('keydown', key, true); res(val); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(null); } };
    addEventListener('keydown', key, true);
    layer.addEventListener('pointerdown', e => {
      if (e.button !== 0) return; e.preventDefault();
      const r = layer.getBoundingClientRect(), v = view();
      done({ x: (e.clientX - r.left) / v.k - v.W / 2, y: (e.clientY - r.top) / v.k - v.H / 2 });
    });
  });
}

// ───────────────────────── śledzenie ─────────────────────────
const getClip = id => store.findClip(id)?.clip;
const mediaOf = clip => store.project.media.find(m => m.id === clip?.mediaId);
const localNow = clip => Math.min(Math.max(store.playhead - clip.start, 0), Math.max(0, clip.duration - 1e-3));

async function newTracker(clipId) {
  const clip = getClip(clipId); if (!clip) return;
  if (store.playhead < clip.start || store.playhead >= clipEnd(clip)) store.setPlayhead(clip.start + Math.min(0.5, clip.duration / 2));
  setOverlayFocus(clipId);
  const r = await drawRect('Obrysuj obiekt do śledzenia (np. twarz, tablicę, produkt) · Esc anuluje');
  if (!r) return;
  const c = getClip(clipId); if (!c) return;
  const lt = localNow(c), P = store.project;
  const a = projectToSource(P, c, lt, r.x - r.w / 2, r.y - r.h / 2), b = projectToSource(P, c, lt, r.x + r.w / 2, r.y + r.h / 2);
  const ctr = projectToSource(P, c, lt, r.x, r.y);
  const n = (c.trackers || []).length;
  const tr = { id: uid('trk'), name: 'Obiekt ' + (allTrackers(P).length + 1), color: TRACKER_COLORS[n % TRACKER_COLORS.length],
    w: Math.abs(b.u - a.u), h: Math.abs(b.v - a.v), samples: [[+srcTimeOf(c, lt).toFixed(5), ctr.u, ctr.v, 1]] };
  store.update(p => { const cl = p.tracks.flatMap(t => t.clips).find(x => x.id === clipId); (cl.trackers ||= []).push(tr); }, 'tracker-add');
  await runTracking(clipId, tr.id, 'both');
}

/** Śledzi od głowicy: 'fwd' do końca klipu, 'back' do początku, 'both' – najpierw do przodu, potem wstecz. */
export async function runTracking(clipId, trackerId, dirs = 'fwd') {
  if (job) { toast('Śledzenie już trwa – zatrzymaj je albo poczekaj.', { kind: 'warn' }); return; }
  const clip = getClip(clipId), tr = clip?.trackers?.find(t => t.id === trackerId);
  if (!clip || !tr) return;
  const { trackObject } = await import('./tracker.js');
  const lt = localNow(clip), s0 = srcTimeOf(clip, lt);
  const cur = sampleAt(tr, s0);
  if (!cur) return;
  const box = { x: cur.x, y: cur.y, w: tr.w, h: tr.h };
  const step = (clip.speed || 1) / (store.project.fps || 30);
  const sIn = clip.in || 0, sOut = srcTimeOf(clip, clip.duration);
  const ctrl = new AbortController();
  job = { clipId, trackerId, ctrl, progress: 0, label: 'Przygotowanie…' };
  setOverlayFocus(clipId);
  bus.emit('track:job', { ...job });
  bus.emit('project:changed', { reason: 'tracker-ui' }); // panel pokaże pasek postępu
  store.beginGesture();
  let fresh = [], lost = false, stopped = false;
  const passes = dirs === 'both' ? ['fwd', 'back'] : [dirs];
  try {
    for (const [pi, d] of passes.entries()) {
      const to = d === 'fwd' ? sOut - step * 0.5 : sIn;
      if (Math.abs(to - s0) < step) continue;
      const base = fresh;
      const r = await trackObject({
        mediaId: clip.mediaId, box, from: s0, to, step, signal: ctrl.signal,
        onProgress: (samples, info) => {
          job.progress = (pi + info.i / info.n) / passes.length;
          job.label = `${d === 'fwd' ? 'Do przodu' : 'Wstecz'} · ${timecode(clip.start + ((info.s - sIn) / (clip.speed || 1)), store.project.fps)} · pewność ${Math.round(info.conf * 100)}%`;
          const part = d === 'back' ? samples.slice().reverse() : samples;
          store.live(() => { const t = getClip(clipId)?.trackers?.find(x => x.id === trackerId); if (t) t.samples = mergeSamples(tr.samples, mergeSamples(base, part)); });
          bus.emit('track:job', { ...job });
        },
      });
      fresh = mergeSamples(fresh, r.samples);
      lost ||= r.lost; stopped ||= r.stopped;
      if (r.stopped) break;
    }
    store.live(() => { const t = getClip(clipId)?.trackers?.find(x => x.id === trackerId); if (t) t.samples = mergeSamples(tr.samples, fresh); });
  } catch (e) {
    console.error(e); toast('Śledzenie nie powiodło się: ' + (e.message || e), { kind: 'error' });
  } finally {
    store.commitGesture();
    job = null;
    bus.emit('track:job', null);
    bus.emit('project:changed', { reason: 'tracker' });
  }
  if (lost) toast('Obiekt zgubiony (zasłonięty albo wyszedł z kadru). Przewiń dalej i użyj „Popraw tutaj”.', { kind: 'warn', ms: 5000 });
  else if (!stopped) toast('Śledzenie gotowe: ' + fresh.length + ' klatek', { kind: 'ok' });
}

async function correctHere(clipId, trackerId) {
  const clip = getClip(clipId); if (!clip) return;
  setOverlayFocus(clipId);
  const r = await drawRect('Obrysuj obiekt w tej klatce – śledzenie ruszy stąd dalej · Esc anuluje');
  if (!r) return;
  const c = getClip(clipId), lt = localNow(c), P = store.project;
  const ctr = projectToSource(P, c, lt, r.x, r.y);
  const a = projectToSource(P, c, lt, r.x - r.w / 2, r.y - r.h / 2), b = projectToSource(P, c, lt, r.x + r.w / 2, r.y + r.h / 2);
  const s = +srcTimeOf(c, lt).toFixed(5);
  store.update(() => {
    const t = getClip(clipId)?.trackers?.find(x => x.id === trackerId); if (!t) return;
    t.w = Math.abs(b.u - a.u); t.h = Math.abs(b.v - a.v);
    t.samples = t.samples.filter(x => x[0] < s - 1e-4); t.samples.push([s, ctr.u, ctr.v, 1]);
  }, 'tracker-fix');
  await runTracking(clipId, trackerId, 'fwd');
}

// ───────────────────────── szybkie akcje ─────────────────────────
function blurObject(clipId, trackerId) {
  const clip = getClip(clipId), tr = clip?.trackers?.find(t => t.id === trackerId); if (!tr) return;
  const lt = localNow(clip), sp = sampleAt(tr, srcTimeOf(clip, lt)); if (!sp) return;
  const ref = trackerPoint(store.project, trackerId, clip.start + lt);
  store.update(() => {
    const c = getClip(clipId);
    c.effects ||= [];
    c.effects.push({ id: uid('fx'), type: 'rozmycie-obszaru', enabled: true,
      params: { shape: 1, x: sp.x, y: sp.y, w: Math.min(1.5, tr.w * 1.35), h: Math.min(1.5, tr.h * 1.35), angle: 0, feather: 0.03, invert: 0, radius: 34, mode: 0 },
      follow: { trackerId, ref: { x: ref.x, y: ref.y } } });
  }, 'tracker-blur');
  toast('Dodano rozmycie podążające za obiektem (zakładka Efekty).', { kind: 'ok' });
}

async function addFollowingText(clipId, trackerId) {
  const clip = getClip(clipId); if (!clip) return;
  const { addTemplateClip } = await import('../templates/panel.js');
  const t = Math.max(store.playhead, clip.start);
  const id = await addTemplateClip('tag-podazajacy', { start: t });
  if (!id) return;
  const ref = trackerPoint(store.project, trackerId, t);
  store.update(() => {
    const c = getClip(id); if (!c) return;
    c.duration = Math.max(0.5, Math.min(c.duration, clipEnd(clip) - t) || c.duration);
    // etykieta tuż nad obiektem: szablon rysuje ją w środku kadru, przesuwamy ją na obiekt
    c.transform.x = Math.round(ref.x); c.transform.y = Math.round(ref.y - 0.6 * store.project.height * (findTracker(store.project, trackerId)?.tracker.h || 0.1));
    c.follow = { trackerId, ref: { x: ref.x, y: ref.y } };
  }, 'tracker-text');
  store.select([id]);
}

// ───────────────────────── podążanie ─────────────────────────
function trackerOptions(excludeClipId) {
  const opts = [{ value: '', label: 'Nie podąża' }];
  for (const { tracker, clip } of allTrackers(store.project)) {
    if (clip.id === excludeClipId || !tracker.samples?.length) continue;
    opts.push({ value: tracker.id, label: `${tracker.name} · ${clip.name || 'klip'}` });
  }
  return opts;
}
function setClipFollow(clipId, trackerId) {
  store.update(() => {
    const c = getClip(clipId); if (!c) return;
    if (!trackerId) {
      // zostaw klip tam, gdzie teraz widać (wlicz bieżące przesunięcie)
      if (c.follow) { const fo = followOffset(store.project, c, localNow(c)); c.transform.x = Math.round(c.transform.x + fo.x); c.transform.y = Math.round(c.transform.y + fo.y); }
      delete c.follow; return;
    }
    const t = Math.min(Math.max(store.playhead, c.start), clipEnd(c));
    const ref = trackerPoint(store.project, trackerId, t);
    if (!ref) return;
    c.follow = { trackerId, ref: { x: ref.x, y: ref.y } };
  }, 'follow');
}
function setEffectFollow(clipId, effectId, trackerId) {
  store.update(() => {
    const c = getClip(clipId), e = c?.effects?.find(x => x.id === effectId); if (!e) return;
    if (!trackerId) { delete e.follow; return; }
    const t = Math.min(Math.max(store.playhead, c.start), clipEnd(c));
    const ref = trackerPoint(store.project, trackerId, t);
    if (ref) e.follow = { trackerId, ref: { x: ref.x, y: ref.y } };
  }, 'follow');
}

/** Wybór śledzenia dla obszaru efektu (karta efektu w zakładce Efekty). */
export function followControl(clipId, effect) {
  const opts = trackerOptions(null);
  if (opts.length < 2) {
    return h('div.trk-follow-hint', icon('track', 14), h('span', 'Obszar może jechać za obiektem – policz śledzenie w zakładce „Śledzenie”.'),
      h('button.trk-link', { type: 'button', onclick: () => bus.emit('ui:inspector-tab', { tab: 'track' }) }, 'Otwórz'));
  }
  return select({ label: 'Podąża za obiektem', options: opts, value: effect.follow?.trackerId || '', onChange: v => setEffectFollow(clipId, effect.id, v) });
}

// ───────────────────────── panel ─────────────────────────
export function renderTrackPanel(el, clip) {
  ensureCss();
  const root = h('div.trk-panel');
  el.replaceChildren(root);
  if (!clip) return;
  setOverlayFocus(clip.id);
  const m = mediaOf(clip);
  const canTrack = clip.type === 'media' && m?.kind === 'video';

  // — śledzenie obiektu w tym klipie
  const sec = section('Śledzenie obiektu');
  if (canTrack) {
    sec.append(h('p.trk-hint', 'Zaznacz obiekt w kadrze – Kadr znajdzie go w każdej klatce klipu. Potem tekst, grafika, maska albo rozmycie mogą za nim jechać.'));
    const busy = job?.clipId === clip.id;
    sec.append(button('Zaznacz obiekt na podglądzie', () => newTracker(clip.id), { variant: 'primary', icon: 'target' }));
    if (job) sec.append(progressBox());
    const list = h('div.trk-list');
    for (const tr of clip.trackers || []) {
      const cov = coverage(tr);
      const pct = cov ? Math.round(100 * Math.min(1, (cov.to - cov.from) / Math.max(1e-3, (clip.duration * (clip.speed || 1))))) : 0;
      const weak = tr.samples?.filter(s => (s[3] ?? 1) < 0.5).length || 0;
      const name = h('input.trk-name', { type: 'text', value: tr.name, spellcheck: false, title: 'Nazwa' });
      name.addEventListener('keydown', e => e.stopPropagation());
      name.addEventListener('change', () => store.update(() => { const t = getClip(clip.id)?.trackers?.find(x => x.id === tr.id); if (t) t.name = name.value.trim() || t.name; }, 'tracker-name'));
      const dis = !!job;
      list.append(h('div.trk-item',
        h('div.trk-item-head', h('span.trk-dot', { style: { background: tr.color } }), name,
          h('button.trk-x', { type: 'button', title: 'Usuń śledzenie', onclick: () => removeTracker(clip.id, tr.id) }, icon('trash', 14))),
        h('div.trk-meta', cov ? `${cov.n} klatek · ${pct}% klipu${weak ? ` · ${weak} niepewnych` : ''}` : 'brak danych'),
        h('div.trk-actions',
          button('Wstecz', () => runTracking(clip.id, tr.id, 'back'), { small: true, icon: 'chevL', title: 'Śledź od głowicy do początku klipu' }),
          button('Dalej', () => runTracking(clip.id, tr.id, 'fwd'), { small: true, icon: 'chevR', title: 'Śledź od głowicy do końca klipu' }),
          button('Popraw tutaj', () => correctHere(clip.id, tr.id), { small: true, icon: 'target', title: 'Obrysuj obiekt w bieżącej klatce i śledź dalej' })),
        h('div.trk-actions',
          button('Rozmyj obiekt', () => blurObject(clip.id, tr.id), { small: true, icon: 'eyeOff', title: 'Dodaje „Rozmycie obszaru” jadące za obiektem' }),
          button('Etykieta przy obiekcie', () => addFollowingText(clip.id, tr.id), { small: true, icon: 'text', title: 'Dodaje podpis, który jedzie za obiektem' }))));
      if (dis) list.lastChild.querySelectorAll('button').forEach(b => { if (!b.classList.contains('trk-x')) b.disabled = true; });
    }
    if (!(clip.trackers || []).length) list.append(h('div.trk-empty', icon('track', 22), h('span', 'Brak śledzonych obiektów w tym klipie.')));
    sec.append(list);
    if (busy) sec.querySelector('.k-btn-primary').disabled = true;
  } else {
    sec.append(h('p.trk-hint', clip.type === 'template'
      ? 'Szablon nie ma własnego obrazu do śledzenia – ale może jechać za obiektem z innego klipu (niżej).'
      : 'Śledzenie działa na klipach wideo.'));
  }
  root.append(sec);

  // — podążanie całego klipu
  const fsec = section('Podąża za obiektem');
  const opts = trackerOptions(clip.id);
  if (opts.length < 2) fsec.append(h('p.trk-hint', 'Najpierw policz śledzenie na klipie wideo z obiektem. Potem wybierz je tutaj – ten klip (np. tekst, strzałka, logo) pojedzie razem z obiektem.'));
  else {
    fsec.append(select({ label: 'Cały klip jedzie za', options: opts, value: clip.follow?.trackerId || '', onChange: v => setClipFollow(clip.id, v) }));
    if (clip.follow) fsec.append(h('p.trk-hint', 'Położenie ustawione na podglądzie jest zachowane jako odstęp od obiektu. Przesuń klip ramką, żeby zmienić odstęp.'));
  }
  root.append(fsec);

  // — efekty z obszarem
  const regs = (clip.effects || []).filter(e => REGION_TYPES.has(e.type));
  if (regs.length && allTrackers(store.project).some(x => x.tracker.samples?.length)) {
    const esec = section('Obszary efektów');
    for (const e of regs) {
      const lab = { maska: 'Maska kształtu', 'rozmycie-obszaru': 'Rozmycie obszaru', 'maska-rysowana': 'Maska rysowana' }[e.type];
      esec.append(select({ label: lab, options: trackerOptions(null), value: e.follow?.trackerId || '', onChange: v => setEffectFollow(clip.id, e.id, v) }));
    }
    root.append(esec);
  }
}

function removeTracker(clipId, trackerId) {
  if (job?.trackerId === trackerId) job.ctrl.abort();
  store.update(p => {
    const c = getClip(clipId); if (c) c.trackers = (c.trackers || []).filter(t => t.id !== trackerId);
    // odepnij wszystko, co za nim jechało (zostaw w bieżącym miejscu)
    for (const tr of p.tracks) for (const cl of tr.clips) {
      if (cl.follow?.trackerId === trackerId) delete cl.follow;
      for (const e of cl.effects || []) if (e.follow?.trackerId === trackerId) delete e.follow;
    }
  }, 'tracker-remove');
}

function progressBox() {
  const fill = h('div.trk-fill'), lab = h('span.trk-plabel');
  const stop = button('Zatrzymaj', () => job?.ctrl.abort(), { small: true, variant: 'ghost' });
  const el = h('div.trk-progress', h('div.trk-bar', fill), h('div.trk-prow', lab, stop));
  const upd = j => { if (!j) { el.remove(); return; } fill.style.width = Math.round(j.progress * 100) + '%'; lab.textContent = j.label; };
  upd(job);
  const off = bus.on('track:job', j => { if (!el.isConnected) { off?.(); return; } upd(j); });
  return el;
}

// panel przerysowuje się przy project:changed – postęp trzyma własny pasek
bus.on('track:job', j => { if (!j) ov?.redraw?.(); });
bus.on('ui:inspector-tab', ({ tab }) => { if (tab && tab !== 'track') setOverlayFocus(null); });
bus.on('selection:changed', ({ clipIds }) => { if (ov && !clipIds?.includes(ov.focus) && !job) setOverlayFocus(null); });

let cssDone = false;
function ensureCss() {
  if (cssDone) return; cssDone = true;
  if (!document.querySelector('link[href$="css/pro.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../css/pro.css', import.meta.url).href }));
}
