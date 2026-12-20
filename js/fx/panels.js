// Kadr – moduł C: panele Kolor / Efekty / Przejście oraz biblioteka efektów.
// Wszystkie zmiany idą przez store (suwaki: beginGesture → live → commitGesture; zmiany dyskretne: store.update).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { DEFAULT_COLOR } from '../core/model.js';
import { COLOR_PARAMS, EFFECTS, EFFECT_CATEGORIES, TRANSITIONS, LOOKS, defaultEffectParams, DEFAULT_TRANSITION_DURATION } from './registry.js';
import { drawThumb, animateThumb } from './thumbs.js';
import * as trackApi from '../track/core.js';
import * as trackUI from '../track/panel.js';
import * as proUI from './keytools.js';
import { listLuts, importCubeFile, deleteLut, isBuiltin } from './lut.js';

// ------------------------------------------------------------------ narzędzia
let cssDone = false;
function ensureCss() {
  if (cssDone) return; cssDone = true;
  if (document.querySelector('link[data-kadr-fx]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = new URL('../../css/fx.css', import.meta.url).href; l.dataset.kadrFx = '1';
  document.head.append(l);
}
function h(tag, attrs, ...kids) {
  const [t, ...cls] = tag.split('.');
  const el = document.createElement(t || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(c));
  return el;
}
const ICONS = {
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4h4"/>', chev: '<path d="M9 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', target: '<rect x="4" y="6" width="16" height="12" rx="6"/><path d="M12 3v3M12 18v3M1 12h3M20 12h3"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>', eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
};
const ico = (n, s = 15) => h('span.kfx-ico', { html: `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>` });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = (v, step = 0.01) => { const d = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3; const s = (+v).toFixed(d); return (+v > 0 && d > 0 && !s.startsWith('-') ? '+' : '') + s; };
const getClip = id => store.findClip(id)?.clip || null;

/** Suwak sterowany gestem store. mutate(clip, value). */
function gesture(clipId, mutate) {
  let on = false;
  return {
    start() { if (!on) { on = true; store.beginGesture(); } },
    input(v) { if (!on) this.start(); store.live(() => { const c = getClip(clipId); if (c) mutate(c, v); }); },
    commit() { if (!on) return; on = false; store.commitGesture(); bus.emit('project:changed', { reason: 'fx-gesture' }); },
  };
}
function discrete(clipId, mutate, reason = 'fx') {
  store.update(() => { const c = getClip(clipId); if (c) mutate(c); }, reason);
}

// Suwak: etykieta, wartość (klik = wpisz), dwuklik = domyślna.
function slider({ label, min, max, step = 0.01, value, def = 0, unit = '', track, signed = min < 0 && max > 0, onStart, onInput, onCommit, title }) {
  const input = h('input.kfx-range', { type: 'range', min, max, step, value, 'aria-label': label });
  const val = h('button.kfx-val', { type: 'button', title: 'Kliknij, aby wpisać wartość' });
  const root = h('div.kfx-slider', { title }, h('div.kfx-slider-head', h('span.kfx-label', label), val), input);
  if (track) root.style.setProperty('--track', track);
  if (signed) root.classList.add('signed');
  let cur = +value, active = false;
  const paint = v => {
    cur = +v; input.value = v;
    const show = unit === '°' || step >= 1 ? (+v).toFixed(0) : fmt(v, step);
    val.textContent = (signed ? show : show.replace(/^\+/, '')) + (unit ? ' ' + unit : '');
    const p = (v - min) / (max - min || 1), z = signed ? (0 - min) / (max - min) : 0;
    root.style.setProperty('--a', `${Math.min(p, z) * 100}%`); root.style.setProperty('--b', `${Math.max(p, z) * 100}%`);
    root.classList.toggle('changed', Math.abs(v - def) > 1e-6);
  };
  paint(value);
  const start = () => { if (!active) { active = true; onStart?.(); } };
  const commit = () => { if (active) { active = false; onCommit?.(cur); } };
  input.addEventListener('input', () => { start(); paint(+input.value); onInput?.(cur); });
  input.addEventListener('change', commit);
  input.addEventListener('pointerup', () => setTimeout(commit, 0));
  const reset = () => { start(); paint(def); onInput?.(def); commit(); };
  input.addEventListener('dblclick', reset);
  root.querySelector('.kfx-label').addEventListener('dblclick', reset);
  val.addEventListener('click', () => {
    const ed = h('input.kfx-val-edit', { type: 'number', step, value: +cur.toFixed(4) });
    val.replaceWith(ed); ed.focus(); ed.select();
    let done = false;
    const fin = ok => { if (done) return; done = true; ed.replaceWith(val); const v = parseFloat(ed.value); if (ok && isFinite(v)) { start(); paint(clamp(v, min, max)); onInput?.(cur); commit(); } };
    ed.addEventListener('keydown', e => { if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); e.stopPropagation(); });
    ed.addEventListener('blur', () => fin(true));
  });
  root.setValue = paint;
  return root;
}
function segmented(options, value, onChange) {
  const root = h('div.kfx-seg');
  options.forEach((o, i) => root.append(h('button' + (i === value ? '.on' : ''), { type: 'button', onclick: () => onChange(i) }, o)));
  return root;
}
function toggle(on, onChange, title) {
  return h('button.kfx-switch' + (on ? '.on' : ''), { type: 'button', role: 'switch', 'aria-checked': on ? 'true' : 'false', title, onclick: e => { e.stopPropagation(); onChange(!on); } }, h('i'));
}
const openState = new Map(); // sekcje / karty: zapamiętane zwinięcie
function section(id, title, body, { actions = [], open = true } = {}) {
  const isOpen = openState.has(id) ? openState.get(id) : open;
  const head = h('div.kfx-sec-head', h('button.kfx-sec-toggle', { type: 'button', onclick: () => { const o = !root.classList.contains('open'); root.classList.toggle('open', o); openState.set(id, o); } }, ico('chev', 13), h('span', title)), h('div.kfx-sec-actions', actions));
  const root = h('section.kfx-sec' + (isOpen ? '.open' : ''), head, h('div.kfx-sec-body', body));
  return root;
}
function empty(el, text) { el.append(h('div.kfx-empty', text)); }
function mount(el, cls) { ensureCss(); el.innerHTML = ''; const root = h('div.kfx-panel.' + cls); el.append(root); return root; }
function hint(text) { // krótki komunikat (toast lokalny)
  const t = h('div.kfx-toast', text); document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2200);
}

