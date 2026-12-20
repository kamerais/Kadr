// Kontrolki w stylu "Kadr" – do użytku przez wszystkie moduły (UI, fx, szablony, audio, eksport).
// Wszystkie zwracają zwykłe elementy DOM (bez frameworka). Style: css/app.css (klasy .k-*).
//
// SYGNATURY
//  slider({label, min=0, max=1, step=0.01, value, defaultValue, format?(v)→string, unit?, onStart?(), onInput?(v), onCommit?(v), extra?:Node})
//      → HTMLElement z metodami .setValue(v) i polem .input (input[type=range]).
//      Dwuklik na suwaku/etykiecie = przywróć defaultValue. Klik na wartości = wpisanie liczby.
//  number({label, value, min, max, step=1, format?, unit?, onStart?, onInput?(v), onCommit?(v)})
//      → pole liczbowe; przeciąganie etykiety w poziomie zmienia wartość (scrub). .setValue(v)
//  color({label, value:'#rrggbb', onInput?(hex), onCommit?(hex)}) → .setValue(hex)
//  select({label, options:[{value,label}]|string[], value, onChange(v)}) → .setValue(v)
//  toggle({label, value:boolean, onChange(bool)}) → .setValue(bool)
//  textInput({label, value, placeholder, multiline=false, onInput?(s), onChange?(s)})
//  segmented({options:[{value,label,icon?,title?}], value, onChange(v)}) → .setValue(v)
//  section(title, {collapsible=true, open=true, actions?:Node[]}) → element; dzieci dodawaj zwykłym .append(...)
//  row(...nodes) → poziomy rząd kontrolek
//  button(label, onClick, {variant:'default'|'primary'|'ghost'|'danger', icon?:string, title?, small?})
//  iconButton(iconName, onClick, {title, active?, size?}) → przycisk-ikona (.setActive(bool))
//  modal({title, body:Node, actions:[{label, variant, onClick?(close)→false żeby nie zamykać}], width?, onClose?}) → {el, close}
//  confirmDialog(title, text, okLabel='OK', {danger}) → Promise<boolean>
//  promptDialog(title, label, value='') → Promise<string|null>
//  toast(text, {kind:'info'|'ok'|'warn'|'error', ms=2600})
//  contextMenu(x, y, items:[{label, icon?, color? (kolor ikony), shortcut?, danger?, disabled?, onClick} | '-'])
//  storeGesture(mutate(project, v)) → {onStart, onInput, onCommit} – gotowe podpięcie suwaka pod store
//      (beginGesture → live → commitGesture + 'project:changed' {reason:'gesture'}).
import { h, clamp, fmtNum } from './util.js';
import { icon } from './icons.js';
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';

let fieldSeq = 0;
const fid = () => `kf${++fieldSeq}`;

export function slider({ label, min = 0, max = 1, step = 0.01, value = 0, defaultValue, format, unit = '', onStart, onInput, onCommit, extra } = {}) {
  const def = defaultValue ?? value;
  const fmt = format || (v => fmtNum(v, step >= 1 ? 0 : step >= 0.1 ? 1 : 2) + unit);
  const id = fid();
  const input = h('input.k-range', { type: 'range', id, min, max, step, value });
  const val = h('button.k-slider-val', { type: 'button', title: 'Kliknij, aby wpisać wartość' });
  const root = h('div.k-slider', h('div.k-slider-head', h('label.k-label', { for: id }, label), h('div.k-slider-right', val, extra)), input);
  let active = false, cur = +value;
  const paint = v => { cur = v; input.value = v; val.textContent = fmt(+v); root.style.setProperty('--p', `${((v - min) / (max - min || 1)) * 100}%`); };
  paint(+value);
  const start = () => { if (!active) { active = true; onStart?.(); } };
  const commit = () => { if (active) { active = false; onCommit?.(cur); } };
  input.addEventListener('input', () => { start(); paint(+input.value); onInput?.(+input.value); });
  input.addEventListener('change', commit);
  input.addEventListener('pointerup', () => setTimeout(commit, 0));
  input.addEventListener('keyup', commit);
  const reset = () => { start(); paint(def); onInput?.(def); commit(); };
  input.addEventListener('dblclick', reset);
  root.querySelector('.k-label').addEventListener('dblclick', reset);
  val.addEventListener('click', () => {
    const ed = h('input.k-slider-edit', { type: 'number', value: +(+cur).toFixed(4), step });
    val.replaceWith(ed); ed.focus(); ed.select();
    const done = ok => {
      if (ed.isConnected) ed.replaceWith(val);
      const v = parseFloat(ed.value);
      if (ok && isFinite(v)) { start(); const c = clamp(v, -1e9, 1e9); paint(c); onInput?.(c); commit(); }
    };
    ed.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    ed.addEventListener('blur', () => done(true));
  });
  root.setValue = v => { if (!active) paint(+v); };
  root.input = input;
  return root;
}

