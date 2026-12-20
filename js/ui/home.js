// Ekran startowy „Projekty”: duże karty ostatnich projektów z miniaturą klatki + formularz nowego projektu.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { h, timecode, debounce } from './util.js';
import { icon } from './icons.js';
import { button, iconButton, toast, contextMenu, confirmDialog, promptDialog } from './widgets.js';
import {
  buildNewProjectForm, listProjects, openProjectById, deleteProjectById, duplicateProjectById, renameProjectById,
  openProject, autosaveNow, isCurrentPersisted,
} from './project.js';

let root = null, gridEl, countEl, searchIn, sortSel, formSlot, closeB;
let query = '', sort = localStorage.getItem('kadr.home.sort') || 'recent';

export const isHomeOpen = () => !!root && !root.hidden;

export function initHome() {
  bus.on('ui:home', ({ open }) => open ? openHome() : closeHome());
  bus.on('projects:changed', debounce(() => { if (isHomeOpen()) fill(); }, 120));
}

export async function openHome() {
  if (!root) build();
  await autosaveNow(); // świeża miniatura i stan bieżącego projektu
  root.hidden = false;
  document.body.classList.add('home-open');
  closeB.hidden = !isCurrentPersisted();
  await Promise.all([fill(), resetForm()]);
  requestAnimationFrame(() => root.querySelector('.home-card-open, .np input')?.focus());
}
export function closeHome() {
  if (!root || root.hidden) return;
  root.classList.add('closing');
  setTimeout(() => { root.hidden = true; root.classList.remove('closing'); }, 160);
  document.body.classList.remove('home-open');
}

function build() {
  closeB = button('Wróć do montażu', closeHome, { variant: 'ghost', icon: 'chevL', title: 'Wróć do otwartego projektu (Esc)' });
  searchIn = h('input.home-search-in', { type: 'search', placeholder: 'Szukaj projektu…', spellcheck: false });
  searchIn.addEventListener('input', () => { query = searchIn.value.trim().toLowerCase(); fill(); });
  searchIn.addEventListener('keydown', e => e.stopPropagation());
  sortSel = h('select.k-select.home-sort', { title: 'Sortowanie' },
    h('option', { value: 'recent' }, 'Ostatnio edytowane'), h('option', { value: 'name' }, 'Nazwa A–Z'), h('option', { value: 'created' }, 'Data utworzenia'));
  sortSel.value = sort;
  sortSel.addEventListener('change', () => { sort = sortSel.value; localStorage.setItem('kadr.home.sort', sort); fill(); });
  countEl = h('span.home-count');
  gridEl = h('div.home-grid');
  formSlot = h('div.home-form-slot');
  const createB = button('Utwórz projekt', async () => { const p = await currentForm?.create(); if (p) closeHome(); }, { variant: 'primary', icon: 'plus' });
  root = h('div.home#home', { role: 'dialog', 'aria-label': 'Projekty', hidden: true },
    h('header.home-top',
      h('div.home-brand', h('span.tb-logo', icon('logo', 22)), h('div', h('strong', 'Kadr'), h('span', 'Projekty'))),
      h('div.tb-spacer'),
      button('Otwórz plik projektu…', () => openProject(), { variant: 'ghost', icon: 'open', title: 'Otwórz plik .kadr.json z dysku' }),
      button('Ustawienia', () => bus.emit('ui:app-settings', {}), { variant: 'ghost', icon: 'sliders', title: 'Ustawienia aplikacji: język, motyw, renderowanie, aktualizacje (Ctrl+,)' }),
      closeB),
    h('div.home-body',
      h('aside.home-new',
        h('div.home-new-head', h('span.home-new-ic', icon('plus', 18)), h('div', h('h2', 'Nowy projekt'), h('p', 'Ustaw kadr, klatkaż i preset – zmienisz je później w ustawieniach.'))),
        formSlot,
        h('div.home-new-foot', createB)),
      h('main.home-main',
        h('div.home-toolbar',
          h('h2', 'Ostatnie projekty'), countEl, h('div.tb-spacer'),
          h('label.home-search', icon('search', 14), searchIn),
          h('div.k-select-wrap', sortSel, icon('chevD', 14))),
        gridEl)));
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('#modal-root .k-backdrop') && isCurrentPersisted()) { e.stopPropagation(); closeHome(); }
  });
  document.body.append(root);
}

let currentForm = null;
async function resetForm() {
  currentForm = await buildNewProjectForm({ compact: true });
  formSlot.replaceChildren(currentForm.el);
  currentForm.el.addEventListener('keydown', async e => {
    if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); const p = await currentForm.create(); if (p) closeHome(); }
  });
}