// ------------------------------------------------------------------ akcje (eksportowane – przydatne też dla UI / AI)
export function addEffect(clipId, type, params = {}) {
  if (!EFFECTS[type] || !getClip(clipId)) return null;
  const id = uid('fx');
  discrete(clipId, c => { (c.effects ||= []).push({ id, type, enabled: true, params: { ...defaultEffectParams(type), ...params } }); openState.set('eff:' + id, true); }, 'effect-add');
  return id;
}
export function setTransitionIn(clipId, type, duration) {
  discrete(clipId, c => {
    if (!type) { c.transitionIn = null; return; }
    const d = duration ?? c.transitionIn?.duration ?? DEFAULT_TRANSITION_DURATION;
    c.transitionIn = { type, duration: clamp(d, 0.1, Math.max(0.1, c.duration)) };
  }, 'transition');
}
export function applyLook(clipId, lookId) {
  const look = LOOKS.find(l => l.id === lookId);
  discrete(clipId, c => {
    c.effects = (c.effects || []).filter(e => !e.fromLook);
    if (!look) { c.color = DEFAULT_COLOR(); delete c.look; return; }
    c.color = { ...DEFAULT_COLOR(), ...JSON.parse(JSON.stringify(look.color)) };
    for (const e of look.effects) c.effects.push({ id: uid('fx'), type: e.type, enabled: true, params: { ...defaultEffectParams(e.type), ...e.params }, fromLook: look.id });
    c.look = look.id;
  }, 'look');
}

// ------------------------------------------------------------------ koło kolorów
const SQ3 = Math.sqrt(3), RANGE = 0.6; // pełny promień koła = 0.6 przesunięcia chromy
const split = v => { const m = (v[0] + v[1] + v[2]) / 3; const o = v.map(x => x - m); return { m, X: o[0] - 0.5 * (o[1] + o[2]), Y: SQ3 / 2 * (o[1] - o[2]) }; };
const join = (m, X, Y) => [m + 2 * X / 3, m - X / 3 + Y / SQ3, m - X / 3 - Y / SQ3].map(x => clamp(+x.toFixed(4), -1, 1));

