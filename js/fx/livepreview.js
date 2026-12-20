// Podgląd przejścia na żywo: najechanie na przejście w bibliotece odtwarza je w podglądzie programu
// na prawdziwym materiale – na cięciu zaznaczonego klipu (albo najbliższym cięciu przy głowicy).
// Projekt się nie zmienia: render idzie z kopii projektu z podmienionym przejściem. Pierwsze przejście
// klatek renderuje silnik (z buforowaniem kopii klatek), kolejne pętle grają z pamięci w tempie projektu.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { clipEnd } from '../core/model.js';
import { TRANSITIONS, DEFAULT_TRANSITION_DURATION } from './registry.js';

const PAD = 0.35;          // s przed i po przejściu
const HOVER_DELAY = 140;   // ms – przeciągnięcie myszą po siatce nie uruchamia podglądu
const MAX_W = 960;         // szerokość kopii klatek

/** Cięcie do podglądu: {track, clip, prev|null}. */
function findCut(p) {
  const fps = p.fps || 30;
  const prevOf = (tr, c) => tr.clips.filter(k => k !== c && k.start < c.start && clipEnd(k) >= c.start - 1 / fps).sort((a, b) => b.start - a.start)[0] || null;
  for (const id of store.selection) {
    const f = store.findClip(id);
    if (f && f.track.kind === 'video') return { track: f.track, clip: f.clip, prev: prevOf(f.track, f.clip) };
  }
  let best = null;
  const t = store.playhead;
  for (const tr of p.tracks) {
    if (tr.kind !== 'video' || tr.hidden || tr.role === 'subtitles') continue;
    for (const c of tr.clips) {
      const prev = prevOf(tr, c);
      if (!prev) continue;
      const d = Math.abs(c.start - t);
      if (!best || d < best.d) best = { track: tr, clip: c, prev, d };
    }
  }
  if (best) return best;
  for (const tr of p.tracks) if (tr.kind === 'video' && !tr.hidden) { const c = tr.clips.find(c => t >= c.start && t < clipEnd(c)) || tr.clips[0]; if (c) return { track: tr, clip: c, prev: null }; }
  return null;
}

let active = null;

/** Start podglądu przejścia type. Zwraca stop(). */
export function startTransitionPreview(type) {
  stopActive();
  if (!TRANSITIONS[type] || store.playing) return () => {};
  const session = { type, stopped: false, timer: 0, raf: 0, overlay: null, frames: [], off: null };
  active = session;
  session.timer = setTimeout(() => run(session).catch(e => { console.warn('[podgląd przejścia]', e); stop(session); }), HOVER_DELAY);
  return () => stop(session);
}
function stopActive() { if (active) stop(active); }

function stop(s) {
  if (s.stopped) return;
  s.stopped = true;
  clearTimeout(s.timer); cancelAnimationFrame(s.raf);
  s.off?.(); s.overlay?.remove(); s.ro?.disconnect();
  for (const f of s.frames) f?.close?.();
  if (active === s) active = null;
  if (s.started) bus.emit('render:request');
}

async function run(s) {
  const p = store.project;
  const cut = findCut(p);
  if (!cut || s.stopped) return;
  const [{ renderPreview, onPreviewDrawn }] = await Promise.all([import('../engine/render.js')]);
  const fps = p.fps || 30;
  const d = Math.min(cut.clip.transitionIn?.duration || DEFAULT_TRANSITION_DURATION, Math.max(0.1, cut.clip.duration));
  const proj = JSON.parse(JSON.stringify(p));
  const tc = proj.tracks.find(t => t.id === cut.track.id).clips.find(c => c.id === cut.clip.id);
  tc.transitionIn = { ...(cut.clip.transitionIn || {}), type: s.type, duration: d };
  const t0 = Math.max(0, cut.clip.start - (cut.prev ? PAD : 0)), t1 = Math.min(clipEnd(cut.clip), cut.clip.start + d + PAD);
  const n = Math.max(2, Math.round((t1 - t0) * fps));
  const times = Array.from({ length: n }, (_, i) => t0 + i / fps);

  // nakładka nad podglądem
  const src = document.getElementById('preview-canvas');
  const stage = document.getElementById('viewer-stage');
  if (!src || !stage) return;
  const scale = Math.min(1, MAX_W / p.width);
  const ov = document.createElement('canvas');
  ov.width = Math.round(p.width * scale); ov.height = Math.round(p.height * scale);
  ov.className = 'kfx-live';
  const badge = document.createElement('div');
  badge.className = 'kfx-live-badge';
  badge.textContent = `Podgląd: ${TRANSITIONS[s.type].label} · ${d.toFixed(1).replace('.', ',')} s${cut.prev ? '' : ' (z czerni)'}`;
  const wrap = document.createElement('div');
  wrap.className = 'kfx-live-wrap';
  wrap.append(ov, badge);
  const place = () => { for (const k of ['left', 'top', 'width', 'height']) wrap.style[k] = src.style[k]; };
  place();
  s.ro = new ResizeObserver(place); s.ro.observe(stage);
  stage.append(wrap);
  s.overlay = wrap; s.started = true;
  const g = ov.getContext('2d');

  // przechwycenie narysowanej klatki (bufor WebGL jest czytelny tylko synchronicznie, zaraz po rysowaniu)
  // Bufor WebGL jest czytelny tylko synchronicznie, zaraz po rysowaniu – kopiujemy każdą narysowaną klatkę,
  // a po udanym renderPreview bierzemy ostatnią (nasza klatka jest rysowana tuż przed jego zakończeniem).
  let last = null;
  s.off = onPreviewDrawn(canvas => {
    if (s.stopped) return;
    const c = document.createElement('canvas'); c.width = ov.width; c.height = ov.height;
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    last = c;
  });
  for (let i = 0; i < n && !s.stopped; i++) {
    let ok = false;
    for (let tries = 0; tries < 3 && !ok && !s.stopped; tries++) ok = await renderPreview(times[i], { project: proj });
    if (ok && last) { s.frames[i] = last; g.drawImage(last, 0, 0); }
    last = null;
    if (store.playing) return stop(s);
  }
  if (s.stopped) return;
  // pętla z pamięci w tempie projektu (+ krótka pauza na końcu)
  const loopDur = n / fps + 0.45;
  const start = performance.now();
  const loop = now => {
    if (s.stopped) return;
    const el = ((now - start) / 1000) % loopDur;
    const i = Math.min(n - 1, Math.floor(el * fps));
    const f = s.frames[i] || s.frames.find(Boolean);
    if (f) g.drawImage(f, 0, 0);
    s.raf = requestAnimationFrame(loop);
  };
  s.raf = requestAnimationFrame(loop);
}

bus.on('playback:state', ({ playing }) => { if (playing) stopActive(); });
bus.on('project:changed', ({ reason }) => { if (reason !== 'live') stopActive(); });