// ---------------- karty ----------------
async function fill() {
  let list = await listProjects();
  const total = list.length;
  if (query) list = list.filter(r => (r.name || '').toLowerCase().includes(query) || (r.category || '').toLowerCase().includes(query));
  if (sort === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pl'));
  else if (sort === 'created') list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  countEl.textContent = total ? String(total) : '';
  if (!total) {
    gridEl.replaceChildren(h('div.home-empty',
      h('div.home-empty-ic', icon('film', 34)),
      h('strong', 'Nie masz jeszcze żadnych projektów'),
      h('span', 'Utwórz pierwszy projekt po lewej. Każdy projekt zapisuje się automatycznie i pojawi się tutaj z podglądem kadru.')));
    return;
  }
  if (!list.length) { gridEl.replaceChildren(h('div.home-empty.small', h('span', `Brak projektów pasujących do „${searchIn.value}”.`))); return; }
  gridEl.replaceChildren(...list.map(card));
}

function card(r) {
  const current = r.id === store.project.id && isCurrentPersisted();
  const vertical = r.height > r.width;
  const thumb = h('div.home-thumb', { class: vertical ? 'vertical' : null },
    r.thumb ? h('img', { src: r.thumb, alt: '', draggable: false, loading: 'lazy' })
      : h('div.home-thumb-ph', { style: `--hue:${hue(r.id)}` }, h('span', initials(r.name)), icon('film', 18)),
    h('span.home-badge.tl', `${r.width}×${r.height}`),
    h('span.home-badge.br', icon('clock', 11), timecode(r.duration || 0, r.fps).replace(/^00:/, '')),
    current && h('span.home-badge.cur', 'Otwarty'),
    h('span.home-play', icon('play', 26)));
  const more = iconButton('more', e => {
    e.stopPropagation();
    const b = more.getBoundingClientRect();
    contextMenu(b.left, b.bottom + 4, [
      { label: 'Otwórz', icon: 'open', onClick: () => open(r) },
      { label: 'Zmień nazwę', icon: 'edit', onClick: async () => { const v = await promptDialog('Zmień nazwę projektu', 'Nazwa', r.name); if (v?.trim()) renameProjectById(r.id, v.trim()); } },
      { label: 'Duplikuj', icon: 'duplicate', onClick: async () => { const c = await duplicateProjectById(r.id); if (c) toast(`Utworzono kopię „${c.name}”`, { kind: 'ok' }); } },
      { label: 'Historia wersji…', icon: 'clock', onClick: async () => { await open(r); (await import('./history.js')).openHistoryDialog(); } },
      '-',
      { label: 'Usuń projekt', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog('Usunąć projekt?', `Projekt „${r.name}” zniknie z listy razem z kopiami plików zapisanymi w aplikacji. Twoje oryginalne pliki wideo na dysku zostaną nietknięte.`, 'Usuń', { danger: true }))) return;
        await deleteProjectById(r.id); toast('Usunięto projekt');
      } },
    ]);
  }, { title: 'Więcej', size: 16, cls: 'home-more' });
  const el = h('article.home-card', { class: current ? 'current' : null },
    h('button.home-card-open', { type: 'button', title: `Otwórz „${r.name}”`, 'aria-label': `Otwórz projekt ${r.name}` }, thumb),
    h('div.home-card-info',
      h('div.home-card-row', h('strong.home-card-name', { title: r.name }, r.name), more),
      h('div.home-card-meta', h('span.home-cat', r.category || 'Inne'), `${fmtFps(r.fps)} kl/s · ${r.clips} klip(ów) · ${r.mediaCount} plik(ów)`),
      h('div.home-card-time', icon('clock', 12), 'Edytowano ' + ago(r.savedAt))));
  el.querySelector('.home-card-open').addEventListener('click', () => open(r));
  el.addEventListener('contextmenu', e => { e.preventDefault(); more.click(); });
  return el;
}

async function open(r) {
  const ok = await openProjectById(r.id);
  if (ok) closeHome();
}

const fmtFps = f => String(f).replace('.', ',');
const initials = n => (n || '?').split(/\s+/).filter(w => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const hue = id => { let x = 0; for (const c of String(id)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'przed chwilą';
  if (s < 3600) return `${Math.floor(s / 60)} min temu`;
  if (s < 86400) return `${Math.floor(s / 3600)} godz. temu`;
  if (s < 172800) return 'wczoraj';
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} dni temu`;
  return new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' });
}