export function number({ label, value = 0, min = -Infinity, max = Infinity, step = 1, format, unit = '', onStart, onInput, onCommit } = {}) {
  const id = fid();
  const input = h('input.k-input.k-num', { type: 'number', id, value, step, min: isFinite(min) ? min : null, max: isFinite(max) ? max : null });
  const lab = h('label.k-label.k-scrub', { for: id, title: 'Przeciągnij w poziomie, aby zmienić' }, label);
  const root = h('div.k-field.k-field-num', lab, h('div.k-num-wrap', input, unit && h('span.k-unit', unit)));
  const set = v => { input.value = format ? format(v) : +(+v).toFixed(6); };
  input.addEventListener('focus', () => onStart?.());
  input.addEventListener('input', () => { const v = parseFloat(input.value); if (isFinite(v)) onInput?.(clamp(v, min, max)); });
  input.addEventListener('change', () => { const v = clamp(parseFloat(input.value) || 0, min, max); set(v); onCommit?.(v); });
  input.addEventListener('keydown', e => e.stopPropagation());
  lab.addEventListener('pointerdown', e => {
    e.preventDefault(); lab.setPointerCapture(e.pointerId);
    const x0 = e.clientX, v0 = parseFloat(input.value) || 0; let moved = false; onStart?.();
    const mv = ev => { moved = true; const v = clamp(v0 + Math.round((ev.clientX - x0) / 3) * step * (ev.shiftKey ? 10 : 1), min, max); set(v); onInput?.(v); };
    const up = () => { lab.removeEventListener('pointermove', mv); lab.removeEventListener('pointerup', up); if (moved) onCommit?.(parseFloat(input.value)); else input.focus(); };
    lab.addEventListener('pointermove', mv); lab.addEventListener('pointerup', up);
  });
  root.setValue = v => { if (document.activeElement !== input) set(v); };
  root.input = input;
  return root;
}

export function color({ label, value = '#ffffff', onInput, onCommit } = {}) {
  const id = fid();
  const input = h('input.k-color-in', { type: 'color', id, value });
  const sw = h('span.k-swatch', { style: { background: value } });
  const hex = h('span.k-hex', value.toUpperCase());
  const root = h('div.k-field.k-color', h('label.k-label', { for: id }, label), h('label.k-color-box', { for: id }, sw, hex, input));
  const set = v => { input.value = v; sw.style.background = v; hex.textContent = v.toUpperCase(); };
  input.addEventListener('input', () => { set(input.value); onInput?.(input.value); });
  input.addEventListener('change', () => onCommit?.(input.value));
  root.setValue = set; root.input = input;
  return root;
}

