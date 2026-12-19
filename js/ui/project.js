// Projekt: okno "Nowy projekt", ustawienia projektu, zapis/odczyt JSON, autozapis do IndexedDB (z plikami mediów).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { createProject } from '../core/model.js';
import { mediaRegistry } from '../core/media.js';
import { h, tryImport, debounce } from './util.js';
import { icon } from './icons.js';
import { modal, textInput, select, segmented, button, iconButton, toast, confirmDialog } from './widgets.js';
import { forgetThumbs } from './thumbs.js';

export const CATEGORIES = ['Motoryzacja', 'Gaming', 'Vlog', 'Edukacja', 'Podcast', 'Tech', 'Inne'];
export const FPS_LIST = [23.976, 24, 25, 30, 50, 60];
export const RES_LIST = [{ id: '1080p', short: 1080, label: '1080p' }, { id: '1440p', short: 1440, label: '1440p' }, { id: '4k', short: 2160, label: '4K' }];
const FALLBACK_PRESETS = [
  { id: 'youtube-1080p', label: 'YouTube 1080p', platform: 'YouTube', width: 1920, height: 1080, fps: 30 },
  { id: 'youtube-1440p', label: 'YouTube 1440p', platform: 'YouTube', width: 2560, height: 1440, fps: 30 },
  { id: 'youtube-2160p', label: 'YouTube 4K', platform: 'YouTube', width: 3840, height: 2160, fps: 30 },
  { id: 'shorts', label: 'Pionowe 9:16 (Shorts / TikTok / Reels)', platform: 'Pionowe', width: 1080, height: 1920, fps: 30 },
];
export async function getPresets() {
  const m = await tryImport('../export/presets.js');
  const list = Array.isArray(m?.PRESETS) && m.PRESETS.length ? m.PRESETS.filter(p => p && p.width && p.height) : FALLBACK_PRESETS;
  const def = list.find(p => p.id === m?.DEFAULT_PRESET_ID) || list.find(p => /youtube/i.test(p.id + p.platform)) || list[0];
  return { list, def };
}

/** Uzupełnia pola projektu dodane przez UI (kategoria, inspiracje, znaczniki). */
export function ensureProjectFields(p) {
  p.category ??= 'Inne';
  p.inspirations ??= [];
  p.markers ??= [];
  p.ai ??= { plan: null, notes: [] };
  return p;
}

function sizeFor(preset, short) {
  const aspect = preset.width / preset.height;
  const even = v => Math.round(v / 2) * 2;
  return aspect >= 1 ? { width: even(short * aspect), height: short } : { width: short, height: even(short / aspect) };
}
const shortSide = p => Math.min(p.width, p.height);
const resIdFor = short => (RES_LIST.find(r => r.short === short) || RES_LIST[0]).id;

