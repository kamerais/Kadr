// Kadr – podzielony ekran (2/3/4 okna) i obraz w obrazie (PiP).
// Układ to zwykłe ustawienia transformacji klipów: pozycja, skala, kadrowanie (transform.cropL/T/R/B),
// zaokrąglone rogi (transform.radius) i obramowanie (transform.borderW / borderColor) – cofalne Ctrl+Z,
// edytowalne potem w inspektorze, działa w podglądzie i eksporcie (kompozytor WebGL).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { valueAt } from '../core/model.js';
import { h } from './util.js';
import { modal, slider, section, button, toast, color as colorField, toggle } from './widgets.js';
import * as E from './edit.js';

const SHAPE_KEYS = ['cropL', 'cropT', 'cropR', 'cropB', 'radius', 'borderW'];

// Okna układów w ułamkach kadru [x, y, w, h]; pierwsze okno = klip z najwyższej ścieżki.
export const LAYOUTS = [
  { id: 'split2v', label: '2 obok siebie', panes: [[0, 0, .5, 1], [.5, 0, .5, 1]] },
  { id: 'split2h', label: '2 jeden nad drugim', panes: [[0, 0, 1, .5], [0, .5, 1, .5]] },
  { id: 'split3l', label: '1 duże + 2 małe', panes: [[0, 0, .5, 1], [.5, 0, .5, .5], [.5, .5, .5, .5]] },
  { id: 'split3c', label: '3 kolumny', panes: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
  { id: 'split3r', label: '3 rzędy', panes: [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]] },
  { id: 'grid4', label: 'Siatka 2×2', panes: [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]] },
  { id: 'pip-br', label: 'Obraz w obrazie – prawy dół', pip: 'br' },
  { id: 'pip-bl', label: 'Obraz w obrazie – lewy dół', pip: 'bl' },
  { id: 'pip-tr', label: 'Obraz w obrazie – prawy góra', pip: 'tr' },
  { id: 'pip-tl', label: 'Obraz w obrazie – lewy góra', pip: 'tl' },
];

/** Klipy do układu: zaznaczone klipy wideo, a gdy zaznaczony jest jeden lub żaden – klipy pod głowicą. Od góry. */
export function layoutCandidates(project = store.project) {
  const rows = [];
  project.tracks.forEach((tr, ti) => {
    if (tr.kind !== 'video' || tr.role === 'subtitles' || tr.hidden) return;
    for (const c of tr.clips) rows.push({ clip: c, track: tr, ti });
  });
  let sel = rows.filter(r => store.selection.includes(r.clip.id));
  if (sel.length < 2) {
    const t = store.playhead;
    sel = rows.filter(r => t >= r.clip.start && t < r.clip.start + r.clip.duration);
  }
  // jeden klip na ścieżkę, kolejność od górnej ścieżki
  const seen = new Set();
  return sel.sort((a, b) => a.ti - b.ti).filter(r => (seen.has(r.ti) ? false : seen.add(r.ti)));
}

function sourceSize(project, clip) {
  if (clip.type === 'media') {
    const m = project.media.find(x => x.id === clip.mediaId);
    if (m?.width && m?.height) return [m.width, m.height];
  }
  return [project.width, project.height];
}

function clearShapeKeyframes(c) {
  for (const k of Object.keys(c.keyframes || {})) if (/^transform\.(x|y|scale|rotation|crop[LTRB]|radius|borderW)$/.test(k)) delete c.keyframes[k];
}

/** Ustawia klip tak, by wypełnił prostokąt (px projektu) – kadrowanie do proporcji okna („cover”). */
function fillRect(project, c, rx, ry, rw, rh, { radius = 0, border = 0, borderColor = '#ffffff', cover = true } = {}) {
  const W = project.width, H = project.height;
  const [sw, sh] = sourceSize(project, c);
  let l = 0, r = 0, t = 0, b = 0;
  if (cover) {
    const sa = sw / sh, pa = rw / rh;
    if (sa > pa) { const keep = pa / sa; l = r = (1 - keep) / 2; } else { const keep = sa / pa; t = b = (1 - keep) / 2; }
  }
  const fit = Math.min(W / sw, H / sh);
  const shownW = sw * fit * (1 - l - r);
  clearShapeKeyframes(c);
  Object.assign(c.transform, {
    x: Math.round(rx + rw / 2 - W / 2), y: Math.round(ry + rh / 2 - H / 2), rotation: 0,
    scale: +(rw / shownW).toFixed(5), cropL: +l.toFixed(5), cropR: +r.toFixed(5), cropT: +t.toFixed(5), cropB: +b.toFixed(5),
    radius, borderW: border, borderColor,
  });
}
function resetShape(c) {
  clearShapeKeyframes(c);
  Object.assign(c.transform, { x: 0, y: 0, scale: 1, rotation: 0, cropL: 0, cropT: 0, cropR: 0, cropB: 0, radius: 0, borderW: 0 });
}

