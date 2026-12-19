// Biblioteka mediów (zakładka "Media" lewego panelu).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { importFiles, mediaRegistry } from '../core/media.js';
import { h, shortDur } from './util.js';
import { icon } from './icons.js';
import { button, segmented, contextMenu, confirmDialog, toast } from './widgets.js';
import { getPoster, forgetThumbs } from './thumbs.js';
import { dragState } from './timeline.js';
import * as E from './edit.js';
import { usesMedia } from '../core/compound.js';
import { ensureToolsCss } from '../tools/css.js';
import { decorateMediaThumb, proxyMenuItems, proxyToolbarButton } from '../proxy/ui.js';
import { binBar, searchRow, filterMedia, orgSignature, mediaOrgSignature, ratingStars, tagChips, orgMenuItems, setRating, selectedOr, picked } from './mediaorg.js';

let root, grid, relinkBar, orgBox, filter = 'all', sig = '';
const fileInput = h('input', { type: 'file', multiple: true, accept: 'video/*,audio/*,image/*', style: { display: 'none' } });

export function openImport() { fileInput.click(); }
export async function importAndReport(files) {
  const list = [...files].filter(f => /^(video|audio|image)\//.test(f.type));
  if (!list.length) { toast('Nieobsługiwany typ pliku', { kind: 'warn' }); return []; }
  toast(`Importowanie: ${list.length}…`);
  const added = await importFiles(list);
  if (added.length) toast(`Dodano do biblioteki: ${added.length}`, { kind: 'ok' });
  return added;
}

export function renderMediaPanel(el) {
  root = el;
  fileInput.onchange = async () => { await importAndReport(fileInput.files); fileInput.value = ''; };
  grid = h('div.media-grid');
  const head = h('div.panel-toolbar',
    button('Importuj', openImport, { variant: 'primary', icon: 'import', small: true }),
    proxyToolbarButton(),
    h('div.flex1'),
    segmented({ value: filter, onChange: v => { filter = v; sig = ''; refresh(); }, options: [
      { value: 'all', label: 'Wszystko' }, { value: 'video', icon: 'film', title: 'Wideo' },
      { value: 'audio', icon: 'music', title: 'Audio' }, { value: 'image', icon: 'image', title: 'Obrazy' }] }));
  ensureToolsCss();
  relinkBar = h('div.media-relink-bar', { hidden: true });
  orgBox = h('div.mo-box');
  el.replaceChildren(head, relinkBar, orgBox, h('div.panel-scroll', grid), fileInput);
  sig = ''; refresh();
}
const orgChanged = (full = true) => { if (full) sig = ''; refresh(); };
document.addEventListener('kadr:media-org', () => root?.isConnected && (sig = '', refresh()));
function renderOrg() {
  const focused = orgBox.contains(document.activeElement) && document.activeElement.classList.contains('mo-search');
  if (focused) { orgBox.firstChild?.replaceWith(binBar(orgChanged)); return; }
  orgBox.replaceChildren(binBar(orgChanged), searchRow(orgChanged));
}
bus.on('project:changed', () => root?.isConnected && refresh());
bus.on('media:added', () => root?.isConnected && refresh());

function used(mediaId) { return usesMedia(store.project, mediaId); }

function refresh() {
  for (const id of [...picked]) if (!store.project.media.some(m => m.id === id)) picked.delete(id);
  const media = filterMedia(store.project.media.filter(m => filter === 'all' || m.kind === filter));
  const s = filter + '|' + orgSignature() + '|' + store.project.media.map(m => m.id + mediaOrgSignature(m)).join(',') + '|' + media.map(m => m.id + (mediaRegistry.get(m.id) ? '' : '!') + (used(m.id) ? 'u' : '') + (picked.has(m.id) ? 'p' : '')).join(',');
  if (s === sig) return; sig = s;
  updateRelinkBar();
  renderOrg();
  if (!store.project.media.length) {
    grid.replaceChildren(h('div.media-empty', { on: { click: openImport } },
      h('div.media-empty-ic', icon('import', 26)),
      h('strong', 'Upuść tutaj pliki'), h('span', 'wideo, audio lub obrazy – albo kliknij, aby wybrać')));
    return;
  }
  if (!media.length) { grid.replaceChildren(h('div.muted.pad', 'Brak plików spełniających filtr.')); return; }
  grid.replaceChildren(...media.map(card));
}

function card(m) {
  const missing = !mediaRegistry.get(m.id);
  const thumb = h('div.media-thumb', h('div.media-thumb-ph', icon(m.kind === 'video' ? 'film' : m.kind === 'audio' ? 'music' : 'image', 24)));
  if (m.kind === 'audio') thumb.classList.add('audio'), thumb.append(fakeWave(m.id));
  else if (!missing) getPoster(m).then(c => { if (c) { c.className = 'media-poster'; thumb.prepend(c); thumb.classList.add('loaded'); } });
  const kindIc = h('span.media-kind', icon(m.kind === 'video' ? 'film' : m.kind === 'audio' ? 'music' : 'image', 12));
  const meta = [m.kind === 'image' ? 'Obraz' : shortDur(m.duration), m.width ? `${m.width}×${m.height}` : null].filter(Boolean).join(' · ');
  thumb.append(...[kindIc, m.kind !== 'image' && h('span.media-dur', shortDur(m.duration)),
    used(m.id) && h('span.media-used', { title: 'Używany na osi czasu' }),
    missing && h('span.media-missing', 'Brak pliku')].filter(Boolean));
  decorateMediaThumb(m, thumb);
  const el = h('div.media-card', { draggable: !missing, tabindex: 0, title: m.name + (missing ? ' (brak pliku – kliknij, aby wskazać)' : '\nPrzeciągnij na oś czasu lub kliknij dwukrotnie') },
    thumb,
    h('div.media-name', m.name), h('div.media-meta', meta), h('div.mo-card-foot', ratingStars(m), tagChips(m)));
  if (picked.has(m.id)) el.classList.add('picked');
  el.addEventListener('dragstart', e => {
    e.dataTransfer.setData('application/x-kadr-media', m.id);
    e.dataTransfer.setData('text/plain', m.name);
    e.dataTransfer.effectAllowed = 'copy';
    dragState.payload = { kind: 'media', mediaId: m.id };
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => { dragState.payload = null; el.classList.remove('dragging'); });
  el.addEventListener('dblclick', () => { if (!missing) E.addMediaClip(m.id, store.playhead); });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !missing) E.addMediaClip(m.id, store.playhead);
    if (/^[0-5]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); setRating(selectedOr(m.id), +e.key); }
  });
  el.addEventListener('click', e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) { picked.has(m.id) ? picked.delete(m.id) : picked.add(m.id); sig = ''; refresh(); return; }
    if (picked.size) { picked.clear(); sig = ''; refresh(); }
    if (missing) relink(m);
  });
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      { label: 'Wstaw w głowicy', icon: 'plus', disabled: missing, onClick: () => E.addMediaClip(m.id, store.playhead) },
      { label: 'Wskaż plik ponownie…', icon: 'link', onClick: () => relink(m) },
      '-', ...orgMenuItems(m),
      ...(m.kind === 'video' ? ['-', ...proxyMenuItems(m, missing)] : []),
      '-',
      { label: 'Usuń z biblioteki', icon: 'trash', danger: true, onClick: () => removeMedia(m) },
    ]);
  });
  return el;
}