// ---------------- Nowy projekt ----------------
export async function openNewProjectDialog({ first = false } = {}) {
  const { list, def } = await getPresets();
  const st = { name: 'Nowy projekt', category: 'Vlog', preset: def, res: resIdFor(shortSide(def)), fps: def.fps || 30 };
  const summary = h('div.np-summary');
  const updSummary = () => {
    const { width, height } = sizeFor(st.preset, RES_LIST.find(r => r.id === st.res).short);
    summary.replaceChildren(icon('film', 15), h('span', `${width}×${height}`), h('span.dot'), h('span', `${st.fps} kl/s`), h('span.dot'), h('span', st.preset.label), h('span.dot'), h('span', st.category));
  };
  const chips = h('div.chips', CATEGORIES.map(c => {
    const b = h('button.chip', { type: 'button' }, c);
    b.addEventListener('click', () => { st.category = c; chips.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); updSummary(); });
    if (c === st.category) b.classList.add('on');
    return b;
  }));
  const resSeg = segmented({ value: st.res, options: RES_LIST.map(r => ({ value: r.id, label: r.label })), onChange: v => { st.res = v; updSummary(); } });
  const fpsSeg = segmented({ value: st.fps, options: FPS_LIST.map(f => ({ value: f, label: String(f) })), onChange: v => { st.fps = v; updSummary(); } });
  const presetSel = select({
    label: 'Preset renderu', value: st.preset.id,
    options: list.map(p => ({ value: p.id, label: `${p.label}${p.platform && !p.label.includes(p.platform) ? ' – ' + p.platform : ''}` })),
    onChange: id => { st.preset = list.find(p => p.id === id) || def; st.fps = st.preset.fps || st.fps; st.res = resIdFor(shortSide(st.preset)); fpsSeg.setValue(st.fps); resSeg.setValue(st.res); updSummary(); },
  });
  const name = textInput({ label: 'Nazwa projektu', value: st.name, onInput: v => { st.name = v; } });
  const body = h('div.np',
    first && h('p.k-modal-text', 'Ustaw parametry nowego projektu. Możesz je zmienić później w ustawieniach.'),
    name,
    h('div.k-field', h('label.k-label', 'Kategoria treści'), chips),
    presetSel,
    h('div.np-grid', h('div.k-field', h('label.k-label', 'Rozdzielczość'), resSeg), h('div.k-field', h('label.k-label', 'Klatki na sekundę'), fpsSeg)),
    summary);
  updSummary();
  modal({ title: 'Nowy projekt', body, width: 520, actions: [
    { label: 'Anuluj', variant: 'ghost' },
    { label: 'Utwórz projekt', variant: 'primary', icon: 'check', onClick: async () => {
      const hasWork = store.project.media.length || store.project.tracks.some(t => t.clips.length);
      if (hasWork && !(await confirmDialog('Zastąpić bieżący projekt?', 'Bieżący projekt zostanie zamknięty. Jeśli chcesz do niego wrócić, zapisz go najpierw (Ctrl+S).', 'Utwórz nowy'))) return false;
      const { width, height } = sizeFor(st.preset, RES_LIST.find(r => r.id === st.res).short);
      const p = ensureProjectFields(createProject({ name: st.name.trim() || 'Nowy projekt', fps: st.fps, width, height, preset: st.preset.id }));
      p.category = st.category;
      fileHandle = null;
      store.load(p); store.setPlayhead(0);
      toast(`Utworzono projekt „${p.name}”`, { kind: 'ok' });
    } }] });
}

