// Skróty klawiszowe: akcje + układy (Kadr, jak w Premiere Pro, jak w DaVinci Resolve) + własne zmiany użytkownika.
// Ignorowane podczas pisania w polach tekstowych i przy otwartym oknie. Litery i cyfry rozpoznawane po fizycznym klawiszu
// (e.code), więc działają tak samo przy polskim układzie klawiatury.
import { store } from '../core/store.js';
import { isTyping, h } from './util.js';
import { transport } from './transportctl.js';
import { timeline, cancelDrag } from './timeline.js';
import { saveProject, openProject } from './project.js';
import { duplicateClips } from './edit.js';
import { modal, toast, select, button } from './widgets.js';

const STORE_KEY = 'kadr.keymap.v1';

// ───────── akcje ─────────
const lazy = (path, name) => (...a) => import(path).then(m => m[name](...a));
const seekMarker = dir => {
  const t = store.playhead, eps = 0.5 / (store.project.fps || 30);
  const ms = (store.project.markers || []).map(m => m.t).sort((a, b) => a - b);
  const n = dir > 0 ? ms.find(x => x > t + eps) : [...ms].reverse().find(x => x < t - eps);
  if (n != null) transport.seek(n); else toast(dir > 0 ? 'Brak dalszych znaczników' : 'Brak wcześniejszych znaczników');
};
export const ACTIONS = [
  { id: 'play', group: 'Odtwarzanie', label: 'Odtwórz / pauza', run: () => transport.toggle() },
  { id: 'shuttleBack', group: 'Odtwarzanie', label: 'Wstecz (J)', run: () => transport.shuttle(-1) },
  { id: 'shuttleStop', group: 'Odtwarzanie', label: 'Stop (K)', run: () => transport.shuttle(0) },
  { id: 'shuttleFwd', group: 'Odtwarzanie', label: 'Naprzód (L)', run: () => transport.shuttle(1) },
  { id: 'frameBack', group: 'Odtwarzanie', label: 'Klatka wstecz', run: () => transport.step(-1) },
  { id: 'frameFwd', group: 'Odtwarzanie', label: 'Klatka naprzód', run: () => transport.step(1) },
  { id: 'frameBack10', group: 'Odtwarzanie', label: '10 klatek wstecz', run: () => transport.step(-10) },
  { id: 'frameFwd10', group: 'Odtwarzanie', label: '10 klatek naprzód', run: () => transport.step(10) },
  { id: 'toStart', group: 'Odtwarzanie', label: 'Początek', run: () => transport.toStart() },
  { id: 'toEnd', group: 'Odtwarzanie', label: 'Koniec', run: () => transport.toEnd() },
  { id: 'split', group: 'Montaż', label: 'Podziel w głowicy', run: () => timeline.split() },
  { id: 'delete', group: 'Montaż', label: 'Usuń (zostaw lukę)', run: () => timeline.deleteSelection(false) },
  { id: 'rippleDelete', group: 'Montaż', label: 'Usuń i zamknij lukę', run: () => timeline.deleteSelection(true) },
  { id: 'duplicate', group: 'Montaż', label: 'Duplikuj', run: () => duplicateClips() },
  { id: 'selectAll', group: 'Montaż', label: 'Zaznacz wszystko', run: () => store.select(store.project.tracks.filter(t => !t.locked).flatMap(t => t.clips.map(c => c.id))) },
  { id: 'deselect', group: 'Montaż', label: 'Anuluj przeciąganie / odznacz', run: () => { if (!cancelDrag() && store.selection.length) store.select([]); } },
  { id: 'nest', group: 'Montaż', label: 'Zagnieźdź zaznaczone klipy', run: () => lazy('./nest.js', 'nestSelection')() },
  { id: 'adjust', group: 'Montaż', label: 'Dodaj warstwę korekcyjną', run: () => lazy('./nest.js', 'addAdjustmentLayer')() },
  { id: 'toolSelect', group: 'Narzędzia', label: 'Narzędzie zaznaczania', run: () => timeline.setTool('select') },
  { id: 'toolRazor', group: 'Narzędzia', label: 'Żyletka', run: () => timeline.setTool('razor') },
  { id: 'snap', group: 'Narzędzia', label: 'Przyciąganie wł./wył.', run: () => timeline.toggleSnap() },
  { id: 'zoomIn', group: 'Narzędzia', label: 'Przybliż oś', run: () => timeline.zoomIn() },
  { id: 'zoomOut', group: 'Narzędzia', label: 'Oddal oś', run: () => timeline.zoomOut() },
  { id: 'zoomFit', group: 'Narzędzia', label: 'Dopasuj oś', run: () => timeline.zoomToFit() },
  { id: 'marker', group: 'Znaczniki', label: 'Dodaj znacznik', run: () => timeline.addMarker() },
  { id: 'markerNext', group: 'Znaczniki', label: 'Następny znacznik', run: () => seekMarker(1) },
  { id: 'markerPrev', group: 'Znaczniki', label: 'Poprzedni znacznik', run: () => seekMarker(-1) },
  { id: 'beats', group: 'Znaczniki', label: 'Rytm muzyki zaznaczonego klipu…', run: () => { const c = store.selectedClip(); if (c) lazy('../audio/beatsui.js', 'openBeatDialog')(c.id); else toast('Zaznacz klip z muzyką', { kind: 'warn' }); } },
  { id: 'undo', group: 'Projekt', label: 'Cofnij', run: () => { store.undo(); prune(); } },
  { id: 'redo', group: 'Projekt', label: 'Ponów', run: () => { store.redo(); prune(); } },
  { id: 'save', group: 'Projekt', label: 'Zapisz projekt', run: () => saveProject() },
  { id: 'saveAs', group: 'Projekt', label: 'Zapisz jako…', run: () => saveProject({ saveAs: true }) },
  { id: 'saveVersion', group: 'Projekt', label: 'Zapisz wersję w historii', run: () => import('./history.js').then(m => m.saveVersion({ label: 'Wersja ręczna', force: true })).then(v => v && toast('Zapisano wersję w historii', { kind: 'ok' })) },
  { id: 'open', group: 'Projekt', label: 'Otwórz projekt', run: () => openProject() },
  { id: 'keymap', group: 'Projekt', label: 'Skróty klawiszowe…', run: () => openKeymapEditor() },
];
const byId = Object.fromEntries(ACTIONS.map(a => [a.id, a]));

