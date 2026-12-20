// Inspektor zaznaczonego klipu: zakładki Obraz / Kolor / Efekty / Przejście / Audio / Szablon.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { valueAt, clipEnd, DEFAULT_TRANSFORM } from '../core/model.js';
import { h, timecode, rafBatch, mountExternal, fmtNum } from './util.js';
import { icon } from './icons.js';
import { slider, section, button, textInput, iconButton } from './widgets.js';
import { transport } from './transportctl.js';
import * as E from './edit.js';
import { renderShapeSection } from './layouts.js';

const TABS = [
  { id: 'image', label: 'Obraz', icon: 'sliders' },
  { id: 'color', label: 'Kolor', icon: 'color' },
  { id: 'effects', label: 'Efekty', icon: 'sparkles' },
  { id: 'transition', label: 'Przejście', icon: 'transition' },
  { id: 'audio', label: 'Audio', icon: 'speaker' },
  { id: 'template', label: 'Szablon', icon: 'template' },
  { id: 'track', label: 'Śledzenie', icon: 'track' },
];
let root, tabsEl, headEl, bodyEl, active = 'image', lastClipId = null, pref = null; // pref – zakładka preferowana przez bieżącą stronę
let kfRows = [];

export function initInspector(el) {
  root = el;
  headEl = h('div.insp-head');
  tabsEl = h('div.insp-tabs', { role: 'tablist' });
  bodyEl = h('div.insp-body');
  el.replaceChildren(headEl, tabsEl, bodyEl);
  bus.on('selection:changed', () => render());
  bus.on('project:changed', ({ reason }) => {
    if (reason === 'live') { liveRefresh(); return; }
    if (reason === 'gesture' && root.contains(document.activeElement)) return;
    render();
  });
  bus.on('playhead:changed', refreshKf);
  bus.on('ui:inspector-tab', ({ tab, prefer }) => { if (prefer) pref = tab || null; if (tab) active = tab; render(); });
  render();
}

function tabsFor(clip, track) {
  if (!clip) return [];
  const media = E.mediaOf(store.project, clip);
  if (clip.type === 'adjust') return ['color', 'effects', 'image'];
  if (track.kind === 'audio') return clip.type === 'compound' ? ['image'] : ['audio'];
  const t = ['image', 'color', 'effects', 'transition'];
  if (clip.type === 'media' && media?.kind === 'video' && media.hasAudio !== false && !clip.audio?.detached) t.push('audio');
  if (clip.type === 'template') t.push('template');
  t.push('track');
  return t;
}

function render() {
  if (!root) return;
  const f = store.selection.length ? store.findClip(store.selection[0]) : null;
  const clip = f?.clip;
  const scroll = bodyEl.scrollTop;
  kfRows = [];
  if (!clip) {
    headEl.replaceChildren(h('div.insp-title', h('span.insp-title-ic', icon('info', 15)), h('span', 'Inspektor')));
    tabsEl.replaceChildren(); tabsEl.hidden = true;
    const p = store.project;
    bodyEl.replaceChildren(h('div.insp-empty',
      h('div.insp-empty-ic', icon('pointer', 28)),
      h('strong', 'Nic nie zaznaczono'),
      h('p', 'Kliknij klip na osi czasu, aby zmienić jego obraz, kolor, efekty, przejście lub dźwięk.'),
      h('dl.insp-facts',
        h('dt', 'Projekt'), h('dd', p.name),
        h('dt', 'Kadr'), h('dd', `${p.width}×${p.height}`),
        h('dt', 'Klatki'), h('dd', `${p.fps} kl/s`),
        p.category ? [h('dt', 'Kategoria'), h('dd', p.category)] : null)));
    lastClipId = null;
    return;
  }
  const tabs = tabsFor(clip, f.track);
  if (pref && lastClipId !== clip.id && tabs.includes(pref)) active = pref;
  if (!tabs.includes(active)) active = clip.type === 'template' && lastClipId !== clip.id ? 'template' : tabs[0];
  const kindIc = clip.type === 'template' ? 'template' : f.track.kind === 'audio' ? 'music' : 'film';
  const more = store.selection.length > 1 ? h('span.insp-badge', `+${store.selection.length - 1}`) : null;
  headEl.replaceChildren(h('div.insp-title', h('span.insp-title-ic', { class: 'k-' + (clip.type === 'template' ? 'template' : f.track.kind) }, icon(kindIc, 15)),
    h('span.insp-name', clip.name || 'Klip'), more),
  h('div.insp-sub', `${timecode(clip.start, store.project.fps)} → ${timecode(clipEnd(clip), store.project.fps)} · ${fmtNum(clip.duration, 2)} s`));
  tabsEl.hidden = false;
  tabsEl.replaceChildren(...TABS.filter(t => tabs.includes(t.id)).map(t => {
    const b = h('button.insp-tab', { type: 'button', role: 'tab', 'aria-selected': t.id === active, title: t.label }, icon(t.icon, 14), h('span', t.label));
    if (t.id === active) b.classList.add('on');
    b.addEventListener('click', () => { active = t.id; render(); });
    return b;
  }));
  const pane = h('div.insp-pane');
  bodyEl.replaceChildren(pane);
  switch (active) {
    case 'image': renderImageTab(pane, clip, f.track); break;
    case 'color': mountExternal(pane, '../fx/panels.js', 'renderColorPanel', clip); break;
    case 'effects': mountExternal(pane, '../fx/panels.js', 'renderEffectsPanel', clip); break;
    case 'transition': mountExternal(pane, '../fx/panels.js', 'renderTransitionPanel', clip); break;
    case 'audio': {
      const ap = h('div'), time = h('div.insp-time');
      pane.append(ap, time);
      mountExternal(ap, '../audio/panel.js', 'renderAudioPanel', clip);
      if (f.track.kind === 'audio') mountExternal(time, './speed.js', 'renderTimeSections', clip, { stabilize: false });
      break;
    }
    case 'template': mountExternal(pane, '../templates/panel.js', 'renderTemplatePanel', clip); break;
    case 'track': mountExternal(pane, '../track/panel.js', 'renderTrackPanel', clip); break;
  }
  if (lastClipId === clip.id) bodyEl.scrollTop = scroll;
  lastClipId = clip.id;
}