function colorWheel(clipId, key, label, value) {
  const SIZE = 118;
  const cv = h('canvas.kfx-wheel-cv', { width: SIZE * 2, height: SIZE * 2, title: 'Przeciągnij, aby przesunąć barwę (Shift = precyzyjnie, dwuklik = zeruj)' });
  const rad = () => cv.getBoundingClientRect().width / 2 * ((SIZE - 10) / SIZE); // promień koła w px ekranu
  let st = split(value);
  const readout = h('div.kfx-wheel-rgb');
  const g = gesture(clipId, (c, v) => { c.color[key] = v; });
  const cur = () => join(st.m, st.X, st.Y);
  const draw = () => {
    const x = cv.getContext('2d'), S = SIZE * 2, R = S / 2 - 10, cx = S / 2, cy = S / 2;
    x.clearRect(0, 0, S, S);
    const cg = x.createConicGradient(0, cx, cy);
    for (let i = 0; i <= 12; i++) { const f = i / 12; cg.addColorStop(f, `hsl(${(360 - f * 360) % 360} 62% 52%)`); }
    x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fillStyle = cg; x.fill();
    const rg = x.createRadialGradient(cx, cy, 0, cx, cy, R);
    rg.addColorStop(0, 'rgba(29,32,39,1)'); rg.addColorStop(0.18, 'rgba(29,32,39,.92)'); rg.addColorStop(1, 'rgba(29,32,39,0.05)');
    x.fillStyle = rg; x.fill();
    x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.55)'; x.stroke();
    x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 2;
    for (const r of [R * 0.33, R * 0.66]) { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke(); }
    x.beginPath(); x.moveTo(cx - R, cy); x.lineTo(cx + R, cy); x.moveTo(cx, cy - R); x.lineTo(cx, cy + R); x.stroke();
    const px = cx + clamp(st.X / RANGE, -1.2, 1.2) * R, py = cy - clamp(st.Y / RANGE, -1.2, 1.2) * R;
    x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 2; x.beginPath(); x.moveTo(cx, cy); x.lineTo(px, py); x.stroke();
    const v = cur(); const tone = v.map(c => clamp(Math.round(128 + c * 160), 0, 255));
    x.beginPath(); x.arc(px, py, 11, 0, Math.PI * 2); x.fillStyle = `rgb(${tone})`; x.fill();
    x.lineWidth = 3.5; x.strokeStyle = '#fff'; x.stroke();
    readout.innerHTML = ['R', 'G', 'B'].map((n, i) => `<span class="c${i}">${n} ${fmt(v[i])}</span>`).join('');
    root.classList.toggle('changed', v.some(a => Math.abs(a) > 1e-4));
  };
  let last = null;
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId); last = [e.clientX, e.clientY]; g.start(); cv.classList.add('drag');
    // klik poza krążkiem = skok krążka do kursora
    const r = cv.getBoundingClientRect(), R = rad();
    const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
    const pX = st.X / RANGE * R, pY = -st.Y / RANGE * R;
    if (Math.hypot(mx - pX, my - pY) > 14 && !e.shiftKey) { st.X = clamp(mx / R, -1, 1) * RANGE; st.Y = clamp(-my / R, -1, 1) * RANGE; draw(); g.input(cur()); master.setValue(st.m); }
  });
  cv.addEventListener('pointermove', e => {
    if (!last) return;
    const k = (e.shiftKey ? 0.15 : 1) * RANGE / rad();
    st.X += (e.clientX - last[0]) * k; st.Y -= (e.clientY - last[1]) * k; last = [e.clientX, e.clientY];
    const len = Math.hypot(st.X, st.Y); if (len > RANGE) { st.X *= RANGE / len; st.Y *= RANGE / len; }
    draw(); g.input(cur());
  });
  const up = () => { if (!last) return; last = null; cv.classList.remove('drag'); g.commit(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('dblclick', () => { st.X = 0; st.Y = 0; draw(); g.start(); g.input(cur()); g.commit(); });
  const master = slider({ label: 'Poziom', min: -1, max: 1, step: 0.01, value: st.m, def: 0, onStart: () => g.start(), onInput: v => { st.m = v; draw(); g.input(cur()); }, onCommit: () => g.commit() });
  const reset = h('button.kfx-icon-btn', { type: 'button', title: 'Zeruj koło', onclick: () => { st = { m: 0, X: 0, Y: 0 }; master.setValue(0); draw(); discrete(clipId, c => { c.color[key] = [0, 0, 0]; }, 'color'); } }, ico('reset', 13));
  const root = h('div.kfx-wheel', h('div.kfx-wheel-head', h('span', label), reset), cv, readout, master);
  draw();
  return root;
}

// ------------------------------------------------------------------ podgląd sygnału (parada RGB / histogram)
let scopeMode = 'parada';
function scopeWidget() {
  const W = 300, H = 118;
  const cv = h('canvas.kfx-scope-cv', { width: W * 2, height: H * 2 });
  const msg = h('div.kfx-scope-msg', 'Brak obrazu w podglądzie');
  const modes = h('div.kfx-seg.small');
  const setMode = m => { scopeMode = m; [...modes.children].forEach(b => b.classList.toggle('on', b.dataset.m === m)); schedule(0); };
  for (const [m, l] of [['parada', 'Parada RGB'], ['histogram', 'Histogram']]) modes.append(h('button', { type: 'button', 'data-m': m, onclick: () => setMode(m) }, l));
  const root = h('div.kfx-scope', h('div.kfx-scope-box', cv, msg), modes);
  const tmp = document.createElement('canvas'); tmp.width = 160; tmp.height = 90;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  let timer = 0, lastRun = 0;
  function run() {
    timer = 0; lastRun = performance.now();
    if (!cv.isConnected) { offs.forEach(f => f()); return; }
    const src = document.getElementById('preview-canvas');
    let data = null;
    try { if (src && src.width) { tctx.clearRect(0, 0, 160, 90); tctx.drawImage(src, 0, 0, 160, 90); data = tctx.getImageData(0, 0, 160, 90).data; } } catch { data = null; }
    let any = false; if (data) for (let i = 3; i < data.length; i += 16) if (data[i]) { any = true; break; }
    msg.style.display = any ? 'none' : '';
    const x = cv.getContext('2d'), S = 2; x.clearRect(0, 0, W * S, H * S);
    x.strokeStyle = 'rgba(255,255,255,.06)'; x.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = Math.round(H * S * i / 4) + 0.5; x.beginPath(); x.moveTo(0, y); x.lineTo(W * S, y); x.stroke(); }
    if (!any) return;
    const img = x.createImageData(W * S, H * S), o = img.data;
    if (scopeMode === 'parada') {
      const cw = Math.floor(W * S / 3);
      for (let py = 0; py < 90; py++) for (let px = 0; px < 160; px++) {
        const i = (py * 160 + px) * 4; const a = data[i + 3]; if (!a) continue;
        for (let c = 0; c < 3; c++) {
          const X = c * cw + Math.floor(px / 160 * (cw - 4)) + 2, Y = Math.round((1 - data[i + c] / 255) * (H * S - 1));
          o[(Y * W * S + X) * 4 + c] = Math.min(255, o[(Y * W * S + X) * 4 + c] + 70);
          o[(Y * W * S + X) * 4 + 3] = 255;
        }
      }
      x.putImageData(img, 0, 0);
      x.fillStyle = 'rgba(255,255,255,.07)'; x.fillRect(cw, 0, 1, H * S); x.fillRect(cw * 2, 0, 1, H * S);
    } else {
      const bins = [new Float32Array(128), new Float32Array(128), new Float32Array(128), new Float32Array(128)];
      for (let i = 0; i < data.length; i += 4) { if (!data[i + 3]) continue; for (let c = 0; c < 3; c++) bins[c][data[i + c] >> 1]++; bins[3][Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) >> 1]++; }
      let mx = 1; for (const b of bins) for (let i = 2; i < 126; i++) mx = Math.max(mx, b[i]);
      const cols = ['rgba(255,84,84,.55)', 'rgba(90,220,120,.55)', 'rgba(80,140,255,.55)', 'rgba(236,238,242,.35)'];
      x.globalCompositeOperation = 'lighter';
      bins.forEach((b, c) => {
        x.beginPath(); x.moveTo(0, H * S);
        for (let i = 0; i < 128; i++) x.lineTo(i / 127 * W * S, H * S - Math.min(1, b[i] / mx) * (H * S - 4));
        x.lineTo(W * S, H * S); x.closePath(); x.fillStyle = cols[c]; x.fill();
      });
      x.globalCompositeOperation = 'source-over';
    }
  }
  function schedule(delay = 90) {
    if (timer) return;
    const since = performance.now() - lastRun;
    timer = setTimeout(() => requestAnimationFrame(run), Math.max(delay, 160 - since));
  }
  const offs = ['playhead:changed', 'project:changed', 'render:request', 'selection:changed'].map(ev => bus.on(ev, () => schedule()));
  setMode(scopeMode);
  return root;
}