/**
 * Nakłada układ na klipy (cofalne).
 * @param {string} id – id z LAYOUTS albo 'reset'
 * @param {{gap?:number, radius?:number, border?:number, borderColor?:string, swap?:boolean, pipSize?:number}} o – px w rozdzielczości projektu
 */
export function applyLayout(id, o = {}) {
  const cands = layoutCandidates();
  if (!cands.length) { toast('Ustaw głowicę nad klipami albo zaznacz klipy na kilku ścieżkach wideo', { kind: 'warn' }); return false; }
  const L = LAYOUTS.find(x => x.id === id);
  const ids = cands.map(r => r.clip.id);
  if (o.swap) ids.reverse();
  store.update(p => {
    const W = p.width, H = p.height;
    const get = cid => E.trackOf(p, cid)?.clips.find(c => c.id === cid);
    if (id === 'reset' || !L) { for (const cid of ids) { const c = get(cid); if (c) resetShape(c); } return; }
    const gap = Math.max(0, o.gap ?? 0), rad = Math.max(0, o.radius ?? 0), bw = Math.max(0, o.border ?? 0), bc = o.borderColor || '#ffffff';
    if (L.pip) {
      // pierwszy (górny) klip – małe okno w rogu, pozostałe – pełny kadr
      const [top, ...rest] = ids.map(get).filter(Boolean);
      for (const c of rest) resetShape(c);
      if (!top) return;
      const [sw, sh] = sourceSize(p, top);
      const pw = W * (o.pipSize ?? 0.32), ph = pw * sh / sw;
      const m = Math.round(Math.min(W, H) * 0.045);
      const x = L.pip.includes('l') ? m : W - m - pw, y = L.pip.includes('t') ? m : H - m - ph;
      fillRect(p, top, x, y, pw, ph, { radius: o.radius ?? Math.round(Math.min(W, H) * 0.025), border: o.border ?? Math.round(Math.min(W, H) * 0.005), borderColor: bc, cover: false });
      return;
    }
    const clips = ids.map(get).filter(Boolean);
    L.panes.forEach((pn, i) => {
      const c = clips[i]; if (!c) return;
      const g2 = gap / 2;
      const x = pn[0] * W + (pn[0] > 0 ? g2 : gap), y = pn[1] * H + (pn[1] > 0 ? g2 : gap);
      const x2 = (pn[0] + pn[2]) * W - (pn[0] + pn[2] < 0.999 ? g2 : gap), y2 = (pn[1] + pn[3]) * H - (pn[1] + pn[3] < 0.999 ? g2 : gap);
      fillRect(p, c, gap ? x : pn[0] * W, gap ? y : pn[1] * H, gap ? x2 - x : pn[2] * W, gap ? y2 - y : pn[3] * H, { radius: rad, border: bw, borderColor: bc });
    });
    for (const c of clips.slice(L.panes.length)) resetShape(c); // nadmiarowe klipy – pełny kadr pod spodem
  }, 'layout');
  if (L && !L.pip && cands.length < L.panes.length) toast(`Układ ma ${L.panes.length} okna, a pod głowicą są ${cands.length} klipy – puste okna zostaną czarne`, { kind: 'warn', ms: 4200 });
  return true;
}

// ───────── miniatury układów ─────────
function thumb(L) {
  const el = h('div.kl-thumb');
  if (L.pip) {
    el.append(h('i.kl-pane.kl-full'));
    const s = { width: '36%', height: '36%' };
    s[L.pip.includes('t') ? 'top' : 'bottom'] = '8%'; s[L.pip.includes('l') ? 'left' : 'right'] = '6%';
    el.append(h('i.kl-pane.kl-pip', { style: s }));
  } else for (const [x, y, w, hh] of L.panes) el.append(h('i.kl-pane', { style: { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: hh * 100 + '%' } }));
  return el;
}

