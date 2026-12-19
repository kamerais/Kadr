// Historia wersji projektu: automatyczne migawki co kilka minut pracy + wersje zapisane ręcznie z nazwą.
// Migawki leżą w IndexedDB (magazyn 'versions', klucz `${projectId}:${at}`), niezależnie od cofania (Ctrl+Z),
// więc przetrwają zamknięcie aplikacji. Przywrócenie wersji jest zwykłą zmianą projektu – da się je cofnąć.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { projectDuration } from '../core/model.js';
import { uid } from '../core/ids.js';
import { idb } from '../core/db.js';
import { snapshotFor } from './snapshot.js';
import { h } from './util.js';
import { icon } from './icons.js';
import { modal, button, iconButton, toast, confirmDialog, promptDialog } from './widgets.js';

export const AUTO_EVERY_MS = 3 * 60 * 1000;   // automatyczna migawka najwyżej co 3 min pracy
const MAX_AUTO = 60;                          // górny limit migawek automatycznych na projekt
const CSS_HREF = new URL('../../css/history.css', import.meta.url).href;

const clipCount = p => p.tracks.reduce((s, t) => s + t.clips.length, 0);
const hasWork = p => !!(p && (p.media?.length || p.tracks?.some(t => t.clips?.length)));
const keyFor = (projectId, at) => `${projectId}:${String(at).padStart(15, '0')}`;
const range = projectId => IDBKeyRange.bound(`${projectId}:`, `${projectId}:\uffff`);

// stan bieżącego projektu
let dirty = false;          // zmiany od ostatniej migawki
let lastAt = 0;             // czas ostatniej migawki bieżącego projektu
let lastJson = '';          // treść ostatniej migawki (bez duplikatów)
let trackedId = null;

/** Wszystkie wersje projektu (najnowsze najpierw). */
export async function listVersions(projectId = store.project.id) {
  try {
    const all = await idb('versions', 'readonly', s => s.getAll(range(projectId)));
    return (all || []).sort((a, b) => b.at - a.at);
  } catch (e) { console.warn('[Kadr] historia wersji:', e.message); return []; }
}

/**
 * Zapisuje migawkę bieżącego projektu.
 * @param {{label?:string, auto?:boolean, force?:boolean}} o
 * @returns {Promise<object|null>} zapisana wersja albo null (brak zmian / pusty projekt)
 */
export async function saveVersion({ label = '', auto = false, force = false } = {}) {
  const p = store.project;
  if (!hasWork(p)) return null;
  const json = JSON.stringify(p);
  if (!force && json === lastJson && trackedId === p.id) { if (!auto && label) return renameLatest(p.id, label); return null; }
  const at = Math.max(Date.now(), lastAt + 1);
  const rec = {
    projectId: p.id, at, label: label.trim(), auto, name: p.name,
    clips: clipCount(p), mediaCount: p.media.length, duration: projectDuration(p),
    width: p.width, height: p.height, fps: p.fps,
    thumb: snapshotFor(p.id) || null, project: JSON.parse(json),
  };
  try {
    await idb('versions', 'readwrite', s => s.put(rec, keyFor(p.id, at)));
  } catch (e) { console.warn('[Kadr] nie zapisano wersji:', e.message); return null; }
  trackedId = p.id; lastAt = at; lastJson = json; dirty = false;
  if (auto) prune(p.id).catch(() => {});
  bus.emit('history:changed', { projectId: p.id });
  return rec;
}

async function renameLatest(projectId, label) {
  const [v] = await listVersions(projectId);
  if (!v) return null;
  v.label = label.trim(); v.auto = false;
  await idb('versions', 'readwrite', s => s.put(v, keyFor(projectId, v.at)));
  bus.emit('history:changed', { projectId });
  return v;
}

/**
 * Przerzedzanie automatycznych migawek (nazwane zostają zawsze):
 * ostatnie 2 h – wszystkie, do 2 dni – jedna na 30 min, starsze – jedna na dzień, razem najwyżej MAX_AUTO.
 */
export async function prune(projectId) {
  const list = (await listVersions(projectId)).filter(v => v.auto);
  const now = Date.now(), keep = new Set(), seen = new Set();
  for (const v of list) {
    const age = now - v.at;
    const bucket = age < 2 * 3600e3 ? 'r' + v.at : age < 2 * 86400e3 ? 'h' + Math.floor(v.at / 1800e3) : 'd' + new Date(v.at).toDateString();
    if (seen.has(bucket)) continue;
    seen.add(bucket); keep.add(v.at);
  }
  const drop = list.filter((v, i) => !keep.has(v.at) || i >= MAX_AUTO);
  if (drop.length) await idb('versions', 'readwrite', s => { for (const v of drop) s.delete(keyFor(projectId, v.at)); });
}