// ------------------------------------------------------------------ panel Kolor
export function renderColorPanel(el, clip) {
  const root = mount(el, 'kfx-color');
  if (!clip) return empty(root, 'Zaznacz klip na osi czasu, aby korygować kolory.');
  if (clip.type === 'media' && store.project.media.find(m => m.id === clip.mediaId)?.kind === 'audio') return empty(root, 'Klip audio nie ma obrazu do korekcji.');
  const id = clip.id, color = { ...DEFAULT_COLOR(), ...(clip.color || {}) };
  const look = LOOKS.find(l => l.id === clip.look);

  root.append(h('div.kfx-head',
    h('div', h('div.kfx-title', 'Korekcja kolorów'), h('div.kfx-sub', look ? `Look: ${look.label}` : 'Korekcja podstawowa klipu')),
    h('button.kfx-btn.ghost', { type: 'button', title: 'Przywróć wszystkie wartości domyślne', onclick: () => discrete(id, c => { c.color = DEFAULT_COLOR(); delete c.look; c.effects = (c.effects || []).filter(e => !e.fromLook); }, 'color') }, ico('reset', 13), 'Resetuj')));

  const ps = Object.fromEntries(COLOR_PARAMS.map(p => [p.key, p]));
  const sl = (key, extra = {}) => {
    const p = ps[key]; const g = gesture(id, (c, v) => { c.color[key] = v; });
    return slider({ label: p.label, min: p.min, max: p.max, step: p.step, value: color[key] ?? 0, def: p.default, unit: p.unit || '', onStart: () => g.start(), onInput: v => g.input(v), onCommit: () => g.commit(), ...extra });
  };

  root.append(section('col:wheels', 'Koła kolorów', h('div.kfx-wheels',
    colorWheel(id, 'lift', 'Cienie', color.lift), colorWheel(id, 'gamma', 'Półtony', color.gamma), colorWheel(id, 'gain', 'Światła', color.gain))));
  root.append(section('col:light', 'Światło', [sl('exposure'), sl('contrast'), sl('highlights'), sl('shadows')]));
  root.append(section('col:wb', 'Balans bieli', [
    sl('temperature', { track: 'linear-gradient(90deg,#4f8dff,#9aa3b5 50%,#ffb347)' }),
    sl('tint', { track: 'linear-gradient(90deg,#41c77a,#9aa3b5 50%,#e05ad1)' })]));
  root.append(section('col:color', 'Kolor', [
    sl('saturation', { track: 'linear-gradient(90deg,#8a8f9a,#c9a35a 60%,#ff5d3a)' }), sl('vibrance'), sl('vignette')]));
  root.append(lutSection(id, color.lut));
  root.append(section('col:scope', 'Podgląd sygnału', scopeWidget()));

  const grid = h('div.kfx-looks');
  grid.append(lookTile(null, 'Brak', !clip.look, () => applyLook(id, null)));
  for (const l of LOOKS) grid.append(lookTile(l.id, l.label, clip.look === l.id, () => applyLook(id, l.id)));
  root.append(section('col:looks', 'Looki', grid));
}
// ------------------------------------------------------------------ LUT (.cube)
function lutSection(id, lut) {
  const on = !!(lut?.id && lut.enabled !== false);
  const list = h('div.kfx-luts');
  const status = h('div.kfx-lut-status');
  const fileIn = h('input', { type: 'file', accept: '.cube', multiple: true, style: { display: 'none' } });
  const setLut = (patch) => discrete(id, c => {
    const cur = c.color.lut || { id: null, name: '', strength: 1, enabled: true };
    c.color.lut = { ...cur, ...patch };
    if (!c.color.lut.id) c.color.lut = null;
  }, 'color');
  fileIn.addEventListener('change', async () => {
    const files = [...fileIn.files]; fileIn.value = '';
    let last = null;
    for (const f of files) {
      try { last = await importCubeFile(f); }
      catch (e) { status.textContent = `„${f.name}”: ${e.message}`; status.className = 'kfx-lut-status err'; }
    }
    if (last) setLut({ id: last.id, name: last.name, enabled: true, strength: lut?.strength ?? 1 });
  });
  const strength = slider({ label: 'Siła', min: 0, max: 1, step: 0.01, value: lut?.strength ?? 1, def: 1,
    ...(() => { const g = gesture(id, (c, v) => { if (c.color.lut) c.color.lut = { ...c.color.lut, strength: v }; }); return { onStart: () => g.start(), onInput: v => g.input(v), onCommit: () => g.commit() }; })() });
  if (!lut?.id) strength.classList.add('kfx-disabled');
  const fill = async () => {
    const all = await listLuts();
    list.replaceChildren(
      h('button.kfx-lut' + (!lut?.id ? '.on' : ''), { type: 'button', onclick: () => setLut({ id: null }) }, h('span.kfx-lut-name', 'Brak')),
      ...all.map(l => h('div.kfx-lut' + (lut?.id === l.id ? '.on' : ''), {
        role: 'button', tabindex: 0, title: `${l.name} · ${l.size}³${l.builtin ? ' · wbudowany' : ''}`,
        onclick: () => setLut({ id: l.id, name: l.name, enabled: true }),
      }, h('span.kfx-lut-name', l.name), h('span.kfx-lut-meta', l.builtin ? 'wbud.' : l.size + '³'),
      l.builtin ? null : h('button.kfx-lut-del', { type: 'button', title: 'Usuń z biblioteki', onclick: async e => {
        e.stopPropagation(); await deleteLut(l.id); if (lut?.id === l.id) setLut({ id: null }); else fill();
      } }, ico('x', 11)))));
    if (lut?.id && !isBuiltin(lut.id) && !all.some(l => l.id === lut.id)) {
      status.textContent = `Brak LUT-a „${lut.name || lut.id}” w bibliotece – klip jest renderowany bez niego. Wczytaj plik ponownie.`;
      status.className = 'kfx-lut-status err';
    }
  };
  fill();
  return section('col:lut', 'LUT', [
    h('div.kfx-lut-top', h('span.kfx-lut-cur', lut?.id ? (lut.name || 'LUT') : 'Bez LUT-a'),
      lut?.id ? toggle(on, v => setLut({ enabled: v }), 'Włącz / wyłącz LUT') : null),
    list, strength, status,
    h('button.kfx-btn', { type: 'button', title: 'Wczytaj LUT-y z plików .cube (3D lub 1D, do 65³) – trafią do biblioteki', onclick: () => fileIn.click() }, ico('plus', 13), 'Wczytaj .cube…'),
    fileIn,
  ]);
}
function lookTile(lookId, label, active, onClick) {
  const cv = h('canvas.kfx-thumb');
  const tile = h('button.kfx-look' + (active ? '.on' : ''), { type: 'button', title: lookId ? `Zastosuj look „${label}” (zastępuje korekcję kolorów)` : 'Usuń look i korekcję', onclick: onClick },
    lookId ? cv : h('div.kfx-thumb.none', '∅'), h('span', label));
  if (lookId) { drawThumb(cv, 'look', lookId); hoverAnim(tile, cv, 'look', lookId); }
  if (lookId) { tile.draggable = true; tile.addEventListener('dragstart', e => { e.dataTransfer.setData('application/x-kadr-look', lookId); e.dataTransfer.effectAllowed = 'copy'; }); }
  return tile;
}
function hoverAnim(el, cv, kind, id) {
  let stop = null, live = null;
  el.addEventListener('pointerenter', () => {
    stop = animateThumb(cv, kind, id);
    // przejścia: odtwórz je też w podglądzie programu na prawdziwym materiale (cięcie zaznaczonego klipu / przy głowicy)
    if (kind === 'transition') import('./livepreview.js').then(m => { if (stop) live = m.startTransitionPreview(id); });
  });
  el.addEventListener('pointerleave', () => { stop?.(); stop = null; live?.(); live = null; });
}

