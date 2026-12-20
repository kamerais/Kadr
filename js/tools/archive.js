// Archiwum projektu: zebranie wszystkich plików mediów projektu do jednego folderu (obok pliku projektu)
// oraz ponowne łączenie przeniesionych/brakujących plików przez wskazanie folderu (przeszukiwanie podfolderów).
// Struktura archiwum:  <Nazwa> (archiwum)/<Nazwa>.kadr.json  +  media/<pliki>
// W pliku projektu media mają pole `archivePath` ('media/plik.mp4') – po otwarciu archiwum pliki podpinają się same.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { mediaRegistry } from '../core/media.js';
import { idb } from '../core/db.js';
import { h, tryImport } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { modal, toggle, toast } from '../ui/widgets.js';
import { forgetThumbs } from '../ui/thumbs.js';
import { ensureToolsCss } from './css.js';

const safeName = s => (s || 'projekt').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+$/, '').slice(0, 120) || 'projekt';
const fmtSize = b => b >= 2 ** 30 ? (b / 2 ** 30).toFixed(2) + ' GB' : b >= 2 ** 20 ? (b / 2 ** 20).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' kB';
const usedIds = p => new Set(p.tracks.flatMap(t => t.clips.map(c => c.mediaId)).filter(Boolean));
export const missingMedia = (p = store.project) => p.media.filter(m => !mediaRegistry.get(m.id));
const fsSupported = () => typeof window.showDirectoryPicker === 'function';

async function pickDir(mode) {
  try { return await window.showDirectoryPicker({ id: 'kadr-archive', mode }); }
  catch (e) { if (e.name === 'AbortError') return null; throw e; }
}

/** Unikalne nazwy plików w folderze media/ (ten sam plik użyty dwa razy – jedna kopia). */
function planNames(list) {
  const taken = new Map(), out = new Map();
  for (const m of list) {
    const f = mediaRegistry.file(m.id);
    const base = safeName(f?.name || m.name);
    const key = base.toLowerCase();
    const dup = [...out.values()].find(x => x.file && f && x.file === f);
    if (dup) { out.set(m.id, { name: dup.name, file: f, dupOf: true }); continue; }
    let name = base, n = taken.get(key) || 0;
    if (n) { const dot = base.lastIndexOf('.'); name = dot > 0 ? `${base.slice(0, dot)} (${n + 1})${base.slice(dot)}` : `${base} (${n + 1})`; }
    taken.set(key, n + 1);
    out.set(m.id, { name, file: f });
  }
  return out;
}

// ───────────────────────────── archiwizacja ─────────────────────────────
export async function openArchiveDialog() {
  ensureToolsCss();
  if (!fsSupported()) { toast('Ta przeglądarka nie pozwala zapisywać folderów – użyj aplikacji Kadr albo Chrome/Edge.', { kind: 'warn', ms: 4200 }); return; }
  const p = store.project;
  const st = { usedOnly: localStorage.getItem('kadr.archive.usedOnly') !== '0' };
  const sum = h('div.ka-sum'), list = h('div.ka-list');
  const refresh = () => {
    const used = usedIds(p);
    const media = p.media.filter(m => !st.usedOnly || used.has(m.id));
    const have = media.filter(m => mediaRegistry.file(m.id));
    const size = have.reduce((s, m) => s + (mediaRegistry.file(m.id)?.size || 0), 0);
    sum.replaceChildren(
      h('div', h('b', String(have.length)), h('span', 'plików do skopiowania')),
      h('div', h('b', fmtSize(size)), h('span', 'łączny rozmiar')),
      h('div', h('b', String(media.length - have.length)), h('span', 'brakujących (pominięte)')));
    list.replaceChildren(...media.map(m => {
      const f = mediaRegistry.file(m.id);
      return h('div.ka-row', { class: f ? null : 'miss' }, icon(m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'image' : 'film', 13), h('span', m.name), h('small', f ? fmtSize(f.size) : 'brak pliku'));
    }));
  };
  refresh();
  const body = h('div.ka-dlg',
    h('p', 'Kopiuje wszystkie pliki projektu do jednego folderu razem z plikiem projektu. Taki folder możesz przenieść na inny dysk lub komputer i otworzyć przyciskiem „Otwórz archiwum” – pliki podepną się same.'),
    sum,
    toggle({ label: 'Tylko pliki użyte na osi czasu', value: st.usedOnly, onChange: v => { st.usedOnly = v; localStorage.setItem('kadr.archive.usedOnly', v ? '1' : '0'); refresh(); } }),
    list);
  modal({ title: 'Archiwizuj projekt', body, width: 560, actions: [
    { label: 'Anuluj', variant: 'ghost' },
    { label: 'Wybierz folder i zapisz', variant: 'primary', icon: 'folder', onClick: () => { archiveProject({ usedOnly: st.usedOnly }); } },
  ] });
}