// ───────── układy ─────────
const COMMON = {
  play: ['Space'], shuttleBack: ['J'], shuttleStop: ['K'], shuttleFwd: ['L'],
  frameBack: ['←'], frameFwd: ['→'], frameBack10: ['Shift+←'], frameFwd10: ['Shift+→'], toStart: ['Home'], toEnd: ['End'],
  undo: ['Ctrl+Z'], redo: ['Ctrl+Shift+Z', 'Ctrl+Y'], save: ['Ctrl+S'], saveAs: ['Ctrl+Shift+S'], saveVersion: ['Ctrl+Alt+S'], open: ['Ctrl+O'],
  selectAll: ['Ctrl+A'], deselect: ['Escape'], marker: ['M'], keymap: ['Ctrl+Alt+K'],
};
export const PRESETS = {
  kadr: { label: 'Kadr (domyślny)', keys: { ...COMMON,
    split: ['S'], delete: ['Delete', 'Backspace'], rippleDelete: ['Shift+Delete', 'Shift+Backspace'], duplicate: ['Ctrl+D'],
    zoomIn: ['=', 'Ctrl+='], zoomOut: ['-', 'Ctrl+-'], zoomFit: ['Shift+Z'], toolSelect: ['V'], toolRazor: ['C'], snap: ['N'],
    markerNext: ['Shift+↓'], markerPrev: ['Shift+↑'], nest: ['Ctrl+Alt+N'], adjust: ['Ctrl+Alt+A'], beats: ['Ctrl+Alt+B'] } },
  premiere: { label: 'Jak w Premiere Pro', keys: { ...COMMON,
    split: ['Ctrl+K'], delete: ['Delete', 'Backspace'], rippleDelete: ['Shift+Delete', 'Alt+Backspace'], duplicate: [],
    zoomIn: ['='], zoomOut: ['-'], zoomFit: ['\\'], toolSelect: ['V'], toolRazor: ['C'], snap: ['S'],
    markerNext: ['Shift+M'], markerPrev: ['Ctrl+Shift+M'], nest: [], adjust: [], beats: [] } },
  davinci: { label: 'Jak w DaVinci Resolve', keys: { ...COMMON,
    split: ['Ctrl+B', 'Ctrl+\\'], delete: ['Backspace'], rippleDelete: ['Delete', 'Shift+Backspace'], duplicate: [],
    zoomIn: ['Ctrl+='], zoomOut: ['Ctrl+-'], zoomFit: ['Shift+Z'], toolSelect: ['A'], toolRazor: ['B'], snap: ['N'],
    markerNext: ['Shift+↓'], markerPrev: ['Shift+↑'], nest: [], adjust: [], beats: [] } },
};