// ---------------- Ustawienia projektu ----------------
export async function openProjectSettings() {
  const p = store.project; ensureProjectFields(p);
  const { list } = await getPresets();
  const st = { name: p.name, category: p.category, fps: p.fps, res: resIdFor(shortSide(p)), preset: p.preset, inspirations: [...p.inspirations] };
  const chips = h('div.chips', CATEGORIES.map(c => {
    const b = h('button.chip', { type: 'button' }, c);
    if (c === st.category) b.classList.add('on');
    b.addEventListener('click', () => { st.category = c; chips.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); });
    return b;
  }));
  const listEl = h('ul.insp-list');
  const renderList = () => listEl.replaceChildren(...(st.inspirations.length ? st.inspirations.map((u, i) => h('li',
    icon('link', 14), h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', title: u }, u),
    iconButton('close', () => { st.inspirations.splice(i, 1); renderList(); }, { title: 'Usuń', size: 13 }))) : [h('li.muted', 'Brak – dodaj linki do kanałów, których styl lubisz.')]));
  renderList();
  const urlIn = h('input.k-input', { type: 'url', placeholder: 'https://… (link do kanału)' });
  const add = () => {
    const v = urlIn.value.trim(); if (!v) return;
    if (!/^https?:\/\/\S+$/i.test(v)) { toast('Podaj pełny adres zaczynający się od https://', { kind: 'warn' }); return; }
    if (!st.inspirations.includes(v)) st.inspirations.push(v);
    urlIn.value = ''; renderList();
  };
  urlIn.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') add(); });
  const presetOpts = list.map(x => ({ value: x.id, label: x.label }));
  if (!presetOpts.some(o => o.value === st.preset)) presetOpts.unshift({ value: st.preset, label: st.preset });
  const body = h('div.np',
    textInput({ label: 'Nazwa projektu', value: st.name, onInput: v => { st.name = v; } }),
    h('div.k-field', h('label.k-label', 'Kategoria treści'), chips),
    select({ label: 'Preset renderu', value: st.preset, options: presetOpts, onChange: v => { st.preset = v; } }),
    h('div.np-grid',
      h('div.k-field', h('label.k-label', 'Rozdzielczość'), segmented({ value: st.res, options: RES_LIST.map(r => ({ value: r.id, label: r.label })), onChange: v => { st.res = v; } })),
      h('div.k-field', h('label.k-label', 'Klatki na sekundę'), segmented({ value: st.fps, options: FPS_LIST.map(f => ({ value: f, label: String(f) })), onChange: v => { st.fps = v; } }))),
    h('div.k-field.insp-block',
      h('label.k-label', 'Kanały inspiracji (dla przyszłego AI)'),
      h('p.k-help', 'Linki do kanałów, których styl montażu ma brać pod uwagę przyszły reżyser AI. Zapisywane w projekcie.'),
      listEl, h('div.k-row', urlIn, button('Dodaj', add, { icon: 'plus', small: true }))));
  modal({ title: 'Ustawienia projektu', body, width: 540, actions: [
    { label: 'Anuluj', variant: 'ghost' },
    { label: 'Zapisz', variant: 'primary', icon: 'check', onClick: () => {
      const preset = list.find(x => x.id === st.preset) || { width: p.width, height: p.height };
      const short = RES_LIST.find(r => r.id === st.res).short;
      const { width, height } = sizeFor(preset, short);
      store.update(pp => { Object.assign(pp, { name: st.name.trim() || pp.name, category: st.category, fps: st.fps, preset: st.preset, width, height, inspirations: st.inspirations }); }, 'project-settings');
    } }] });
}

// ---------------- IndexedDB ----------------
let dbP;
function db() {
  dbP ||= new Promise((res, rej) => {
    const r = indexedDB.open('kadr', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbP;
}
async function idb(storeName, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(storeName, mode); const s = tx.objectStore(storeName);
    const req = fn(s); tx.oncomplete = () => res(req?.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  });
}
const MAX_FILE_CACHE = 1.5 * 1024 ** 3;
async function cacheFile(media) {
  const f = mediaRegistry.file(media.id);
  if (!f || f.size > MAX_FILE_CACHE) return;
  try { await idb('files', 'readwrite', s => s.put({ file: f, name: f.name, size: f.size }, media.id)); }
  catch (e) { console.warn('[Kadr] nie zapisano pliku w IndexedDB:', e.message); }
}

export let lastSaved = null;
const setSaveState = (state, extra) => bus.emit('ui:save-state', { state, at: Date.now(), ...extra });
export async function autosaveNow() {
  try {
    setSaveState('saving');
    await idb('kv', 'readwrite', s => s.put({ project: store.project, savedAt: Date.now() }, 'autosave'));
    lastSaved = Date.now(); setSaveState('saved');
  } catch (e) { console.warn('[Kadr] autozapis:', e); setSaveState('error', { message: e.message }); }
}
const autosaveSoon = debounce(autosaveNow, 1200);

async function relinkFromCache(project) {
  let missing = 0;
  for (const m of project.media) {
    if (mediaRegistry.get(m.id)) continue;
    try {
      const rec = await idb('files', 'readonly', s => s.get(m.id));
      if (rec?.file) { mediaRegistry.relink(m.id, rec.file); forgetThumbs(m.id); } else missing++;
    } catch { missing++; }
  }
  return missing;
}

export async function initPersistence() {
  bus.on('project:changed', ({ reason }) => { if (reason !== 'live') autosaveSoon(); });
  bus.on('media:added', ({ media }) => cacheFile(media));
  let rec = null;
  try { rec = await idb('kv', 'readonly', s => s.get('autosave')); } catch (e) { console.warn('[Kadr] IndexedDB niedostępne:', e.message); }
  const p = rec?.project;
  const hasWork = p && (p.media?.length || p.tracks?.some(t => t.clips?.length));
  if (!hasWork) { ensureProjectFields(store.project); return; }
  const when = new Date(rec.savedAt).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });
  const clips = p.tracks.reduce((s, t) => s + t.clips.length, 0);
  const ok = await confirmDialog('Przywrócić ostatnią sesję?',
    h('span', 'Znaleziono automatycznie zapisany projekt ', h('strong', `„${p.name}”`), ` (${when}): ${p.media.length} plik(ów), ${clips} klip(ów).`),
    'Przywróć', { cancelLabel: 'Zacznij od nowa' });
  if (ok) {
    const missing = await relinkFromCache(p);
    store.load(ensureProjectFields(p));
    toast(missing ? `Przywrócono. Brakuje ${missing} plik(ów) – kliknij je w bibliotece, aby wskazać.` : 'Przywrócono ostatnią sesję', { kind: missing ? 'warn' : 'ok', ms: 4200 });
  } else {
    ensureProjectFields(store.project);
    try { await idb('files', 'readwrite', s => s.clear()); } catch { }
    autosaveNow();
  }
}