/** Zapisuje archiwum do folderu wskazanego przez użytkownika. */
export async function archiveProject({ usedOnly = true, dir = null } = {}) {
  ensureToolsCss();
  dir ||= await pickDir('readwrite');
  if (!dir) return null;
  const p = store.project;
  const used = usedIds(p);
  const media = p.media.filter(m => !usedOnly || used.has(m.id));
  const names = planNames(media.filter(m => mediaRegistry.file(m.id)));
  const total = [...names.values()].filter(x => !x.dupOf).reduce((s, x) => s + x.file.size, 0);

  const bar = h('div.kt-bar'), pct = h('span.kt-pct', '0%'), status = h('p.kt-status', 'Przygotowuję folder…');
  const ac = new AbortController();
  const dlg = modal({ title: 'Archiwizacja projektu', body: h('div.ka-dlg', status, h('div.kt-progress', bar, pct)), width: 480, dismissable: false,
    actions: [{ label: 'Przerwij', variant: 'ghost', onClick: () => { ac.abort(); } }] });
  try {
    const root = await dir.getDirectoryHandle(safeName(`${p.name} (archiwum)`), { create: true });
    const mdir = await root.getDirectoryHandle('media', { create: true });
    let done = 0, k = 0;
    const copies = [...names.entries()].filter(([, x]) => !x.dupOf);
    for (const [, x] of copies) {
      if (ac.signal.aborted) throw Object.assign(new Error('Przerwano'), { name: 'AbortError' });
      k++;
      status.textContent = `Kopiuję ${k}/${copies.length}: ${x.name}`;
      // ten sam plik już jest (np. ponowna archiwizacja) – pomiń
      try { const ex = await (await mdir.getFileHandle(x.name)).getFile(); if (ex.size === x.file.size) { done += x.file.size; continue; } } catch { /* brak – kopiujemy */ }
      const fh = await mdir.getFileHandle(x.name, { create: true });
      const w = await fh.createWritable();
      const base = done;
      const counter = new TransformStream({ transform(chunk, ctl) {
        done += chunk.byteLength; const f = total ? done / total : 1;
        bar.style.width = (f * 100).toFixed(1) + '%'; pct.textContent = Math.round(f * 100) + '%';
        ctl.enqueue(chunk);
      } });
      try { await x.file.stream().pipeThrough(counter).pipeTo(w, { signal: ac.signal }); }
      catch (e) { done = base; try { await w.abort(); } catch { /* ignore */ } try { await mdir.removeEntry(x.name); } catch { /* ignore */ } throw e; }
    }
    // plik projektu z adresami w archiwum
    const proj = JSON.parse(JSON.stringify(p));
    for (const m of proj.media) { const x = names.get(m.id); if (x) m.archivePath = 'media/' + x.name; }
    proj.archivedAt = Date.now();
    const jf = await root.getFileHandle(safeName(p.name) + '.kadr.json', { create: true });
    const jw = await jf.createWritable(); await jw.write(JSON.stringify(proj, null, 1)); await jw.close();
    // zapamiętaj ścieżki także w bieżącym projekcie (bez wpisu w historii cofania)
    for (const m of p.media) { const x = names.get(m.id); if (x) m.archivePath = 'media/' + x.name; }
    dlg.close();
    const skipped = media.length - names.size;
    toast(`Zarchiwizowano ${copies.length} plik(ów) (${fmtSize(total)}) do „${root.name}”${skipped ? ` · pominięto ${skipped} brakujących` : ''}`, { kind: skipped ? 'warn' : 'ok', ms: 5200 });
    return { folder: root.name, files: copies.length, bytes: total, skipped };
  } catch (e) {
    dlg.close();
    if (e.name === 'AbortError') { toast('Archiwizację przerwano.', { kind: 'warn' }); return null; }
    console.warn('[archiwum]', e);
    toast('Nie udało się zarchiwizować: ' + (e.message || e), { kind: 'error', ms: 5000 });
    return null;
  }
}

// ───────────────────────────── ponowne łączenie ─────────────────────────────
/** Zbiera pliki z folderu (rekurencyjnie): [{name, path, getFile}] */
async function scanDir(dir, { maxDepth = 8, maxFiles = 50000 } = {}) {
  const out = [];
  const walk = async (d, path, depth) => {
    for await (const [name, hd] of d.entries()) {
      if (out.length >= maxFiles) return;
      if (hd.kind === 'file') out.push({ name, path: path + name, getFile: () => hd.getFile() });
      else if (depth < maxDepth && !name.startsWith('.') && name !== 'node_modules') await walk(hd, path + name + '/', depth + 1);
    }
  };
  await walk(dir, '', 0);
  return out;
}
function scanInputFiles(files) {
  return [...files].map(f => ({ name: f.name, path: f.webkitRelativePath?.split('/').slice(1).join('/') || f.name, getFile: async () => f }));
}
function pickFolderFallback() {
  return new Promise(res => {
    const inp = h('input', { type: 'file', webkitdirectory: true, multiple: true });
    inp.onchange = () => res(scanInputFiles(inp.files));
    inp.addEventListener('cancel', () => res(null));
    inp.click();
  });
}