// ---------------- zakładka Obraz ----------------
const PROPS = [
  { key: 'x', label: 'Pozycja X', step: 1, unit: ' px', range: p => [-p.width, p.width] },
  { key: 'y', label: 'Pozycja Y', step: 1, unit: ' px', range: p => [-p.height, p.height] },
  { key: 'scale', label: 'Skala', step: 0.01, range: () => [0, 4], format: v => Math.round(v * 100) + '%' },
  { key: 'rotation', label: 'Obrót', step: 0.1, range: () => [-180, 180], format: v => fmtNum(v, 1) + '°' },
  { key: 'opacity', label: 'Krycie', step: 0.01, range: () => [0, 1], format: v => Math.round(v * 100) + '%' },
];
const halfFrame = () => 0.5 / (store.project.fps || 30);
const localT = clip => Math.min(Math.max(store.playhead - clip.start, 0), clip.duration);
const inClip = clip => store.playhead >= clip.start - 1e-6 && store.playhead <= clipEnd(clip) + 1e-6;
const getClip = (p, id) => E.trackOf(p, id)?.clips.find(c => c.id === id);

function setProp(p, id, key, v) {
  const c = getClip(p, id); if (!c) return;
  const path = 'transform.' + key, kf = c.keyframes?.[path];
  if (kf?.length) {
    const lt = localT(c);
    const k = kf.find(f => Math.abs(f.t - lt) < halfFrame());
    if (k) k.v = v; else { kf.push({ t: lt, v, ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t); }
  } else c.transform[key] = v;
}
function toggleKey(id, key) {
  store.update(p => {
    const c = getClip(p, id); if (!c) return;
    const path = 'transform.' + key, lt = localT(c);
    c.keyframes ||= {};
    const kf = c.keyframes[path] || [];
    const i = kf.findIndex(f => Math.abs(f.t - lt) < halfFrame());
    if (i >= 0) {
      const v = valueAt(c, path, lt);
      kf.splice(i, 1);
      if (!kf.length) { delete c.keyframes[path]; c.transform[key] = v; }
    } else {
      kf.push({ t: lt, v: valueAt(c, path, lt), ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t);
      c.keyframes[path] = kf;
    }
  }, 'keyframe');
}
function jumpKey(clip, key, dir) {
  const kf = clip.keyframes?.['transform.' + key] || [];
  const lt = store.playhead - clip.start;
  const cand = dir > 0 ? kf.find(f => f.t > lt + halfFrame()) : [...kf].reverse().find(f => f.t < lt - halfFrame());
  if (cand) transport.seek(clip.start + cand.t);
}

function renderImageTab(pane, clip, track) {
  const p = store.project, id = clip.id, locked = track.locked;
  const sec = section('Transformacja', {
    actions: [iconButton('reset', () => store.update(pp => { const c = getClip(pp, id); c.transform = DEFAULT_TRANSFORM(); for (const k of Object.keys(c.keyframes || {})) if (k.startsWith('transform.')) delete c.keyframes[k]; }, 'transform-reset'), { title: 'Resetuj transformację', size: 14 })],
  });
  for (const pr of PROPS) {
    const [min, max] = pr.range(p);
    const path = 'transform.' + pr.key;
    const prev = iconButton('chevL', () => jumpKey(getClip(store.project, id), pr.key, -1), { title: 'Poprzedni klucz', size: 12, cls: 'kf-nav' });
    const diamond = iconButton('diamond', () => toggleKey(id, pr.key), { title: 'Dodaj/usuń klucz animacji w głowicy', size: 13, cls: 'kf-btn' });
    const next = iconButton('chevR', () => jumpKey(getClip(store.project, id), pr.key, 1), { title: 'Następny klucz', size: 12, cls: 'kf-nav' });
    const sl = slider({
      label: pr.label, min, max, step: pr.step, unit: pr.unit || '', format: pr.format,
      value: valueAt(clip, path, localT(clip)), defaultValue: DEFAULT_TRANSFORM()[pr.key],
      onStart: () => store.beginGesture(),
      onInput: v => store.live(pp => setProp(pp, id, pr.key, v)),
      onCommit: () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); },
      extra: h('span.kf-ctrl', prev, diamond, next),
    });
    if (locked) sl.input.disabled = true;
    sec.append(sl);
    kfRows.push({ id, key: pr.key, sl, diamond, prev, next });
  }
  const hint = h('p.insp-hint', icon('diamond', 12), ' Klucze animacji dodajesz w miejscu głowicy. Gdy właściwość ma klucze, suwak edytuje (lub tworzy) klucz w bieżącej klatce.');
  sec.append(hint);
  const info = section('Klip');
  info.append(textInput({ label: 'Nazwa', value: clip.name, onChange: v => store.update(pp => { getClip(pp, id).name = v; }, 'clip-rename') }));
  const media = E.mediaOf(p, clip);
  info.append(h('dl.insp-facts',
    h('dt', 'Początek'), h('dd.mono', timecode(clip.start, p.fps)),
    h('dt', 'Długość'), h('dd.mono', timecode(clip.duration, p.fps)),
    clip.type === 'media' ? [h('dt', 'Źródło od'), h('dd.mono', timecode(clip.in, p.fps))] : null,
    media ? [h('dt', 'Plik'), h('dd', { title: media.name }, media.name)] : null,
    media?.width ? [h('dt', 'Rozdzielczość'), h('dd', `${media.width}×${media.height}`)] : null));
  info.append(h('div.k-row', button('Do głowicy', () => store.update(pp => { getClip(pp, id).start = store.playhead; }, 'clip-move'), { small: true, icon: 'chevR', title: 'Przesuń początek klipu do głowicy' }),
    button('Dopasuj do kadru', () => store.update(pp => { const c = getClip(pp, id); c.transform.scale = 1; c.transform.x = 0; c.transform.y = 0; }, 'transform'), { small: true, icon: 'fit' })));
  const time = h('div.insp-time');
  pane.append(sec, renderShapeSection(clip, track), time, info);
  mountExternal(time, './speed.js', 'renderTimeSections', clip);
  // usuwanie tła AI (opcjonalne, domyślnie wyłączone) – tylko obraz z pliku na ścieżce wideo
  if (clip.type === 'media' && media && media.kind !== 'audio' && track.kind === 'video') {
    const bgEl = h('div.insp-bg'); pane.append(bgEl);
    mountExternal(bgEl, '../bg/panel.js', 'renderBgRemovePanel', clip);
  }
  refreshKf();
}

const refreshKf = rafBatch(() => {
  for (const r of kfRows) {
    const c = getClip(store.project, r.id); if (!c) continue;
    const path = 'transform.' + r.key, kf = c.keyframes?.[path] || [];
    const lt = store.playhead - c.start;
    r.sl.setValue(valueAt(c, path, localT(c)));
    const on = kf.some(f => Math.abs(f.t - lt) < halfFrame());
    r.diamond.classList.toggle('on', on);
    r.diamond.classList.toggle('has', kf.length > 0);
    r.diamond.disabled = !inClip(c);
    r.prev.disabled = !kf.some(f => f.t < lt - halfFrame());
    r.next.disabled = !kf.some(f => f.t > lt + halfFrame());
    r.sl.classList.toggle('animated', kf.length > 0);
  }
});
function liveRefresh() { if (kfRows.length) refreshKf(); }
