// Organizacja biblioteki mediów: kosze (foldery), tagi i ocena gwiazdkowa (0–5).
// Dane w modelu (zapis z projektem, cofalne): project.bins = [{id, name}], media.bin (id|null), media.tags = [str], media.rating (0–5).
import { store } from '../core/store.js';
import { uid } from '../core/ids.js';
import { h } from './util.js';
import { icon } from './icons.js';
import { contextMenu, promptDialog, confirmDialog, toast } from './widgets.js';

export const ensureBins = p => (p.bins ||= []);
export const ALL = '*', LOOSE = '-';

/** Stan filtra panelu (sesyjny, nie w projekcie). */
export const org = { bin: ALL, q: '', minRating: 0 };

const mediaById = (p, id) => p.media.find(m => m.id === id);
const norm = s => s.toLocaleLowerCase('pl').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const parseTags = s => [...new Set(String(s || '').split(/[,;#\n]+/).map(t => t.trim()).filter(Boolean))].slice(0, 20);

/** Filtruje media wg kosza, oceny i wyszukiwania (nazwa lub tag; „#tag” = tylko tagi). */
export function filterMedia(list) {
  const q = norm(org.q.trim());
  const tagOnly = q.startsWith('#'), qq = tagOnly ? q.slice(1) : q;
  return list.filter(m => {
    if (org.bin === LOOSE ? m.bin : org.bin !== ALL && m.bin !== org.bin) return false;
    if ((m.rating || 0) < org.minRating) return false;
    if (!qq) return true;
    const tags = (m.tags || []).map(norm);
    return tagOnly ? tags.some(t => t.includes(qq)) : norm(m.name).includes(qq) || tags.some(t => t.includes(qq));
  });
}
export const orgSignature = () => `${org.bin}|${org.q}|${org.minRating}|` + ensureBins(store.project).map(b => b.id + b.name).join(',');
export const mediaOrgSignature = m => `${m.bin || ''}${m.rating || 0}${(m.tags || []).join('#')}`;

// ───────── zmiany (store.update – cofalne Ctrl+Z) ─────────
export function setRating(ids, r) {
  store.update(p => { for (const id of ids) { const m = mediaById(p, id); if (m) m.rating = r; } }, 'media-rating');
}
export function moveToBin(ids, binId) {
  store.update(p => { for (const id of ids) { const m = mediaById(p, id); if (m) { if (binId) m.bin = binId; else delete m.bin; } } }, 'media-bin');
}
export async function editTags(m) {
  const v = await promptDialog('Tagi', 'Tagi oddzielone przecinkami (np. wywiad, plener, b-roll)', (m.tags || []).join(', '));
  if (v == null) return;
  store.update(p => { const x = mediaById(p, m.id); if (x) x.tags = parseTags(v); }, 'media-tags');
}
export async function createBin(withIds = []) {
  const name = (await promptDialog('Nowy kosz', 'Nazwa kosza (folderu)', 'Nowy kosz'))?.trim();
  if (!name) return null;
  const id = uid('bin');
  store.update(p => { ensureBins(p).push({ id, name }); for (const mid of withIds) { const m = mediaById(p, mid); if (m) m.bin = id; } }, 'bin-add');
  return id;
}
async function renameBin(b) {
  const name = (await promptDialog('Zmień nazwę kosza', 'Nazwa', b.name))?.trim();
  if (name) store.update(p => { const x = ensureBins(p).find(x => x.id === b.id); if (x) x.name = name; }, 'bin-rename');
}
async function removeBin(b) {
  const n = store.project.media.filter(m => m.bin === b.id).length;
  if (n && !(await confirmDialog('Usunąć kosz?', `Pliki z kosza „${b.name}” (${n}) zostaną w bibliotece, bez kosza. Można cofnąć (Ctrl+Z).`, 'Usuń kosz'))) return;
  store.update(p => { p.bins = ensureBins(p).filter(x => x.id !== b.id); for (const m of p.media) if (m.bin === b.id) delete m.bin; }, 'bin-remove');
  if (org.bin === b.id) org.bin = ALL;
}

// ───────── interfejs ─────────
/** Pasek koszy (chipy). Upuszczenie karty mediów na chip przenosi plik do kosza. */
export function binBar(onChange) {
  const p = store.project, bins = ensureBins(p);
  const count = id => id === ALL ? p.media.length : id === LOOSE ? p.media.filter(m => !m.bin).length : p.media.filter(m => m.bin === id).length;
  const chip = (id, label, b) => {
    const el = h('button.mo-bin', { type: 'button', class: org.bin === id ? 'on' : null, title: b ? 'Kliknij, aby pokazać · prawy klik: opcje · upuść tu plik, aby przenieść' : label },
      b && icon('bin', 13), h('span', label), h('em', count(id)));
    el.addEventListener('click', () => { org.bin = id; onChange(); });
    if (id !== ALL) {
      el.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('application/x-kadr-media')) { e.preventDefault(); el.classList.add('drop'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', e => {
        e.preventDefault(); e.stopPropagation(); el.classList.remove('drop');
        const mid = e.dataTransfer.getData('application/x-kadr-media'); if (!mid) return;
        moveToBin(selectedOr(mid), id === LOOSE ? null : id);
        toast(id === LOOSE ? 'Wyjęto z kosza' : `Przeniesiono do „${label}”`, { kind: 'ok' });
      });
    }
    if (b) el.addEventListener('contextmenu', e => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { label: 'Zmień nazwę…', icon: 'edit', onClick: () => renameBin(b) },
        { label: 'Usuń kosz', icon: 'trash', danger: true, onClick: () => removeBin(b) },
      ]);
    });
    return el;
  };
  const add = h('button.mo-bin.add', { type: 'button', title: 'Nowy kosz (folder) na pliki' }, icon('plus', 13), h('span', 'Kosz'));
  add.addEventListener('click', async () => { const id = await createBin(); if (id) { org.bin = id; onChange(); } });
  return h('div.mo-bins', chip(ALL, 'Wszystko'), bins.length ? chip(LOOSE, 'Bez kosza') : null, ...bins.map(b => chip(b.id, b.name, b)), add);
}