// ---------------- plik projektu (.kadr.json) ----------------
let fileHandle = null;
const fileName = () => (store.project.name || 'projekt').replace(/[\\/:*?"<>|]+/g, '_') + '.kadr.json';
export async function saveProject({ saveAs = false } = {}) {
  const json = JSON.stringify(store.project, null, 1);
  await autosaveNow();
  try {
    if (window.showSaveFilePicker) {
      if (!fileHandle || saveAs) fileHandle = await window.showSaveFilePicker({ suggestedName: fileName(), types: [{ description: 'Projekt Kadr', accept: { 'application/json': ['.json'] } }] });
      const w = await fileHandle.createWritable(); await w.write(json); await w.close();
      toast(`Zapisano: ${fileHandle.name}`, { kind: 'ok' }); return;
    }
  } catch (e) { if (e.name === 'AbortError') return; console.warn(e); }
  const a = h('a', { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: fileName() });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Pobrano plik projektu', { kind: 'ok' });
}

export async function openProject() {
  let file;
  try {
    if (window.showOpenFilePicker) {
      const [hd] = await window.showOpenFilePicker({ types: [{ description: 'Projekt Kadr', accept: { 'application/json': ['.json'] } }] });
      file = await hd.getFile(); fileHandle = hd;
    } else {
      file = await new Promise(res => { const i = h('input', { type: 'file', accept: '.json,application/json' }); i.onchange = () => res(i.files[0]); i.click(); });
    }
  } catch (e) { if (e.name !== 'AbortError') toast('Nie udało się otworzyć: ' + e.message, { kind: 'error' }); return; }
  if (!file) return;
  await loadProjectFile(file);
}
export async function loadProjectFile(file) {
  try {
    const p = JSON.parse(await file.text());
    if (!p || !Array.isArray(p.tracks) || !Array.isArray(p.media)) throw new Error('to nie jest projekt Kadr');
    const missing = await relinkFromCache(p);
    store.load(ensureProjectFields(p)); store.setPlayhead(0);
    toast(missing ? `Otwarto „${p.name}”. Wskaż ${missing} brakujących plików w bibliotece.` : `Otwarto „${p.name}”`, { kind: missing ? 'warn' : 'ok', ms: 4200 });
  } catch (e) { toast('Błędny plik projektu: ' + e.message, { kind: 'error' }); }
}