export async function deleteVersion(projectId, at) {
  await idb('versions', 'readwrite', s => s.delete(keyFor(projectId, at)));
  bus.emit('history:changed', { projectId });
}

/** Usuwa całą historię projektu (przy usuwaniu projektu z biblioteki). */
export async function deleteHistory(projectId) {
  try { await idb('versions', 'readwrite', s => s.delete(range(projectId))); } catch (e) { console.warn('[Kadr] historia:', e.message); }
}

/** Przywraca wersję do bieżącego projektu (cofalne Ctrl+Z). Przedtem zapisuje stan „Przed przywróceniem”. */
export async function restoreVersion(v) {
  if (v.projectId !== store.project.id) throw new Error('wersja należy do innego projektu');
  await saveVersion({ label: 'Przed przywróceniem', auto: true });
  const snap = JSON.parse(JSON.stringify(v.project));
  const { relinkFromCache, autosaveNow } = await import('./project.js');
  const missing = await relinkFromCache(snap);
  store.update(p => {
    for (const k of Object.keys(p)) delete p[k];
    Object.assign(p, snap, { id: p.id ?? snap.id });
  }, 'restore');
  store.select([]);
  // po przywróceniu stan = ta wersja, więc następna migawka powstanie dopiero po kolejnych zmianach
  lastJson = JSON.stringify(store.project); dirty = false;
  await autosaveNow();
  bus.emit('render:request');
  return { missing };
}

/** Otwiera wersję jako osobny projekt w bibliotece. */
export async function openVersionAsCopy(v) {
  const p = JSON.parse(JSON.stringify(v.project));
  p.id = uid('prj');
  p.name = `${v.project.name} (${fmtWhen(v.at)})`;
  p.createdAt = Date.now();
  await idb('projects', 'readwrite', s => s.put({
    id: p.id, name: p.name, savedAt: Date.now(), createdAt: p.createdAt, width: p.width, height: p.height, fps: p.fps,
    category: p.category || 'Inne', clips: clipCount(p), mediaCount: p.media.length, duration: projectDuration(p), thumb: v.thumb, project: p,
  }, p.id));
  bus.emit('projects:changed', { id: p.id });
  const { openProjectById } = await import('./project.js');
  return openProjectById(p.id);
}

// ---------------- automatyczne migawki ----------------
let timer = null;
function schedule() {
  clearTimeout(timer);
  const wait = Math.max(5000, AUTO_EVERY_MS - (Date.now() - lastAt));
  timer = setTimeout(() => { if (dirty) saveVersion({ auto: true }); }, wait);
}

async function onProjectLoaded() {
  const p = store.project;
  trackedId = p.id; dirty = false;
  const [last] = await listVersions(p.id);
  lastAt = last?.at || 0;
  lastJson = last ? JSON.stringify(last.project) : '';
  // pierwsze otwarcie projektu z pracą, bez żadnej historii – punkt wyjścia
  if (!last && hasWork(p)) await saveVersion({ auto: true, label: 'Stan przy otwarciu' });
}

export function initHistory() {
  if (!document.querySelector(`link[href="${CSS_HREF}"]`)) document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));
  bus.on('project:changed', ({ reason }) => {
    if (reason === 'load') { onProjectLoaded(); return; }
    if (reason === 'live' || reason === 'probe') return;
    if (store.project.id !== trackedId) { onProjectLoaded(); return; }
    dirty = true;
    schedule();
  });
  // ostatnia migawka przy zamykaniu / chowaniu okna (zapis do IndexedDB zdąży w 'hidden')
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty && Date.now() - lastAt > 30e3) saveVersion({ auto: true }); });
  onProjectLoaded();
  window.__kadrHistory = { saveVersion, listVersions, restoreVersion, prune };
}

