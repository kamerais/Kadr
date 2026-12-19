// Narzędzia efektów na podglądzie: pipeta i auto-wykrywanie koloru kluczowania, edytor maski rysowanej.
// Kontrakt: effectTools(clipId, effect, def) → element z przyciskami (karta efektu w zakładce Efekty) albo null.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { clipEnd } from '../core/model.js';
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/widgets.js';
import { projectToSource, sourceToProject, srcTimeOf, effectShift } from '../track/core.js';
import { maskOutline } from './registry.js';

const getClip = id => store.findClip(id)?.clip;
const getEff = (clipId, effId) => getClip(clipId)?.effects?.find(e => e.id === effId);
const ltOf = c => Math.min(Math.max(store.playhead - c.start, 0), Math.max(0, c.duration - 1e-3));

export function effectTools(clipId, eff, def) {
  if (def.ui === 'key') return keyTools(clipId, eff);
  if (def.ui === 'polymask') return maskTools(clipId, eff);
  return null;
}

// ───────────────────────── kluczowanie ─────────────────────────
function ensureVisible(clip) {
  if (store.playhead < clip.start || store.playhead >= clipEnd(clip)) store.setPlayhead(clip.start + Math.min(0.5, clip.duration / 2));
}
// Progi zależne od nasycenia koloru klucza: blade tło (typowe po kompresji) ma małą „chromę”,
// więc stałe progi wycinałyby też biel i szarości. Odległości liczone jak w shaderze (Cb/Cr).
function keyThresholds(rgb) {
  const [r, g, b] = rgb;
  const cb = -0.1146 * r - 0.3854 * g + 0.5 * b, cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
  const c = Math.hypot(cb, cr);
  return { similarity: +(0.42 * c).toFixed(3), smoothness: +Math.max(0.02, 0.16 * c).toFixed(3), spill: +Math.max(0.03, 0.4 * c).toFixed(3) };
}
function setKey(clipId, effId, rgb) {
  store.update(() => {
    const e = getEff(clipId, effId); if (!e) return;
    e.params ||= {};
    [e.params.keyR, e.params.keyG, e.params.keyB] = rgb.map(v => +v.toFixed(3));
    Object.assign(e.params, keyThresholds(rgb));
  }, 'key-color');
}
async function pipette(clipId, effId) {
  const clip = getClip(clipId); if (!clip?.mediaId) return toast('Pipeta działa na klipach z obrazem.', { kind: 'warn' });
  ensureVisible(clip);
  const { pickPoint } = await import('../track/panel.js');
  const p = await pickPoint('Kliknij w tło do usunięcia (np. zieloną ścianę) · Esc anuluje');
  if (!p) return;
  const c = getClip(clipId), lt = ltOf(c);
  const uv = projectToSource(store.project, c, lt, p.x, p.y);
  if (uv.u < 0 || uv.v < 0 || uv.u > 1 || uv.v > 1) return toast('Kliknięto poza klipem.', { kind: 'warn' });
  const { sampleColor } = await import('../track/tracker.js');
  const rgb = await sampleColor(c.mediaId, srcTimeOf(c, lt), uv.u, uv.v, 4);
  if (!rgb) return toast('Nie udało się pobrać koloru z tej klatki.', { kind: 'warn' });
  setKey(clipId, effId, rgb);
  toast('Kolor klucza pobrany z kadru.', { kind: 'ok' });
}
async function autoKey(clipId, effId) {
  const clip = getClip(clipId); if (!clip?.mediaId) return;
  ensureVisible(clip);
  const { guessKeyColor } = await import('../track/tracker.js');
  const rgb = await guessKeyColor(clip.mediaId, srcTimeOf(clip, ltOf(clip)));
  if (!rgb) return toast('Nie widzę jednolitego kolorowego tła przy brzegach kadru – użyj pipety.', { kind: 'warn', ms: 4000 });
  setKey(clipId, effId, rgb);
  toast('Wykryto kolor tła.', { kind: 'ok' });
}
function keyTools(clipId, eff) {
  const view = (eff.params?.view ?? 0) > 0.5;
  return h('div.kk-row',
    h('button.kfx-btn', { type: 'button', title: 'Kliknij w kadr, aby pobrać kolor tła', onclick: () => pipette(clipId, eff.id) }, icon('pipette', 14), 'Pipeta'),
    h('button.kfx-btn', { type: 'button', title: 'Wykryj kolor tła automatycznie (brzegi kadru)', onclick: () => autoKey(clipId, eff.id) }, icon('sparkles', 14), 'Wykryj tło'),
    h('button.kfx-btn' + (view ? '.primary' : ''), { type: 'button', title: 'Pokaż maskę: białe zostaje, czarne znika', onclick: () => store.update(() => { const e = getEff(clipId, eff.id); if (e) (e.params ||= {}).view = view ? 0 : 1; }, 'key-view') }, icon('eye', 14), view ? 'Wynik' : 'Maska'));
}