// ------------------------------------------------------------------ panel Efekty
function effectPicker(onPick) {
  const sel = h('select.kfx-select', { title: 'Dodaj efekt do klipu' }, h('option', { value: '' }, '+ Dodaj efekt…'));
  for (const [cat, name] of Object.entries(EFFECT_CATEGORIES)) {
    const og = h('optgroup', { label: name });
    for (const e of Object.values(EFFECTS)) if (e.category === cat) og.append(h('option', { value: e.type }, e.label));
    sel.append(og);
  }
  sel.addEventListener('change', () => { if (sel.value) onPick(sel.value); sel.value = ''; });
  return sel;
}
const hex = (r, g, b) => '#' + [r, g, b].map(v => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0')).join('');
const unhex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);

function paramControls(clipId, eff) {
  const def = EFFECTS[eff.type]; const out = []; const done = new Set();
  const val = p => (typeof eff.params?.[p.key] === 'number' ? eff.params[p.key] : p.default);
  const setP = (c, k, v) => { const e = c.effects.find(x => x.id === eff.id); if (e) (e.params ||= {})[k] = v; };
  for (const p of def.params) {
    if (done.has(p.key)) continue;
    if (p.ui === 'color' && p.group) {
      const ks = ['R', 'G', 'B'].map(s => p.group + s); ks.forEach(k => done.add(k));
      const pp = ks.map(k => def.params.find(q => q.key === k));
      const g = gesture(clipId, (c, rgb) => ks.forEach((k, i) => setP(c, k, rgb[i])));
      const inp = h('input.kfx-color-in', { type: 'color', value: hex(...pp.map(val)) });
      inp.addEventListener('input', () => g.input(unhex(inp.value)));
      inp.addEventListener('change', () => g.commit());
      const sw = h('label.kfx-colorrow', h('span.kfx-label', p.groupLabel), h('span.kfx-color-wrap', inp, h('code', inp.value.toUpperCase())));
      inp.addEventListener('input', () => { sw.querySelector('code').textContent = inp.value.toUpperCase(); });
      out.push(sw);
    } else if (p.options) {
      out.push(h('div.kfx-optrow', h('span.kfx-label', p.label), segmented(p.options, Math.round(val(p)), i => discrete(clipId, c => setP(c, p.key, i)))));
    } else {
      const g = gesture(clipId, (c, v) => setP(c, p.key, v));
      out.push(slider({ label: p.label, min: p.min, max: p.max, step: p.step, value: val(p), def: p.default, unit: p.unit || '', signed: p.min < 0 && p.max > 0 && p.default === 0, onStart: () => g.start(), onInput: v => g.input(v), onCommit: () => g.commit() }));
    }
  }
  return out;
}

