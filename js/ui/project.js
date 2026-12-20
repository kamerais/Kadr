// Projekt: okno "Nowy projekt", ustawienia projektu, zapis/odczyt JSON, autozapis do IndexedDB (z plikami mediów).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { createProject, projectDuration } from '../core/model.js';
import { uid } from '../core/ids.js';
import { snapshotFor } from './snapshot.js';
import { mediaRegistry } from '../core/media.js';
import { h, tryImport, debounce } from './util.js';
import { icon } from './icons.js';
import { modal, textInput, select, segmented, button, iconButton, toast, toggle } from './widgets.js';
import { thumbnailEnabled, setThumbnailEnabled } from '../thumbnail/maker.js';
import { forgetThumbs } from './thumbs.js';
import { idb } from '../core/db.js';

export const CATEGORIES = ['Motoryzacja', 'Gaming', 'Vlog', 'Edukacja', 'Podcast', 'Tech', 'Inne'];
export const FPS_LIST = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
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
export const FPS_NEW = FPS_LIST;
const RES_NEW = [{ id: '720p', short: 720, label: '720p' }, ...RES_LIST, { id: 'custom', short: 0, label: 'Własna' }];

/**
 * Formularz nowego projektu (używany w oknie „Nowy projekt” i na ekranie startowym).
 * @returns {Promise<{el:HTMLElement, create:()=>Promise<object|null>, focus:()=>void}>}
 */
export async function buildNewProjectForm({ compact = false } = {}) {
  const { list, def } = await getPresets();
  const st = { name: '', category: 'Vlog', preset: def, res: resIdFor(shortSide(def)), fps: def.fps || 30, w: def.width, h: def.height, sr: 48000 };
  const size = () => {
    if (st.res === 'custom') return { width: Math.max(16, Math.round(st.w / 2) * 2), height: Math.max(16, Math.round(st.h / 2) * 2) };
    return sizeFor(st.preset, RES_NEW.find(r => r.id === st.res).short);
  };
  const summary = h('div.np-summary');
  const updSummary = () => {
    const { width, height } = size();
    summary.replaceChildren(icon('film', 15), h('span', `${width}×${height}`), h('span.dot'), h('span', `${st.fps} kl/s`), h('span.dot'), h('span', `${st.sr / 1000} kHz`), h('span.dot'), h('span', st.category));
  };
  const chips = h('div.chips', CATEGORIES.map(c => {
    const b = h('button.chip', { type: 'button' }, c);
    b.addEventListener('click', () => { st.category = c; chips.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); updSummary(); });
    if (c === st.category) b.classList.add('on');
    return b;
  }));
  const numIn = (val, on) => { const i = h('input.k-input.np-num', { type: 'number', min: 16, max: 8192, step: 2, value: val }); i.addEventListener('input', () => { on(+i.value || 0); updSummary(); }); i.addEventListener('keydown', e => e.stopPropagation()); return i; };
  const wIn = numIn(st.w, v => { st.w = v; }), hIn = numIn(st.h, v => { st.h = v; });
  const custom = h('div.np-custom', { hidden: true }, wIn, h('span', '×'), hIn, h('span.k-help', 'px'));
  const resSeg = segmented({ value: st.res, options: RES_NEW.map(r => ({ value: r.id, label: r.label })), onChange: v => {
    if (v === 'custom') { const s = size(); st.w = s.width; st.h = s.height; wIn.value = st.w; hIn.value = st.h; }
    st.res = v; custom.hidden = v !== 'custom'; updSummary();
  } });
  const fpsSeg = segmented({ value: st.fps, options: FPS_NEW.map(f => ({ value: f, label: String(f) })), onChange: v => { st.fps = v; updSummary(); } });
  const srSeg = segmented({ value: st.sr, options: [{ value: 44100, label: '44,1 kHz' }, { value: 48000, label: '48 kHz' }], onChange: v => { st.sr = v; updSummary(); } });
  const presetSel = select({
    label: 'Preset renderu (platforma)', value: st.preset.id,
    options: list.map(p => ({ value: p.id, label: `${p.label}${p.platform && !p.label.includes(p.platform) ? ' – ' + p.platform : ''}` })),
    onChange: id => {
      st.preset = list.find(p => p.id === id) || def; st.fps = st.preset.fps || st.fps;
      if (st.res !== 'custom') st.res = resIdFor(shortSide(st.preset));
      fpsSeg.setValue(st.fps); resSeg.setValue(st.res); updSummary();
    },
  });
  const name = textInput({ label: 'Nazwa projektu', value: '', placeholder: 'np. Vlog z trasy – odcinek 3', onInput: v => { st.name = v; } });
  const el = h('div.np', { class: compact ? 'np-compact' : null },
    name,
    h('div.k-field', h('label.k-label', 'Kategoria treści'), chips),
    presetSel,
    h('div.k-field', h('label.k-label', 'Rozdzielczość'), resSeg, custom),
    h('div.k-field', h('label.k-label', 'Klatki na sekundę (FPS)'), fpsSeg),
    h('div.k-field', h('label.k-label', 'Częstotliwość dźwięku'), srSeg),
    summary);
  updSummary();
  return {
    el,
    focus: () => name.input.focus(),
    async create() {
      const { width, height } = size();
      if (width < 16 || height < 16) { toast('Podaj poprawną rozdzielczość', { kind: 'warn' }); return null; }
      await autosaveNow();
      const p = ensureProjectFields(createProject({ name: st.name.trim() || defaultName(), fps: st.fps, width, height, preset: st.preset.id }));
      p.category = st.category; p.sampleRate = st.sr; p.createdAt = Date.now();
      fileHandle = null; persistCurrent = true;
      store.load(p); store.setPlayhead(0);
      await autosaveNow();
      toast(`Utworzono projekt „${p.name}”`, { kind: 'ok' });
      return p;
    },
  };
}
const defaultName = () => 'Projekt ' + new Date().toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });

export async function openNewProjectDialog() {
  const form = await buildNewProjectForm();
  modal({ title: 'Nowy projekt', body: form.el, width: 560, actions: [
    { label: 'Anuluj', variant: 'ghost' },
    { label: 'Utwórz projekt', variant: 'primary', icon: 'check', onClick: async () => { const p = await form.create(); if (!p) return false; bus.emit('ui:home', { open: false }); } }] });
  requestAnimationFrame(form.focus);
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
      listEl, h('div.k-row', urlIn, button('Dodaj', add, { icon: 'plus', small: true }))),
    h('div.k-field',
      h('label.k-label', 'Dodatki (opcjonalne)'),
      toggle({ label: 'Generator miniatur YouTube (przycisk „Miniatura” na stronach Montaż i Grafika)', value: thumbnailEnabled(), onChange: v => setThumbnailEnabled(v) }),
      h('p.k-help', 'Ustawienie całej aplikacji, domyślnie wyłączone. Zmienia się od razu.')));
  modal({ title: 'Ustawienia projektu', body, width: 540, actions: [
    { label: 'Anuluj', variant: 'ghost' },
    { label: 'Zapisz', variant: 'primary', icon: 'check', onClick: () => {
      const preset = list.find(x => x.id === st.preset) || { width: p.width, height: p.height };
      const short = RES_LIST.find(r => r.id === st.res).short;
      const { width, height } = sizeFor(preset, short);
      store.update(pp => { Object.assign(pp, { name: st.name.trim() || pp.name, category: st.category, fps: st.fps, preset: st.preset, width, height, inspirations: st.inspirations }); }, 'project-settings');
    } }] });
}

// ---------------- IndexedDB: biblioteka projektów + pliki mediów ----------------
// kv: ustawienia (np. ostatni projekt) · files: pliki mediów (klucz = media.id, wspólne dla projektów)
// projects: {id, name, savedAt, width, height, fps, category, clips, mediaCount, duration, thumb, project}
const MAX_FILE_CACHE = 1.5 * 1024 ** 3;
async function cacheFile(media) {
  const f = mediaRegistry.file(media.id);
  if (!f || f.size > MAX_FILE_CACHE) return;
  try { await idb('files', 'readwrite', s => s.put({ file: f, name: f.name, size: f.size }, media.id)); }
  catch (e) { console.warn('[Kadr] nie zapisano pliku w IndexedDB:', e.message); }
}

const hasWork = p => !!(p && (p.media?.length || p.tracks?.some(t => t.clips?.length)));
const clipCount = p => p.tracks.reduce((s, t) => s + t.clips.length, 0);
// Pusty projekt startowy nie trafia do biblioteki, dopóki użytkownik czegoś nie zrobi albo nie utworzy go jawnie.
let persistCurrent = false;

export let lastSaved = null;
const setSaveState = (state, extra) => bus.emit('ui:save-state', { state, at: Date.now(), ...extra });
export async function autosaveNow() {
  const p = store.project;
  if (!persistCurrent && !hasWork(p)) return;
  persistCurrent = true;
  try {
    setSaveState('saving');
    const prev = await idb('projects', 'readonly', s => s.get(p.id)).catch(() => null);
    const thumb = snapshotFor(p.id) || prev?.thumb || null;
    const rec = {
      id: p.id, name: p.name, savedAt: Date.now(), createdAt: p.createdAt || prev?.createdAt || Date.now(),
      width: p.width, height: p.height, fps: p.fps, category: p.category || 'Inne',
      clips: clipCount(p), mediaCount: p.media.length, duration: projectDuration(p), thumb, project: p,
    };
    await idb('projects', 'readwrite', s => s.put(rec, p.id));
    await idb('kv', 'readwrite', s => s.put(p.id, 'lastProjectId'));
    lastSaved = Date.now(); setSaveState('saved');
    bus.emit('projects:changed', { id: p.id });
  } catch (e) { console.warn('[Kadr] autozapis:', e); setSaveState('error', { message: e.message }); }
}
const autosaveSoon = debounce(autosaveNow, 1200);