export function select({ label, options = [], value, onChange } = {}) {
  const id = fid();
  const opts = options.map(o => typeof o === 'object' ? o : { value: o, label: String(o) });
  const sel = h('select.k-select', { id }, opts.map(o => h('option', { value: o.value }, o.label)));
  sel.value = value;
  sel.addEventListener('change', () => { const o = opts.find(o => String(o.value) === sel.value); onChange?.(o ? o.value : sel.value); });
  const root = h('div.k-field', label && h('label.k-label', { for: id }, label), h('div.k-select-wrap', sel, icon('chevD', 14)));
  root.setValue = v => { sel.value = v; }; root.input = sel;
  return root;
}

export function toggle({ label, value = false, onChange } = {}) {
  const input = h('input', { type: 'checkbox', checked: !!value });
  const root = h('label.k-toggle', input, h('span.k-toggle-track', h('span.k-toggle-knob')), h('span.k-toggle-label', label));
  input.addEventListener('change', () => onChange?.(input.checked));
  root.setValue = v => { input.checked = !!v; }; root.input = input;
  return root;
}

export function textInput({ label, value = '', placeholder = '', multiline = false, onInput, onChange } = {}) {
  const id = fid();
  const input = multiline ? h('textarea.k-input.k-textarea', { id, placeholder, rows: 3 }) : h('input.k-input', { id, type: 'text', placeholder });
  input.value = value;
  input.addEventListener('input', () => onInput?.(input.value));
  input.addEventListener('change', () => onChange?.(input.value));
  input.addEventListener('keydown', e => e.stopPropagation());
  const root = h('div.k-field', label && h('label.k-label', { for: id }, label), input);
  root.setValue = v => { if (document.activeElement !== input) input.value = v; }; root.input = input;
  return root;
}

export function segmented({ options = [], value, onChange } = {}) {
  const root = h('div.k-seg', { role: 'radiogroup' });
  const btns = options.map(o => {
    const b = h('button.k-seg-btn', { type: 'button', title: o.title || o.label || '', role: 'radio' }, o.icon && icon(o.icon, 15), o.label && h('span', o.label));
    b.addEventListener('click', () => { root.setValue(o.value); onChange?.(o.value); });
    root.append(b); return [o.value, b];
  });
  root.setValue = v => btns.forEach(([val, b]) => { b.classList.toggle('on', val === v); b.setAttribute('aria-checked', val === v); });
  root.setValue(value);
  return root;
}

export function section(title, { collapsible = true, open = true, actions } = {}) {
  const head = h('div.k-section-head', collapsible && icon('chevD', 14, 'k-section-chev'), h('span.k-section-title', title), actions && h('div.k-section-actions', actions));
  const root = h('section.k-section', head);
  if (!open) root.classList.add('collapsed');
  if (collapsible) head.addEventListener('click', e => { if (!e.target.closest('.k-section-actions')) root.classList.toggle('collapsed'); });
  return root;
}

export const row = (...nodes) => h('div.k-row', nodes);

export function button(label, onClick, { variant = 'default', icon: ic, title, small } = {}) {
  const b = h(`button.k-btn.k-btn-${variant}`, { type: 'button', title: title || null }, ic && icon(ic, small ? 14 : 16), label && h('span', label));
  if (small) b.classList.add('k-btn-sm');
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

export function iconButton(name, onClick, { title = '', active = false, size = 18, cls = '' } = {}) {
  const b = h('button.k-iconbtn', { type: 'button', title, 'aria-label': title, class: cls || null }, icon(name, size));
  if (active) b.classList.add('on');
  if (onClick) b.addEventListener('click', onClick);
  b.setActive = v => { b.classList.toggle('on', !!v); b.setAttribute('aria-pressed', !!v); };
  b.setIcon = n => b.replaceChildren(icon(n, size));
  return b;
}

// ---------- okna modalne / komunikaty ----------
function modalRoot() { return document.getElementById('modal-root') || document.body; }

export function modal({ title, body, actions = [], width = 460, onClose, dismissable = true } = {}) {
  const prevFocus = document.activeElement;
  const close = () => { if (!back.isConnected) return; back.classList.add('closing'); setTimeout(() => back.remove(), 140); document.removeEventListener('keydown', onKey, true); onClose?.(); prevFocus?.focus?.(); };
  const onKey = e => { if (e.key === 'Escape' && dismissable && back === back.parentNode?.lastElementChild) { e.stopPropagation(); close(); } };
  const foot = h('div.k-modal-foot', actions.map(a => button(a.label, async () => { const r = await a.onClick?.(close); if (r !== false) close(); }, { variant: a.variant || 'default', icon: a.icon })));
  const dlg = h('div.k-modal', { role: 'dialog', 'aria-modal': 'true', style: { width: width + 'px' } },
    h('div.k-modal-head', h('h2', title), dismissable && iconButton('close', close, { title: 'Zamknij', size: 16 })),
    h('div.k-modal-body', body), actions.length ? foot : null);
  const back = h('div.k-backdrop', dlg);
  if (dismissable) back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey, true);
  modalRoot().append(back);
  requestAnimationFrame(() => (dlg.querySelector('input,select,textarea,.k-btn-primary') || dlg).focus?.());
  return { el: dlg, close };
}