export function renderEffectsPanel(el, clip) {
  const root = mount(el, 'kfx-effects');
  if (!clip) return empty(root, 'Zaznacz klip, aby dodać efekty.');
  const id = clip.id, list = clip.effects || [];
  root.append(h('div.kfx-head',
    h('div', h('div.kfx-title', 'Efekty klipu'), h('div.kfx-sub', list.length ? `${list.length} ${list.length === 1 ? 'efekt' : list.length < 5 ? 'efekty' : 'efektów'} · od góry do dołu` : 'Kolejność: od góry do dołu')),
    effectPicker(type => addEffect(id, type))));
  dropTarget(root, 'application/x-kadr-effect', type => addEffect(id, type));
  if (!list.length) { root.append(h('div.kfx-empty.drop', ico('plus', 18), h('div', 'Brak efektów'), h('small', 'Wybierz z listy powyżej albo przeciągnij efekt z biblioteki.'))); return; }
  list.forEach((eff, i) => {
    const def = EFFECTS[eff.type];
    const key = 'eff:' + eff.id; const open = openState.has(key) ? openState.get(key) : list.length <= 2;
    const move = d => discrete(id, c => { const a = c.effects; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; }, 'effect-order');
    const card = h('div.kfx-card' + (open ? '.open' : '') + (eff.enabled === false ? '.off' : ''));
    const head = h('div.kfx-card-head',
      h('button.kfx-chev', { type: 'button', title: 'Zwiń / rozwiń', onclick: () => { const o = !card.classList.contains('open'); card.classList.toggle('open', o); openState.set(key, o); } }, ico('chev', 13)),
      toggle(eff.enabled !== false, on => discrete(id, c => { const e = c.effects.find(x => x.id === eff.id); if (e) e.enabled = on; }, 'effect-toggle'), 'Włącz / wyłącz'),
      h('span.kfx-card-title', def ? def.label : `Nieznany efekt (${eff.type})`, eff.fromLook ? h('em.kfx-badge', 'look') : null),
      h('div.kfx-card-actions',
        def?.region ? h('button.kfx-icon-btn' + (overlay?.effectId === eff.id ? '.on' : ''), { type: 'button', title: 'Zaznacz obszar na podglądzie', onclick: () => toggleRegionOverlay(id, eff.id) }, ico('target', 14)) : null,
        h('button.kfx-icon-btn', { type: 'button', title: 'W górę', disabled: i === 0, onclick: () => move(-1) }, ico('up', 14)),
        h('button.kfx-icon-btn', { type: 'button', title: 'W dół', disabled: i === list.length - 1, onclick: () => move(1) }, ico('down', 14)),
        h('button.kfx-icon-btn', { type: 'button', title: 'Przywróć domyślne', onclick: () => discrete(id, c => { const e = c.effects.find(x => x.id === eff.id); if (e) e.params = defaultEffectParams(e.type); }) }, ico('reset', 13)),
        h('button.kfx-icon-btn.danger', { type: 'button', title: 'Usuń efekt', onclick: () => { if (overlay?.effectId === eff.id) closeOverlay(); discrete(id, c => { c.effects = c.effects.filter(x => x.id !== eff.id); }, 'effect-remove'); } }, ico('x', 14))));
    head.addEventListener('dblclick', e => { if (e.target === head || e.target.classList.contains('kfx-card-title')) head.querySelector('.kfx-chev').click(); });
    const body = h('div.kfx-card-body', def ? paramControls(id, eff) : h('div.kfx-empty', 'Ten efekt nie jest dostępny w tej wersji.'));
    if (def?.region || def?.ui === 'polymask') body.append(h('div.kfx-follow', trackUI ? trackUI.followControl(id, eff) : null));
    if (def?.ui && proUI?.effectTools) { const tools = proUI.effectTools(id, eff, def); if (tools) body.prepend(tools); }
    if (def?.region) body.prepend(h('button.kfx-btn.wide' + (overlay?.effectId === eff.id ? '.primary' : ''), { type: 'button', onclick: () => toggleRegionOverlay(id, eff.id) }, ico('target', 14), overlay?.effectId === eff.id ? 'Zakończ zaznaczanie obszaru' : 'Zaznacz obszar na podglądzie'));
    card.append(head, body);
    root.append(card);
  });
}

function dropTarget(el, type, onDrop) {
  el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes(type)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('kfx-dropping'); } });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('kfx-dropping'); });
  el.addEventListener('drop', e => { el.classList.remove('kfx-dropping'); const v = e.dataTransfer.getData(type); if (v) { e.preventDefault(); onDrop(v); } });
}