function loadCfg() {
  try { const c = JSON.parse(localStorage.getItem(STORE_KEY)); if (c && PRESETS[c.preset]) return { preset: c.preset, overrides: c.overrides || {} }; } catch { /* domyślne */ }
  return { preset: 'kadr', overrides: {} };
}
let cfg = loadCfg();
let map = new Map(); // combo -> actionId
const saveCfg = () => { localStorage.setItem(STORE_KEY, JSON.stringify(cfg)); rebuild(); };
export const keysFor = id => cfg.overrides[id] ?? PRESETS[cfg.preset].keys[id] ?? [];
function rebuild() {
  map = new Map();
  for (const a of ACTIONS) for (const k of keysFor(a.id)) if (!map.has(k)) map.set(k, a.id);
}
rebuild();

// ───────── klawisz → zapis „Ctrl+Shift+Z” ─────────
const CODE_NAMES = { Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Equal: '=', Minus: '-', NumpadAdd: '=', NumpadSubtract: '-',
  Backslash: '\\', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", Backquote: '`', Escape: 'Escape',
  Delete: 'Delete', Backspace: 'Backspace', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Enter: 'Enter', Tab: 'Tab', Insert: 'Insert' };
export function comboOf(e) {
  let k = null;
  const c = e.code || '';
  if (/^Key[A-Z]$/.test(c)) k = c.slice(3);
  else if (/^Digit\d$/.test(c)) k = c.slice(5);
  else if (/^F\d{1,2}$/.test(c)) k = c;
  else if (CODE_NAMES[c]) k = CODE_NAMES[c];
  else if (e.key === ' ') k = 'Space';
  else if (e.key && e.key.length === 1) k = e.key.toUpperCase();
  if (!k || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', k].filter(Boolean).join('+');
}

/** Lista do pomocy (zgodność wstecz): [[klawisze, opis]]. */
export const SHORTCUTS = ACTIONS.map(a => [keysFor(a.id).join(' / '), a.label]);

export function initShortcuts() {
  window.addEventListener('keydown', onKey);
}
function onKey(e) {
  if (isTyping(e)) return;
  if (document.querySelector('#modal-root .k-backdrop, .home:not([hidden])')) return; // otwarte okno modalne / ekran projektów
  const combo = comboOf(e);
  if (!combo) return;
  const id = map.get(combo);
  if (!id) return;
  e.preventDefault(); e.stopPropagation();
  try { byId[id].run(e); } catch (err) { console.error(err); }
}
function prune() {
  const ids = store.selection.filter(id => store.findClip(id));
  if (ids.length !== store.selection.length) store.select(ids);
}

// ───────── edytor skrótów ─────────
const FIXED = [['Shift+1 … Shift+6', 'Strony: Montaż, Cięcie, Kolor, Audio, Efekty, Grafika']];
export function openKeymapEditor() {
  const list = h('div.km-list');
  const search = h('input.k-input.km-search', { type: 'search', placeholder: 'Szukaj akcji…' });
  search.addEventListener('keydown', e => e.stopPropagation());
  search.addEventListener('input', () => render());
  const presetSel = select({
    label: 'Układ', value: cfg.preset, options: Object.entries(PRESETS).map(([v, p]) => ({ value: v, label: p.label })),
    onChange: v => { cfg = { preset: v, overrides: {} }; saveCfg(); render(); toast(`Układ: ${PRESETS[v].label}`, { kind: 'ok' }); },
  });
  const resetBtn = button('Przywróć układ', () => { cfg.overrides = {}; saveCfg(); render(); }, { small: true, icon: 'reset', title: 'Usuń własne zmiany i wróć do wybranego układu' });
  let capture = null; // {id, el}

  function setKeys(id, keys) {
    const def = PRESETS[cfg.preset].keys[id] || [];
    if (JSON.stringify(keys) === JSON.stringify(def)) delete cfg.overrides[id]; else cfg.overrides[id] = keys;
    saveCfg();
  }
  function assign(id, combo) {
    const other = ACTIONS.find(a => a.id !== id && keysFor(a.id).includes(combo));
    if (other) { setKeys(other.id, keysFor(other.id).filter(k => k !== combo)); toast(`${combo} zabrany z „${other.label}”`, { kind: 'warn', ms: 3400 }); }
    if (!keysFor(id).includes(combo)) setKeys(id, [...keysFor(id), combo]);
  }
  function render() {
    const q = search.value.trim().toLowerCase();
    const rows = [];
    let group = null;
    for (const a of ACTIONS) {
      if (q && !a.label.toLowerCase().includes(q) && !keysFor(a.id).join(' ').toLowerCase().includes(q)) continue;
      if (a.group !== group) { group = a.group; rows.push(h('div.km-group', group)); }
      const keys = keysFor(a.id);
      const changed = cfg.overrides[a.id] != null;
      const chips = keys.map(k => {
        const x = h('button.km-x', { type: 'button', title: 'Usuń ten skrót' }, '×');
        x.addEventListener('click', () => { setKeys(a.id, keysFor(a.id).filter(y => y !== k)); render(); });
        return h('span.km-key', h('kbd', k), x);
      });
      const add = h('button.km-add', { type: 'button', title: 'Dodaj skrót – potem naciśnij klawisze' }, capture?.id === a.id ? 'Naciśnij klawisze… (Esc anuluje)' : '+');
      if (capture?.id === a.id) add.classList.add('on');
      add.addEventListener('click', () => { capture = capture?.id === a.id ? null : { id: a.id }; render(); });
      rows.push(h('div.km-row', { class: changed ? 'changed' : null }, h('span.km-label', a.label), h('span.km-keys', chips, add)));
    }
    if (!q) { rows.push(h('div.km-group', 'Stałe')); for (const [k, d] of FIXED) rows.push(h('div.km-row', h('span.km-label', d), h('span.km-keys', h('span.km-key', h('kbd', k))))); }
    list.replaceChildren(...rows);
  }
  const onCapture = e => {
    if (!capture) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape' && !e.ctrlKey && !e.shiftKey && !e.altKey) { capture = null; render(); return; }
    const combo = comboOf(e);
    if (!combo) return; // sam modyfikator – czekamy na klawisz
    assign(capture.id, combo); capture = null; render();
  };
  document.addEventListener('keydown', onCapture, true);
  render();
  modal({
    title: 'Skróty klawiszowe', width: 620,
    body: h('div.km', h('div.km-top', presetSel, search, resetBtn), h('p.insp-hint', 'Kliknij „+”, a potem naciśnij nowy skrót. Ten sam skrót przy innej akcji zostanie przeniesiony. Zmiany zapisują się od razu.'), list),
    actions: [{ label: 'Gotowe', variant: 'primary' }],
    onClose: () => document.removeEventListener('keydown', onCapture, true),
  });
}