export function confirmDialog(title, text, okLabel = 'OK', { danger = false, cancelLabel = 'Anuluj' } = {}) {
  return new Promise(res => {
    let done = false;
    modal({ title, body: h('p.k-modal-text', text), onClose: () => { if (!done) res(false); },
      actions: [{ label: cancelLabel, variant: 'ghost', onClick: () => { done = true; res(false); } },
        { label: okLabel, variant: danger ? 'danger' : 'primary', onClick: () => { done = true; res(true); } }] });
  });
}

export function promptDialog(title, label, value = '') {
  return new Promise(res => {
    let done = false;
    const f = textInput({ label, value });
    const m = modal({ title, body: f, width: 400, onClose: () => { if (!done) res(null); },
      actions: [{ label: 'Anuluj', variant: 'ghost' }, { label: 'OK', variant: 'primary', onClick: () => { done = true; res(f.input.value); } }] });
    f.input.addEventListener('keydown', e => { if (e.key === 'Enter') { done = true; res(f.input.value); m.close(); } });
    setTimeout(() => f.input.select(), 30);
  });
}

let toastHost;
export function toast(text, { kind = 'info', ms = 2600 } = {}) {
  if (!toastHost) { toastHost = h('div.k-toasts', { 'aria-live': 'polite' }); document.body.append(toastHost); }
  const ic = { ok: 'check', warn: 'info', error: 'info', info: 'info' }[kind];
  const t = h(`div.k-toast.k-toast-${kind}`, icon(ic, 16), h('span', text));
  toastHost.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 250); }, ms);
}

let openMenu = null;
export function contextMenu(x, y, items) {
  openMenu?.remove();
  const menu = h('div.k-menu', { role: 'menu' });
  for (const it of items) {
    if (it === '-') { menu.append(h('div.k-menu-sep')); continue; }
    const b = h('button.k-menu-item', { type: 'button', disabled: !!it.disabled, role: 'menuitem' },
      h('span.k-menu-ic', { style: it.color ? { color: it.color } : null }, it.icon ? icon(it.icon, 15) : null), h('span.k-menu-label', it.label), it.shortcut && h('kbd', it.shortcut));
    if (it.danger) b.classList.add('danger');
    b.addEventListener('click', () => { close(); it.onClick?.(); });
    menu.append(b);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
  const close = () => { menu.remove(); openMenu = null; removeEventListener('pointerdown', outside, true); removeEventListener('keydown', esc, true); };
  const outside = e => { if (!menu.contains(e.target)) close(); };
  const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { addEventListener('pointerdown', outside, true); addEventListener('keydown', esc, true); });
  openMenu = menu;
  return { close };
}

/** Podpięcie kontrolki pod store jako gest z jednym wpisem undo. mutate(project, value). */
export function storeGesture(mutate) {
  return {
    onStart: () => store.beginGesture(),
    onInput: v => store.live(p => mutate(p, v)),
    onCommit: () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); },
  };
}