// ------------------------------------------------------------------ nakładka obszaru na podglądzie (maska / rozmycie obszaru)
let overlay = null; // {clipId, effectId, el, raf, off}
function closeOverlay() {
  if (!overlay) return;
  cancelAnimationFrame(overlay.raf); overlay.offs.forEach(f => f()); overlay.el.remove(); window.removeEventListener('keydown', overlay.key, true);
  overlay = null;
}
function toggleRegionOverlay(clipId, effectId) {
  const same = overlay?.effectId === effectId;
  closeOverlay();
  if (!same) openOverlay(clipId, effectId);
  bus.emit('project:changed', { reason: 'fx-ui' }); // odśwież przyciski w panelu
}
function clipFrameRect(clip, canvas) {
  // Prostokąt klipu w px ekranu (jak placement w silniku: contain × scale, przesunięcie od środka, obrót zgodnie z zegarem).
  const P = store.project, W = P.width, H = P.height;
  const r = canvas.getBoundingClientRect();
  const k = Math.min(r.width / canvas.width, r.height / canvas.height); // object-fit: contain
  const dispW = canvas.width * k, dispH = canvas.height * k;
  const ox = r.left + (r.width - dispW) / 2, oy = r.top + (r.height - dispH) / 2;
  const sx = dispW / W, sy = dispH / H;
  const m = clip.mediaId ? P.media.find(x => x.id === clip.mediaId) : null;
  const mw = m?.width || W, mh = m?.height || H;
  const t = clip.transform || {};
  const fit = Math.min(W / mw, H / mh) * (t.scale ?? 1);
  const w = mw * fit * sx, hh = mh * fit * sy;
  const fo = trackApi?.followOffset(P, clip, Math.max(0, store.playhead - clip.start)) || { x: 0, y: 0 };
  const cx = ox + (W / 2 + (t.x || 0) + fo.x) * sx, cy = oy + (H / 2 + (t.y || 0) + fo.y) * sy;
  return { cx, cy, w, h: hh, rot: t.rotation || 0 };
}
function openOverlay(clipId, effectId) {
  const canvas = document.getElementById('preview-canvas'); if (!canvas) return hint('Brak podglądu do zaznaczenia obszaru.');
  ensureCss();
  const frame = h('div.kfx-ov-frame');
  const region = h('div.kfx-ov-region', h('div.kfx-ov-label', 'Przeciągnij obszar · uchwyty zmieniają rozmiar · Esc kończy'));
  const handles = ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map(d => h('div.kfx-ov-h.' + d, { 'data-d': d }));
  const rotH = h('div.kfx-ov-rot', { title: 'Obrót' });
  region.append(...handles, rotH);
  frame.append(region);
  const el = h('div.kfx-ov', frame, h('button.kfx-btn.primary.kfx-ov-done', { type: 'button', onclick: () => toggleRegionOverlay(clipId, effectId) }, 'Gotowe'));
  document.body.append(el);
  const getEff = () => getClip(clipId)?.effects?.find(e => e.id === effectId);
  const prm = () => { const e = getEff(); return { ...defaultEffectParams(e?.type), ...(e?.params || {}) }; };
  let geo = null;
  const layout = () => {
    const clip = getClip(clipId), eff = getEff();
    if (!clip || !eff) { closeOverlay(); return; }
    geo = clipFrameRect(clip, canvas);
    Object.assign(frame.style, { left: geo.cx - geo.w / 2 + 'px', top: geo.cy - geo.h / 2 + 'px', width: geo.w + 'px', height: geo.h + 'px', transform: `rotate(${geo.rot}deg)` });
    const p = prm();
    const sh = trackApi?.effectShift(store.project, clip, eff, Math.max(0, store.playhead - clip.start));
    if (sh) { p.x += sh.x; p.y += sh.y; }
    Object.assign(region.style, { left: (p.x - p.w / 2) * 100 + '%', top: (p.y - p.h / 2) * 100 + '%', width: p.w * 100 + '%', height: p.h * 100 + '%', transform: `rotate(${p.angle}deg)`, borderRadius: p.shape > 0.5 ? '50%' : '3px' });
    region.classList.toggle('inv', p.invert > 0.5);
  };
  const loop = () => { layout(); if (overlay) overlay.raf = requestAnimationFrame(loop); };
  const set = (vals) => store.live(() => { const e = getEff(); if (e) Object.assign(e.params ||= {}, vals); });
  let drag = null;
  region.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    region.setPointerCapture(e.pointerId);
    const d = e.target.dataset.d || (e.target === rotH ? 'rot' : 'move');
    drag = { d, x: e.clientX, y: e.clientY, p: prm() };
    store.beginGesture();
  });
  region.addEventListener('pointermove', e => {
    if (!drag || !geo) return;
    const { p } = drag;
    // przesunięcie w układzie klipu (cofnij obrót klipu)
    const a = -geo.rot * Math.PI / 180, dx0 = e.clientX - drag.x, dy0 = e.clientY - drag.y;
    const dx = dx0 * Math.cos(a) - dy0 * Math.sin(a), dy = dx0 * Math.sin(a) + dy0 * Math.cos(a);
    if (drag.d === 'move') return set({ x: clamp(p.x + dx / geo.w, -0.2, 1.2), y: clamp(p.y + dy / geo.h, -0.2, 1.2) });
    if (drag.d === 'rot') {
      const r = region.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let ang = Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI - 90 - geo.rot;
      ang = ((ang + 540) % 360) - 180; if (e.shiftKey) ang = Math.round(ang / 15) * 15;
      return set({ angle: Math.round(ang) });
    }
    // zmiana rozmiaru w osiach obszaru (cofnij jego obrót), symetrycznie wokół środka
    const b = -p.angle * Math.PI / 180;
    const lx = dx * Math.cos(b) - dy * Math.sin(b), ly = dx * Math.sin(b) + dy * Math.cos(b);
    const v = {};
    if (drag.d.includes('e')) v.w = p.w + 2 * lx / geo.w; if (drag.d.includes('w')) v.w = p.w - 2 * lx / geo.w;
    if (drag.d.includes('s')) v.h = p.h + 2 * ly / geo.h; if (drag.d.includes('n')) v.h = p.h - 2 * ly / geo.h;
    if (v.w != null) v.w = clamp(v.w, 0.01, 1.5); if (v.h != null) v.h = clamp(v.h, 0.01, 1.5);
    set(v);
  });
  const end = () => { if (!drag) return; drag = null; store.commitGesture(); bus.emit('project:changed', { reason: 'fx-gesture' }); };
  region.addEventListener('pointerup', end); region.addEventListener('pointercancel', end);
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); toggleRegionOverlay(clipId, effectId); } };
  window.addEventListener('keydown', key, true);
  overlay = { clipId, effectId, el, key, raf: 0, offs: [bus.on('selection:changed', ({ clipIds }) => { if (!clipIds?.includes(clipId)) { closeOverlay(); } })] };
  loop();
}