/** Wyszukiwarka + filtr minimalnej oceny. */
export function searchRow(onChange) {
  const inp = h('input.mo-search', { type: 'search', placeholder: 'Szukaj nazwy lub #tagu…', value: org.q, spellcheck: false });
  inp.addEventListener('input', () => { org.q = inp.value; onChange(false); });
  inp.addEventListener('keydown', e => e.stopPropagation());
  const stars = h('div.mo-minrate', { title: 'Pokaż tylko pliki z oceną co najmniej…' },
    ...[1, 2, 3, 4, 5].map(n => {
      const b = h('button', { type: 'button', class: n <= org.minRating ? 'on' : null, title: `Co najmniej ${n}★` }, icon(n <= org.minRating ? 'starFill' : 'star', 13));
      b.addEventListener('click', () => { org.minRating = org.minRating === n ? 0 : n; onChange(); });
      return b;
    }));
  return h('div.mo-search-row', h('span.mo-search-ic', icon('search', 13)), inp, stars);
}

/** Gwiazdki na karcie (klik = ocena, ponowny klik tej samej = zero). */
export function ratingStars(m) {
  const r = m.rating || 0;
  const el = h('div.mo-stars', { class: r ? 'rated' : null, title: 'Ocena (klawisze 0–5 na zaznaczonej karcie)' },
    ...[1, 2, 3, 4, 5].map(n => {
      const b = h('button', { type: 'button', class: n <= r ? 'on' : null, 'aria-label': `${n} gwiazdek` }, icon(n <= r ? 'starFill' : 'star', 11));
      b.addEventListener('click', e => { e.stopPropagation(); setRating([m.id], r === n ? 0 : n); });
      b.addEventListener('dblclick', e => e.stopPropagation());
      return b;
    }));
  return el;
}
export function tagChips(m) {
  if (!m.tags?.length) return null;
  return h('div.mo-tags', ...m.tags.slice(0, 3).map(t => {
    const c = h('span.mo-tag', { title: `Pokaż pliki z tagiem „${t}”` }, t);
    c.addEventListener('click', e => { e.stopPropagation(); org.q = '#' + t; document.dispatchEvent(new CustomEvent('kadr:media-org')); });
    return c;
  }), m.tags.length > 3 && h('span.mo-tag.more', '+' + (m.tags.length - 3)));
}

/** Pozycje menu kontekstowego karty. */
export function orgMenuItems(m) {
  const ids = selectedOr(m.id);
  const bins = ensureBins(store.project);
  return [
    { label: 'Tagi…', icon: 'tag', onClick: () => editTags(m) },
    { label: `Ocena: ${'★'.repeat(m.rating || 0) || 'brak'} (klawisze 0–5)`, icon: 'star', disabled: true },
    ...bins.filter(b => b.id !== m.bin).map(b => ({ label: `Przenieś do „${b.name}”`, icon: 'bin', onClick: () => moveToBin(ids, b.id) })),
    m.bin && { label: 'Wyjmij z kosza', icon: 'bin', onClick: () => moveToBin(ids, null) },
    { label: 'Nowy kosz z zaznaczonych…', icon: 'plus', onClick: () => createBin(ids) },
  ].filter(Boolean);
}

/** Zaznaczone karty (Ctrl/Shift+klik) – albo tylko ta jedna. */
export const picked = new Set();
export function selectedOr(id) { return picked.has(id) ? [...picked] : [id]; }