// ───────────────────────── maska rysowana ─────────────────────────
let editor = null;
function maskTools(clipId, eff) {
  const n = eff.points?.length || 0;
  const on = editor?.effId === eff.id;
  return h('div.kk-col',
    h('button.kfx-btn.wide' + (on ? '.primary' : ''), { type: 'button', onclick: () => on ? closeEditor() : openEditor(clipId, eff.id) },
      icon('edit', 14), on ? 'Zakończ rysowanie maski' : n ? 'Edytuj maskę na podglądzie' : 'Rysuj maskę na podglądzie'),
    h('div.kk-note', n ? `${n} punktów · przeciągaj punkty, klik na krawędzi dodaje punkt, Alt+klik usuwa` : 'Klikaj w kadrze dookoła obiektu – co najmniej 3 punkty.'));
}

function closeEditor() {
  if (!editor) return;
  editor.el.remove(); editor.offs.forEach(f => f()); removeEventListener('keydown', editor.key, true);
  editor = null;
  bus.emit('project:changed', { reason: 'fx-ui' });
}
function openEditor(clipId, effId) {
  closeEditor();
  const clip = getClip(clipId); if (!clip) return;
  ensureVisible(clip);
  const canvas = document.getElementById('preview-canvas'), stage = document.getElementById('viewer-stage');
  if (!canvas || !stage) return;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.classList.add('kk-svg');
  const path = document.createElementNS(NS, 'path'); path.classList.add('kk-path');
  const raw = document.createElementNS(NS, 'polyline'); raw.classList.add('kk-raw');
  svg.append(path, raw);
  const handles = document.createElementNS(NS, 'g'); svg.append(handles);
  const done = h('div.kk-bar',
    h('span', 'Klik – dodaj punkt · przeciągnij – przesuń · Alt+klik – usuń'),
    h('button.kfx-btn', { type: 'button', onclick: () => edit(e => { e.points = []; }) }, 'Wyczyść'),
    h('button.kfx-btn.primary', { type: 'button', onclick: closeEditor }, 'Gotowe'));
  const el = h('div.kk-editor', svg, done);
  stage.append(el);
  const view = () => {
    const P = store.project, w = parseFloat(canvas.style.width) || canvas.clientWidth;
    return { k: w / P.width, left: parseFloat(canvas.style.left) || 0, top: parseFloat(canvas.style.top) || 0, W: P.width, H: P.height };
  };
  const shiftOf = (c, e) => effectShift(store.project, c, e, ltOf(c)) || { x: 0, y: 0 };
  const toScr = (c, u, v) => { const V = view(), p = sourceToProject(store.project, c, ltOf(c), u, v); return [(p.x + V.W / 2) * V.k, (p.y + V.H / 2) * V.k]; };
  const fromEvt = (c, ev) => {
    const r = svg.getBoundingClientRect(), V = view();
    const q = projectToSource(store.project, c, ltOf(c), (ev.clientX - r.left) / V.k - V.W / 2, (ev.clientY - r.top) / V.k - V.H / 2);
    return [q.u, q.v];
  };
  const edit = (fn, live = false) => {
    const f = () => { const e = getEff(clipId, effId); if (e) { e.points ||= []; fn(e); } };
    live ? store.live(f) : store.update(f, 'mask-points');
    layout();
  };
  function layout() {
    const c = getClip(clipId), e = getEff(clipId, effId);
    if (!c || !e) { closeEditor(); return; }
    const V = view();
    Object.assign(el.style, { left: V.left + 'px', top: V.top + 'px', width: V.W * V.k + 'px', height: V.H * V.k + 'px' });
    svg.setAttribute('viewBox', `0 0 ${V.W * V.k} ${V.H * V.k}`);
    const sh = shiftOf(c, e), pts = (e.points || []).map(p => [p[0] + sh.x, p[1] + sh.y]);
    const outline = maskOutline(pts, (e.params?.smooth ?? 1) > 0.5).map(p => toScr(c, p[0], p[1]));
    path.setAttribute('d', outline.length >= 3 ? 'M' + outline.map(p => p.join(',')).join('L') + 'Z' : '');
    raw.setAttribute('points', pts.map(p => toScr(c, p[0], p[1]).join(',')).join(' '));
    handles.replaceChildren(...pts.map((p, i) => {
      const [x, y] = toScr(c, p[0], p[1]);
      const ci = document.createElementNS(NS, 'circle');
      ci.setAttribute('cx', x); ci.setAttribute('cy', y); ci.setAttribute('r', 6); ci.dataset.i = i; ci.classList.add('kk-pt');
      if (i === 0) ci.classList.add('first');
      return ci;
    }));
  }
  let drag = null;
  svg.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    ev.preventDefault(); ev.stopPropagation();
    const c = getClip(clipId), e = getEff(clipId, effId); if (!c || !e) return;
    const sh = shiftOf(c, e), [u, v] = fromEvt(c, ev), q = [u - sh.x, v - sh.y];
    const idx = ev.target.dataset?.i;
    if (idx != null) {
      if (ev.altKey) return edit(x => { x.points.splice(+idx, 1); });
      store.beginGesture(); drag = { i: +idx }; svg.setPointerCapture(ev.pointerId); return;
    }
    const pts = e.points || [];
    if (pts.length < 3) return edit(x => { x.points.push(q); });
    // wstaw w najbliższy odcinek (w pikselach ekranu, żeby odległości były „prawdziwe”)
    const V = view(), asp = (c.type === 'template' ? V.W / V.H : (store.project.media.find(m => m.id === c.mediaId)?.width || V.W) / (store.project.media.find(m => m.id === c.mediaId)?.height || V.H));
    let best = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ax = a[0] * asp, ay = a[1], bx = b[0] * asp, by = b[1], px = q[0] * asp, py = q[1];
      const ex = bx - ax, ey = by - ay, l = ex * ex + ey * ey || 1e-9;
      const t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l));
      const d = Math.hypot(px - ax - ex * t, py - ay - ey * t);
      if (d < bd) { bd = d; best = i; }
    }
    edit(x => { x.points.splice(best + 1, 0, q); });
  });
  svg.addEventListener('pointermove', ev => {
    if (!drag) return;
    const c = getClip(clipId), e = getEff(clipId, effId); if (!c || !e) return;
    const sh = shiftOf(c, e), [u, v] = fromEvt(c, ev);
    edit(x => { x.points[drag.i] = [+(u - sh.x).toFixed(4), +(v - sh.y).toFixed(4)]; }, true);
  });
  const end = () => { if (!drag) return; drag = null; store.commitGesture(); bus.emit('project:changed', { reason: 'fx-gesture' }); };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  const key = ev => { if (ev.key === 'Escape' || ev.key === 'Enter') { ev.stopPropagation(); closeEditor(); } };
  addEventListener('keydown', key, true);
  const ro = new ResizeObserver(layout); ro.observe(canvas);
  editor = { effId, el, key, offs: [
    bus.on('playhead:changed', layout), bus.on('project:changed', ({ reason }) => { if (reason !== 'fx-ui') layout(); }),
    bus.on('selection:changed', ({ clipIds }) => { if (!clipIds?.includes(clipId)) closeEditor(); }), () => ro.disconnect(),
  ] };
  layout();
  bus.emit('project:changed', { reason: 'fx-ui' });
}