// ------------------------------------------------------------------ panel Przejście
export function renderTransitionPanel(el, clip) {
  const root = mount(el, 'kfx-trans');
  if (!clip) return empty(root, 'Zaznacz klip, aby ustawić przejście.');
  const id = clip.id, cur = clip.transitionIn;
  root.append(h('div.kfx-head', h('div', h('div.kfx-title', 'Przejście na wejściu'), h('div.kfx-sub', 'Z poprzedniego klipu na tej ścieżce (albo z przezroczystości/czerni, gdy go brak).'))));
  dropTarget(root, 'application/x-kadr-transition', type => setTransitionIn(id, type));
  const grid = h('div.kfx-tgrid');
  grid.append(h('button.kfx-ttile' + (!cur ? '.on' : ''), { type: 'button', onclick: () => setTransitionIn(id, null) }, h('div.kfx-thumb.none', 'Cięcie'), h('span', 'Brak')));
  for (const t of Object.values(TRANSITIONS)) {
    const cv = h('canvas.kfx-thumb');
    const tile = h('button.kfx-ttile' + (cur?.type === t.type ? '.on' : ''), { type: 'button', title: t.desc || t.label, onclick: () => setTransitionIn(id, t.type) }, cv, h('span', t.label));
    drawThumb(cv, 'transition', t.type); hoverAnim(tile, cv, 'transition', t.type);
    grid.append(tile);
  }
  const maxD = Math.max(0.1, Math.min(4, clip.duration));
  const g = gesture(id, (c, v) => { if (c.transitionIn) c.transitionIn.duration = v; });
  const dur = slider({ label: 'Czas trwania', min: 0.1, max: +maxD.toFixed(2), step: 0.05, value: Math.min(cur?.duration ?? DEFAULT_TRANSITION_DURATION, maxD), def: Math.min(DEFAULT_TRANSITION_DURATION, maxD), unit: 's', onStart: () => g.start(), onInput: v => g.input(v), onCommit: () => g.commit() });
  if (!cur) dur.classList.add('disabled');
  root.append(section('tr:dur', 'Ustawienia', [dur, cur ? h('div.kfx-note', `${TRANSITIONS[cur.type]?.label || cur.type} · ${cur.duration.toFixed(2)} s · ${Math.round(cur.duration * (store.project.fps || 30))} klatek`) : h('div.kfx-note', 'Wybierz przejście, aby ustawić czas.')]));
  root.append(section('tr:types', 'Rodzaj', grid));
}

// ------------------------------------------------------------------ biblioteka efektów / przejść / looków
let libFilter = 'all', libQuery = '';
export function renderFxLibrary(el) {
  const root = mount(el, 'kfx-lib');
  const search = h('input.kfx-search', { type: 'search', placeholder: 'Szukaj efektów, przejść, looków…', value: libQuery });
  const chips = h('div.kfx-seg.small.kfx-chips');
  const list = h('div.kfx-lib-list');
  const adjBtn = h('button.kfx-adjust', { type: 'button', title: 'Pusty klip nad wszystkimi ścieżkami: jego kolor i efekty działają na wszystko pod nim (w głowicy albo na długość zaznaczenia)', onclick: () => import('../ui/nest.js').then(m => m.addAdjustmentLayer()) }, ico('plus', 13), 'Warstwa korekcyjna');
  root.append(h('div.kfx-lib-top', h('label.kfx-search-wrap', ico('search', 14), search), chips, adjBtn), list);
  const FILTERS = [['all', 'Wszystko'], ['effect', 'Efekty'], ['transition', 'Przejścia'], ['look', 'Looki']];
  for (const [f, l] of FILTERS) chips.append(h('button' + (libFilter === f ? '.on' : ''), { type: 'button', onclick: () => { libFilter = f; [...chips.children].forEach((b, i) => b.classList.toggle('on', FILTERS[i][0] === f)); fill(); } }, l));
  search.addEventListener('input', () => { libQuery = search.value; fill(); });
  search.addEventListener('keydown', e => e.stopPropagation());

  const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  function item(kind, id, label, desc) {
    const mime = kind === 'effect' ? 'application/x-kadr-effect' : kind === 'transition' ? 'application/x-kadr-transition' : 'application/x-kadr-look';
    const cv = h('canvas.kfx-thumb');
    const it = h('div.kfx-item', { draggable: 'true', tabindex: '0', title: (desc ? desc + '\n' : '') + 'Kliknij: zastosuj do zaznaczonego klipu · przeciągnij na klip', 'data-kind': kind },
      h('div.kfx-item-thumb', cv, h('i.kfx-kind', kind === 'effect' ? 'efekt' : kind === 'transition' ? 'przejście' : 'look')), h('span', label));
    it.addEventListener('dragstart', e => { e.dataTransfer.setData(mime, id); e.dataTransfer.setData('text/plain', label); e.dataTransfer.effectAllowed = 'copy'; });
    const apply = () => {
      const c = store.selectedClip();
      if (!c) return hint('Najpierw zaznacz klip na osi czasu.');
      if (kind === 'effect') { addEffect(c.id, id); bus.emit('ui:inspector-tab', { tab: 'effects' }); hint(`Dodano efekt: ${label}`); }
      else if (kind === 'transition') { setTransitionIn(c.id, id); bus.emit('ui:inspector-tab', { tab: 'transition' }); hint(`Przejście: ${label}`); }
      else { applyLook(c.id, id); bus.emit('ui:inspector-tab', { tab: 'color' }); hint(`Look: ${label}`); }
    };
    it.addEventListener('click', apply);
    it.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); apply(); } });
    drawThumb(cv, kind, id); hoverAnim(it, cv, kind, id);
    return it;
  }
  function group(title, items) {
    if (!items.length) return null;
    return h('div.kfx-lib-group', h('div.kfx-lib-h', title, h('small', String(items.length))), h('div.kfx-lib-grid', items));
  }
  function fill() {
    list.innerHTML = '';
    const q = norm(libQuery.trim());
    const match = (...s) => !q || s.some(x => x && norm(x).includes(q));
    const groups = [];
    if (libFilter === 'all' || libFilter === 'look') groups.push(group('Looki', LOOKS.filter(l => match(l.label, l.id)).map(l => item('look', l.id, l.label))));
    if (libFilter === 'all' || libFilter === 'effect')
      for (const [cat, name] of Object.entries(EFFECT_CATEGORIES))
        groups.push(group(name, Object.values(EFFECTS).filter(e => e.category === cat && match(e.label, e.type, e.desc)).map(e => item('effect', e.type, e.label, e.desc))));
    if (libFilter === 'all' || libFilter === 'transition') groups.push(group('Przejścia', Object.values(TRANSITIONS).filter(t => match(t.label, t.type, t.desc)).map(t => item('transition', t.type, t.label, t.desc))));
    const g = groups.filter(Boolean);
    if (!g.length) list.append(h('div.kfx-empty', `Nic nie pasuje do „${libQuery}”.`));
    list.append(...g);
  }
  fill();
}