export async function relinkFromCache(project) {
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

/** Lista projektów z biblioteki (najnowsze najpierw). */
export async function listProjects() {
  try {
    const all = await idb('projects', 'readonly', s => s.getAll());
    return (all || []).sort((a, b) => b.savedAt - a.savedAt);
  } catch (e) { console.warn('[Kadr] lista projektów:', e.message); return []; }
}
export const currentProjectId = () => store.project.id;
export const isCurrentPersisted = () => persistCurrent;

/** Otwiera projekt z biblioteki. */
export async function openProjectById(id) {
  if (id === store.project.id && persistCurrent) return true;
  const rec = await idb('projects', 'readonly', s => s.get(id)).catch(() => null);
  if (!rec?.project) { toast('Nie znaleziono projektu', { kind: 'error' }); return false; }
  await autosaveNow();
  const p = ensureProjectFields(rec.project);
  const missing = await relinkFromCache(p);
  fileHandle = null; persistCurrent = true;
  store.load(p); store.setPlayhead(0);
  await autosaveNow();
  toast(missing ? `Otwarto „${p.name}”. Brakuje ${missing} plik(ów) – kliknij je w bibliotece, aby wskazać.` : `Otwarto „${p.name}”`, { kind: missing ? 'warn' : 'ok', ms: missing ? 4200 : 2200 });
  return true;
}

export async function renameProjectById(id, name) {
  if (id === store.project.id) { store.update(p => { p.name = name; }, 'rename'); await autosaveNow(); return; }
  const rec = await idb('projects', 'readonly', s => s.get(id));
  if (!rec) return;
  rec.name = rec.project.name = name;
  await idb('projects', 'readwrite', s => s.put(rec, id));
  bus.emit('projects:changed', { id });
}

export async function duplicateProjectById(id) {
  if (id === store.project.id) await autosaveNow();
  const rec = await idb('projects', 'readonly', s => s.get(id));
  if (!rec) return null;
  const copy = JSON.parse(JSON.stringify(rec));
  copy.id = copy.project.id = uid('prj');
  copy.name = copy.project.name = rec.name + ' (kopia)';
  copy.savedAt = copy.createdAt = Date.now();
  await idb('projects', 'readwrite', s => s.put(copy, copy.id));
  bus.emit('projects:changed', { id: copy.id });
  return copy;
}

/** Usuwa projekt z biblioteki i pliki mediów, których nie używa już żaden inny projekt. */
export async function deleteProjectById(id) {
  await idb('projects', 'readwrite', s => s.delete(id));
  (await tryImport('./history.js'))?.deleteHistory?.(id);
  const rest = await listProjects();
  const used = new Set(rest.flatMap(r => r.project.media.map(m => m.id)));
  if (id !== store.project.id) for (const m of store.project.media) used.add(m.id);
  try {
    const keys = await idb('files', 'readonly', s => s.getAllKeys());
    const drop = (keys || []).filter(k => !used.has(k));
    if (drop.length) await idb('files', 'readwrite', s => { for (const k of drop) s.delete(k); });
  } catch (e) { console.warn('[Kadr] sprzątanie plików:', e.message); }
  await (await tryImport('../proxy/proxy.js'))?.pruneProxies?.(used); // lżejsze kopie nieużywanych plików
  if (id === store.project.id) { persistCurrent = false; fileHandle = null; store.load(ensureProjectFields(createProject())); }
  bus.emit('projects:changed', { id });
}

export async function initPersistence() {
  bus.on('project:changed', ({ reason }) => { if (reason !== 'live') autosaveSoon(); });
  // zapis od razu przy chowaniu/zamykaniu okna – nie czekamy na debounce
  const flush = () => { autosaveNow(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', flush);
  bus.on('media:added', ({ media }) => cacheFile(media));
  // migracja z wersji 0.1 (jeden autozapis w kv) do biblioteki projektów
  try {
    const old = await idb('kv', 'readonly', s => s.get('autosave'));
    if (old?.project && hasWork(old.project)) {
      const p = ensureProjectFields(old.project);
      const exists = await idb('projects', 'readonly', s => s.get(p.id));
      if (!exists) await idb('projects', 'readwrite', s => s.put({
        id: p.id, name: p.name, savedAt: old.savedAt || Date.now(), createdAt: old.savedAt || Date.now(), width: p.width, height: p.height, fps: p.fps,
        category: p.category, clips: clipCount(p), mediaCount: p.media.length, duration: projectDuration(p), thumb: null, project: p,
      }, p.id));
    }
    if (old) await idb('kv', 'readwrite', s => s.delete('autosave'));
  } catch (e) { console.warn('[Kadr] IndexedDB niedostępne:', e.message); }
  ensureProjectFields(store.project);
  // miniatura po zmianie klatki w pauzie (np. po przewinięciu) – zapis przy następnym autozapisie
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
    await autosaveNow();
    const missing = await relinkFromCache(p);
    persistCurrent = true;
    store.load(ensureProjectFields(p)); store.setPlayhead(0);
    bus.emit('ui:home', { open: false });
    toast(missing ? `Otwarto „${p.name}”. Wskaż ${missing} brakujących plików w bibliotece.` : `Otwarto „${p.name}”`, { kind: missing ? 'warn' : 'ok', ms: 4200 });
  } catch (e) { toast('Błędny plik projektu: ' + e.message, { kind: 'error' }); }
}