/**
 * Podpina pliki z folderu do mediów projektu. Dopasowanie: ścieżka w archiwum → nazwa + rozmiar → sama nazwa.
 * @param {{onlyMissing?:boolean, entries?:Array, project?:object, quiet?:boolean}} opts
 * @returns {Promise<{linked:number, missing:number}>}
 */
export async function relinkFromFolder({ onlyMissing = true, entries = null, project = store.project, quiet = false } = {}) {
  if (!entries) {
    if (fsSupported()) { const dir = await pickDir('read'); if (!dir) return null; toast('Przeszukuję folder…'); entries = await scanDir(dir); }
    else { entries = await pickFolderFallback(); if (!entries) return null; }
  }
  const byName = new Map(), byPath = new Map();
  for (const e of entries) {
    const k = e.name.toLowerCase();
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(e);
    byPath.set(e.path.toLowerCase(), e);
  }
  const targets = project.media.filter(m => !onlyMissing || !mediaRegistry.get(m.id));
  let linked = 0;
  const [fs, mx, wf] = await Promise.all([tryImport('../engine/frameSource.js'), tryImport('../audio/mixer.js'), tryImport('../audio/waveform.js')]);
  for (const m of targets) {
    let hit = m.archivePath && (byPath.get(m.archivePath.toLowerCase()) || byPath.get(m.archivePath.toLowerCase().replace(/^media\//, '')));
    const cands = byName.get((m.archivePath?.split('/').pop() || m.name).toLowerCase()) || byName.get((m.name || '').toLowerCase()) || [];
    let file = hit ? await hit.getFile() : null;
    if (!file && cands.length) {
      const files = await Promise.all(cands.slice(0, 8).map(c => c.getFile()));
      file = files.find(f => m.size && f.size === m.size) || (m.size ? null : files[0]) || (files.length === 1 ? files[0] : null);
    }
    if (!file) continue;
    fs?.forgetMedia?.(m.id); mx?.forgetMedia?.(m.id); wf?.forgetPeaks?.(m.id); forgetThumbs(m.id);
    mediaRegistry.relink(m.id, file);
    if (file.size < 1.5 * 1024 ** 3) idb('files', 'readwrite', s => s.put({ file, name: file.name, size: file.size }, m.id)).catch(() => {});
    linked++;
  }
  const missing = missingMedia(project).length;
  if (linked) { bus.emit('project:changed', { reason: 'relink' }); bus.emit('render:request'); for (const m of project.media) if (mediaRegistry.get(m.id)) mx?.decodeMedia?.(m.id); }
  if (!quiet) {
    if (!linked) toast(missing ? 'W tym folderze nie znalazłem brakujących plików.' : 'Wszystkie pliki są już podpięte.', { kind: 'warn', ms: 3800 });
    else toast(`Podpięto ${linked} plik(ów)${missing ? ` · nadal brakuje ${missing}` : ' – wszystko na miejscu'}`, { kind: missing ? 'warn' : 'ok', ms: 4200 });
  }
  return { linked, missing };
}

/** Otwiera archiwum: wskazany folder z plikiem *.kadr.json – wczytuje projekt i podpina pliki z folderu. */
export async function openArchive() {
  let entries;
  if (fsSupported()) { const dir = await pickDir('read'); if (!dir) return; entries = await scanDir(dir, { maxDepth: 3 }); }
  else { entries = await pickFolderFallback(); if (!entries) return; }
  const projs = entries.filter(e => /\.kadr\.json$/i.test(e.name)).sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  if (!projs.length) { toast('W tym folderze nie ma pliku projektu (*.kadr.json).', { kind: 'warn', ms: 4000 }); return; }
  const pj = projs[0];
  const prefix = pj.path.slice(0, pj.path.length - pj.name.length);
  // ścieżki względem folderu z projektem
  const rel = entries.filter(e => e.path.startsWith(prefix)).map(e => ({ ...e, path: e.path.slice(prefix.length) }));
  const { loadProjectFile } = await import('../ui/project.js');
  await loadProjectFile(await pj.getFile());
  if (missingMedia().length) await relinkFromFolder({ entries: rel });
}

/** Menu archiwum (pasek górny). */
export function archiveMenuItems() {
  const miss = missingMedia().length;
  return [
    { label: 'Archiwizuj projekt (zbierz pliki)…', icon: 'folder', onClick: () => openArchiveDialog() },
    { label: 'Otwórz archiwum…', icon: 'open', onClick: () => openArchive() },
    '-',
    { label: miss ? `Znajdź brakujące pliki (${miss}) w folderze…` : 'Połącz pliki z folderu…', icon: 'link', onClick: () => relinkFromFolder({ onlyMissing: miss > 0 }) },
  ];
}