// pasek „brakuje plików” – wskazanie folderu podpina wszystkie naraz (js/tools/archive.js)
function updateRelinkBar() {
  if (!relinkBar) return;
  const miss = store.project.media.filter(m => !mediaRegistry.get(m.id)).length;
  relinkBar.hidden = !miss;
  if (!miss) return;
  relinkBar.replaceChildren(icon('info', 14), h('span', `Brakuje ${miss} plik(ów)`),
    button('Znajdź w folderze…', () => import('../tools/archive.js').then(m => m.relinkFromFolder()), { small: true, icon: 'folder' }));
}

function fakeWave(seed) {
  const c = h('canvas.media-wave', { width: 160, height: 90 });
  const g = c.getContext('2d');
  let s = [...seed].reduce((a, ch) => a * 31 + ch.charCodeAt(0) >>> 0, 7);
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = 'rgba(62,199,184,.75)';
  for (let x = 8; x < 152; x += 4) { const a = (0.25 + 0.75 * rnd()) * (0.5 + 0.5 * Math.sin(x / 13)) * 30 + 3; g.fillRect(x, 45 - a, 2, a * 2); }
  return c;
}

function relink(m) {
  const inp = h('input', { type: 'file', accept: m.kind + '/*' });
  inp.onchange = () => {
    const f = inp.files[0]; if (!f) return;
    mediaRegistry.relink(m.id, f); forgetThumbs(m.id);
    sig = ''; refresh(); bus.emit('render:request'); bus.emit('project:changed', { reason: 'relink' });
    toast(`Podpięto: ${f.name}`, { kind: 'ok' });
  };
  inp.click();
}

async function removeMedia(m) {
  const n = store.project.tracks.reduce((s, t) => s + t.clips.filter(c => c.mediaId === m.id).length, 0);
  if (n && !(await confirmDialog('Usunąć plik z biblioteki?', `„${m.name}” jest użyty w ${n} klip(ach) – zostaną usunięte z osi czasu. Można cofnąć (Ctrl+Z).`, 'Usuń', { danger: true }))) return;
  store.update(p => {
    p.media = p.media.filter(x => x.id !== m.id);
    for (const t of p.tracks) t.clips = t.clips.filter(c => c.mediaId !== m.id);
    for (const k of Object.values(p.compounds || {})) for (const t of k.tracks) t.clips = t.clips.filter(c => c.mediaId !== m.id);
  }, 'media-remove');
  E.pruneSelection();
}