// ---------------- okno „Historia wersji” ----------------
const fmtTime = at => new Date(at).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
function fmtDay(at) {
  const d = new Date(at), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Dzisiaj';
  if (d.toDateString() === y.toDateString()) return 'Wczoraj';
  return d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
}
const fmtWhen = at => `${new Date(at).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' })} ${fmtTime(at)}`;
function fmtAgo(at) {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return 'przed chwilą';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min temu`;
  const hh = Math.round(m / 60);
  if (hh < 24) return `${hh} h temu`;
  return fmtWhen(at);
}
const fmtDur = sec => { sec = Math.round(sec || 0); const m = Math.floor(sec / 60), s = sec % 60; return m ? `${m}:${String(s).padStart(2, '0')} min` : `${s} s`; };

function diffText(v, cur) {
  const parts = [];
  const dc = v.clips - cur.clips;
  if (dc) parts.push(`${Math.abs(dc)} klip(ów) ${dc > 0 ? 'więcej' : 'mniej'}`);
  const dd = Math.round(v.duration - cur.duration);
  if (dd) parts.push(`${dd > 0 ? 'dłuższa' : 'krótsza'} o ${fmtDur(Math.abs(dd))}`);
  return parts.length ? 'Względem obecnego stanu: ' + parts.join(', ') : 'Tyle samo klipów i ta sama długość co obecnie';
}

export async function openHistoryDialog() {
  const body = h('div.hv');
  const labelIn = h('input.k-input', { type: 'text', placeholder: 'Nazwa wersji, np. „Przed zmianą intro”', maxlength: 80 });
  labelIn.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') saveNamed(); });
  const list = h('div.hv-list', { role: 'list' });
  body.append(
    h('div.hv-save', icon('save', 16), labelIn, button('Zapisz wersję', () => saveNamed(), { variant: 'primary', icon: 'plus', small: true })),
    h('p.hv-help', 'Kadr zapisuje projekt na bieżąco, a co kilka minut pracy odkłada migawkę. Przywrócenie wersji możesz cofnąć (Ctrl+Z).'),
    list);
  const dlg = modal({ title: `Historia wersji – ${store.project.name}`, body, width: 640, actions: [{ label: 'Zamknij', variant: 'ghost' }] });
  dlg.el.classList.add('hv-modal');
  const off = bus.on('history:changed', () => render());
  const obs = new MutationObserver(() => { if (!dlg.el.isConnected) { obs.disconnect(); off(); } });
  obs.observe(document.getElementById('modal-root') || document.body, { childList: true });

  async function saveNamed() {
    const v = await saveVersion({ label: labelIn.value.trim() || 'Wersja ręczna', auto: false, force: true });
    if (v) { labelIn.value = ''; toast(`Zapisano wersję „${v.label}”`, { kind: 'ok' }); }
    else toast('Pusty projekt – nie ma czego zapisać', { kind: 'warn' });
  }

  async function render() {
    const versions = await listVersions();
    const p = store.project;
    const cur = { clips: clipCount(p), duration: projectDuration(p) };
    if (!versions.length) { list.replaceChildren(h('div.hv-empty', icon('clock', 28), h('strong', 'Brak zapisanych wersji'), h('span', 'Pierwsza migawka powstanie po kilku minutach pracy – albo zapisz wersję ręcznie.'))); return; }
    const out = []; let day = null;
    for (const v of versions) {
      const d = fmtDay(v.at);
      if (d !== day) { out.push(h('div.hv-day', d)); day = d; }
      const thumb = v.thumb ? h('img', { src: v.thumb, alt: '' }) : h('span.hv-noimg', icon('film', 18));
      const title = v.label || (v.auto ? 'Autozapis' : 'Wersja');
      const item = h('div.hv-item', { role: 'listitem', class: v.auto ? 'auto' : 'named' },
        h('div.hv-thumb', thumb),
        h('div.hv-meta',
          h('div.hv-title', !v.auto ? icon('marker', 12) : null, h('span', title)),
          h('div.hv-sub', h('b', fmtTime(v.at)), h('span', fmtAgo(v.at)), h('span.dot'), h('span', `${v.clips} klip(ów) · ${fmtDur(v.duration)}`)),
          h('div.hv-diff', diffText(v, cur))),
        h('div.hv-actions',
          button('Przywróć', async () => {
            const ok = await confirmDialog('Przywrócić tę wersję?', `Projekt wróci do stanu z ${fmtWhen(v.at)}. Obecny stan zostanie zapisany w historii jako „Przed przywróceniem”, a zmianę cofniesz też przez Ctrl+Z.`, 'Przywróć');
            if (!ok) return;
            const { missing } = await restoreVersion(v);
            toast(missing ? `Przywrócono wersję z ${fmtTime(v.at)}. Brakuje ${missing} plik(ów) – wskaż je w bibliotece.` : `Przywrócono wersję z ${fmtTime(v.at)}`, { kind: missing ? 'warn' : 'ok', ms: 3200 });
            dlg.close();
          }, { variant: 'default', icon: 'undo', small: true }),
          iconButton('newDoc', async () => { dlg.close(); await openVersionAsCopy(v); }, { title: 'Otwórz jako nowy projekt (kopia)', size: 15 }),
          iconButton('edit', async () => {
            const name = await promptDialog('Nazwa wersji', 'Nazwa', v.label || '');
            if (name == null) return;
            v.label = name.trim(); v.auto = !v.label ? v.auto : false;
            await idb('versions', 'readwrite', s => s.put(v, keyFor(v.projectId, v.at)));
            render();
          }, { title: 'Zmień nazwę (wersje z nazwą nie są nigdy usuwane automatycznie)', size: 15 }),
          iconButton('trash', async () => { await deleteVersion(v.projectId, v.at); }, { title: 'Usuń wersję', size: 15 })));
      out.push(item);
    }
    list.replaceChildren(...out);
  }
  render();
  requestAnimationFrame(() => labelIn.focus());
  return dlg;
}