/** Okno wyboru układu. */
export function openLayoutDialog() {
  const p = store.project;
  const unit = Math.min(p.width, p.height) / 1080;
  const opt = { gap: Math.round(12 * unit), radius: 0, border: 0, borderColor: '#ffffff', swap: false };
  const cands = layoutCandidates();
  const info = h('p.kl-info', cands.length
    ? `Klipy w układzie (od górnej ścieżki): ${cands.map(r => `${r.track.name}: ${r.clip.name || 'klip'}`).join(' · ')}`
    : 'Najpierw ustaw głowicę nad miejscem, gdzie klipy na kilku ścieżkach wideo leżą jeden nad drugim (albo zaznacz je).');
  const grid = h('div.kl-grid', LAYOUTS.map(L => {
    const need = L.pip ? 2 : L.panes.length;
    return h('button.kl-item', { type: 'button', title: L.label, class: cands.length && cands.length < need ? 'kl-short' : null,
      on: { click: () => { if (applyLayout(L.id, opt)) { m.close(); toast(`Układ: ${L.label}`, { kind: 'ok' }); } } } },
    thumb(L), h('span', L.label));
  }));
  const rest = h('div.kl-opts',
    slider({ label: 'Odstęp między oknami', min: 0, max: Math.round(60 * unit), step: 1, value: opt.gap, unit: ' px', onInput: v => { opt.gap = v; } }),
    slider({ label: 'Zaokrąglenie rogów', min: 0, max: Math.round(80 * unit), step: 1, value: opt.radius, unit: ' px', onInput: v => { opt.radius = v; } }),
    slider({ label: 'Obramowanie', min: 0, max: Math.round(20 * unit), step: 1, value: opt.border, unit: ' px', onInput: v => { opt.border = v; } }),
    colorField({ label: 'Kolor obramowania', value: opt.borderColor, onInput: v => { opt.borderColor = v; }, onCommit: v => { opt.borderColor = v; } }),
    toggle({ label: 'Odwróć kolejność klipów w oknach', value: false, onChange: v => { opt.swap = v; } }));
  const m = modal({
    title: 'Podzielony ekran i obraz w obrazie', width: 720,
    body: h('div.kl', info, grid, rest, h('p.kl-hint', 'Układ ustawia pozycję, skalę i kadrowanie klipów – potem możesz je poprawić w inspektorze (Obraz → Kadrowanie i ramka). Obraz w obrazie: mały jest klip z górnej ścieżki. Ctrl+Z cofa.')),
    actions: [{ label: 'Przywróć pełny kadr', variant: 'ghost', onClick: () => { applyLayout('reset'); } }, { label: 'Zamknij', variant: 'ghost' }],
  });
  return m;
}

// ───────── sekcja inspektora (zakładka Obraz) ─────────
export function renderShapeSection(clip, track) {
  const id = clip.id, locked = track?.locked;
  const lt = () => Math.min(Math.max(store.playhead - clip.start, 0), clip.duration);
  const get = pp => E.trackOf(pp, id)?.clips.find(c => c.id === id);
  const sec = section('Kadrowanie i ramka', { open: SHAPE_KEYS.some(k => clip.transform?.[k]) });
  const p = store.project, unit = Math.min(p.width, p.height) / 1080;
  const mk = (key, label, max, step, fmt, unitS = '') => {
    const sl = slider({
      label, min: 0, max, step, unit: unitS, format: fmt, value: +valueAt(clip, 'transform.' + key, lt()) || 0, defaultValue: 0,
      onStart: () => store.beginGesture(),
      onInput: v => store.live(pp => { const c = get(pp); if (c) { if (c.keyframes?.['transform.' + key]) delete c.keyframes['transform.' + key]; c.transform[key] = v; } }),
      onCommit: () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); },
    });
    if (locked) sl.input.disabled = true;
    return sl;
  };
  const pct = v => Math.round(v * 100) + '%';
  sec.append(
    mk('cropL', 'Przytnij z lewej', 0.9, 0.005, pct), mk('cropR', 'Przytnij z prawej', 0.9, 0.005, pct),
    mk('cropT', 'Przytnij z góry', 0.9, 0.005, pct), mk('cropB', 'Przytnij z dołu', 0.9, 0.005, pct),
    mk('radius', 'Zaokrąglenie rogów', Math.round(200 * unit), 1, null, ' px'),
    mk('borderW', 'Obramowanie', Math.round(40 * unit), 1, null, ' px'),
    colorField({ label: 'Kolor obramowania', value: clip.transform?.borderColor || '#ffffff', onCommit: v => store.update(pp => { const c = get(pp); if (c) c.transform.borderColor = v; }, 'transform') }),
    h('div.k-row', button('Układ ekranu…', openLayoutDialog, { small: true, icon: 'grid', title: 'Podzielony ekran 2/3/4 okna albo obraz w obrazie' }),
      button('Bez kadrowania', () => store.update(pp => { const c = get(pp); if (c) for (const k of SHAPE_KEYS) c.transform[k] = 0; }, 'transform'), { small: true, icon: 'reset' })));
  return sec;
}
