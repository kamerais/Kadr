// Zakładka „Dźwięki”: wbudowane efekty (CC0) oraz wyszukiwarka darmowej muzyki i efektów (Wikimedia Commons, Freesound)
// z filtrowaniem licencji i automatycznym tekstem podziękowań do opisu filmu.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { importFiles } from '../core/media.js';
import { h, shortDur } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { button, segmented, toast, textInput, modal } from '../ui/widgets.js';
import * as E from '../ui/edit.js';
import { SOURCES, freesoundKey, remoteFetch, creditsText, mimeFor } from './sources.js';
import { SFX, sfxFile } from './sfx.js';

const st = { src: localStorage.getItem('kadr.sounds.src') || 'builtin', q: '', items: [], page: 0, more: false, loading: false, error: null };
let root, listEl, ctrl = null;
const blobs = new Map(); // id → Blob (podgląd i import bez ponownego pobierania)

function libraryBin(p) {
  p.bins ||= [];
  let b = p.bins.find(b => b.auto === 'sounds');
  if (!b) { b = { id: uid('bin'), name: 'Muzyka i efekty', auto: 'sounds' }; p.bins.push(b); }
  return b.id;
}

/** Import do biblioteki (z licencją w metadanych); place = od razu na oś czasu w głowicy. */
async function addToProject(item, blobGetter, { place = false, kind = 'muzyka' } = {}) {
  const existing = store.project.media.find(m => m.license?.itemId === item.id);
  let m = existing;
  if (!m) {
    const blob = await blobGetter();
    const safe = item.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'dźwięk';
    const file = new File([blob], `${safe}.${item.ext}`, { type: mimeFor(item.ext, blob.type) });
    const license = { itemId: item.id, code: item.license.code, attribution: item.license.attribution, url: item.license.url,
      title: item.title, author: item.author, source: item.sourceLabel, pageUrl: item.pageUrl };
    [m] = await importFiles([file], { meta: { license } });
    if (!m) throw new Error('Nie udało się wczytać pliku');
    store.update(p => { const x = p.media.find(x => x.id === m.id); x.bin = libraryBin(p); x.tags = [kind]; }, 'sounds-import');
  }
  if (place) {
    // wolna ścieżka audio w miejscu głowicy (nie nadpisujemy muzyki efektem i odwrotnie); brak → nowa ścieżka
    const t = store.playhead, end = t + (m.duration || 1);
    let tr = store.project.tracks.find(tr => tr.kind === 'audio' && !tr.role && !tr.locked && !tr.clips.some(c => c.start < end && c.start + c.duration > t));
    if (!tr) { store.update(p => { tr = E.addTrackTo(p, 'audio'); }, 'track-add'); }
    E.addMediaClip(m.id, t, tr.id);
  }
  toast(place ? `Na osi czasu: ${item.title}` : `W bibliotece: ${item.title}`, { kind: 'ok' });
  if (item.license.attribution && !existing) toast('Ten utwór wymaga podania autora – tekst znajdziesz w „Podziękowania”', { kind: 'info', ms: 4200 });
}

const builtinItem = fx => ({ id: 'kadr:' + fx.id, title: fx.label, author: 'Kadr', sourceLabel: 'Kadr (wbudowane)', ext: 'wav',
  license: { code: 'CC0', attribution: false, url: 'https://creativecommons.org/publicdomain/zero/1.0/' }, pageUrl: null, duration: fx.dur, desc: fx.desc });
const getBlob = item => async () => {
  if (blobs.has(item.id)) return blobs.get(item.id);
  const b = item.id.startsWith('kadr:') ? await sfxFile(item.id.slice(5)) : await remoteFetch(item.fileUrl);
  blobs.set(item.id, b); return b;
};

// ───────── odsłuch ─────────
let player = null, playingId = null;
async function preview(item, btn) {
  if (player) { player.pause(); URL.revokeObjectURL(player.src); }
  document.querySelectorAll('.sd-play.on').forEach(b => b.classList.remove('on', 'busy'));
  if (playingId === item.id) { playingId = null; player = null; return; }
  playingId = item.id; btn.classList.add('on', 'busy');
  try {
    const b = await getBlob(item)();
    if (playingId !== item.id) return;
    player = new Audio(URL.createObjectURL(b)); btn.classList.remove('busy');
    player.onended = () => { btn.classList.remove('on'); playingId = null; };
    await player.play();
  } catch (e) { btn.classList.remove('on', 'busy'); playingId = null; toast('Nie udało się pobrać: ' + e.message, { kind: 'error' }); }
}

// ───────── wyszukiwanie ─────────
async function search(more = false) {
  const S = SOURCES[st.src]; if (!S) return;
  ctrl?.abort(); ctrl = new AbortController();
  if (!more) { st.items = []; st.page = 0; } else st.page++;
  st.loading = true; st.error = null; renderList();
  try {
    const r = await S.search(st.q || S.quick[0], { page: st.page, signal: ctrl.signal });
    st.items = more ? [...st.items, ...r.items] : r.items; st.more = r.more;
  } catch (e) {
    if (e.name === 'AbortError') return;
    st.error = e.needsKey ? 'key' : e.message;
  }
  st.loading = false; renderList();
}

function licenseBadge(L) {
  return h('span.sd-lic', { class: L.attribution ? 'by' : 'free', title: L.attribution ? 'Możesz używać także w filmach z reklamami – trzeba podać autora (Kadr przygotuje tekst)' : 'Bez obowiązku podawania autora' }, L.code);
}
function row(item, kind) {
  const pb = h('button.sd-play', { type: 'button', title: 'Odsłuchaj' }, icon('play', 12));
  pb.addEventListener('click', () => preview(item, pb));
  const add = (place) => async () => { try { await addToProject(item, getBlob(item), { place, kind }); renderFoot(); } catch (e) { toast('Błąd: ' + e.message, { kind: 'error' }); } };
  return h('div.sd-row', pb,
    h('div.sd-main', h('div.sd-title', { title: item.title }, item.title),
      h('div.sd-sub', item.desc || item.author, item.duration ? ` · ${shortDur(item.duration)}` : '')),
    licenseBadge(item.license),
    item.pageUrl && h('a.sd-link', { href: item.pageUrl, target: '_blank', rel: 'noopener', title: 'Strona utworu i licencji' }, icon('link', 13)),
    h('button.sd-add', { type: 'button', title: 'Do biblioteki mediów', on: { click: add(false) } }, icon('import', 14)),
    h('button.sd-add.primary', { type: 'button', title: 'Wstaw na oś czasu w głowicy', on: { click: add(true) } }, icon('plus', 14)));
}

function renderList() {
  if (!listEl) return;
  if (st.src === 'builtin') { listEl.replaceChildren(...SFX.map(fx => row(builtinItem(fx), 'efekt'))); return; }
  const S = SOURCES[st.src];
  if (st.error === 'key') { listEl.replaceChildren(keyForm()); return; }
  const parts = st.items.map(it => row(it, st.src === 'freesound' ? 'efekt' : 'muzyka'));
  if (st.loading) parts.push(h('div.sd-msg', 'Szukam…'));
  else if (st.error) parts.push(h('div.sd-msg.err', 'Nie udało się połączyć: ' + st.error));
  else if (!st.items.length) parts.push(h('div.sd-msg', 'Brak wyników z dozwoloną licencją – spróbuj innego słowa (najlepiej po angielsku).'));
  else if (st.more) parts.push(button('Więcej wyników', () => search(true), { small: true, variant: 'ghost' }));
  listEl.replaceChildren(...parts);
  void S;
}

function keyForm() {
  const f = textInput({ label: 'Klucz API Freesound', value: freesoundKey.get(), placeholder: 'wklej klucz…' });
  return h('div.sd-key',
    h('p', 'Freesound wymaga darmowego klucza: załóż konto na freesound.org, a potem wygeneruj klucz na stronie „API credentials”. Klucz zostaje tylko na tym komputerze.'),
    h('a', { href: 'https://freesound.org/apiv2/apply/', target: '_blank', rel: 'noopener' }, 'Otwórz freesound.org/apiv2/apply →'),
    f, button('Zapisz i szukaj', () => { freesoundKey.set(f.input.value); search(); }, { variant: 'primary', small: true }));
}

let footEl;
function renderFoot() {
  if (!footEl) return;
  const used = new Set(store.project.tracks.flatMap(t => t.clips.map(c => c.mediaId)));
  const credited = store.project.media.filter(m => m.license?.attribution && used.has(m.id));
  footEl.replaceChildren(h('div.sd-credits', icon('info', 13),
    h('span', credited.length ? `Podziękowania: ${credited.length} utw. wymaga podania autora` : 'Pliki CC BY z osi czasu trafią do podziękowań'),
    button('Pokaż', openCredits, { small: true, variant: 'ghost' })));
}

/** Okno z tekstem podziękowań do opisu filmu. */
export function openCredits() {
  const used = new Set(store.project.tracks.flatMap(t => t.clips.map(c => c.mediaId)));
  const media = store.project.media.filter(m => m.license && used.has(m.id));
  const text = creditsText(media) || '';
  const all = creditsText(media, { all: true });
  const ta = h('textarea.k-input.k-textarea.sd-credits-text', { rows: 8, readonly: true }, text || all || 'Na osi czasu nie ma plików z biblioteki dźwięków.');
  modal({ title: 'Podziękowania do opisu filmu', width: 560, body: h('div',
    h('p.rc-hint', text ? 'Licencja CC BY pozwala używać utworu także w filmach z reklamami, pod warunkiem podania autora. Wklej ten tekst do opisu filmu.' : 'Żaden użyty plik nie wymaga podania autora (CC0 / domena publiczna). Możesz mimo to podziękować twórcom:'),
    ta),
    actions: [{ label: 'Zamknij', variant: 'ghost' }, { label: 'Kopiuj', variant: 'primary', icon: 'duplicate', onClick: async () => { await navigator.clipboard.writeText(ta.value).catch(() => { ta.select(); document.execCommand('copy'); }); toast('Skopiowano podziękowania', { kind: 'ok' }); } }] });
}

export function renderSoundsPanel(el) {
  root = el;
  listEl = h('div.sd-list'); footEl = h('div.sd-foot');
  const S = SOURCES[st.src];
  const search_ = h('input.mo-search', { type: 'search', placeholder: 'Szukaj (po angielsku: piano, epic, whoosh…)', value: st.q, spellcheck: false });
  search_.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { st.q = search_.value.trim(); search(); } });
  const head = h('div.sd-head',
    segmented({ value: st.src, onChange: v => { st.src = v; localStorage.setItem('kadr.sounds.src', v); st.items = []; st.error = null; renderSoundsPanel(el); if (v !== 'builtin') search(); }, options: [
      { value: 'builtin', label: 'Wbudowane' }, { value: 'commons', label: 'Commons' }, { value: 'freesound', label: 'Freesound' }] }),
    st.src === 'builtin'
      ? h('div.rc-hint', 'Efekty stworzone w Kadr – CC0, działają bez internetu i nie wymagają podawania autora.')
      : h('div.sd-searchbox',
        h('div.mo-search-row', h('span.mo-search-ic', icon('search', 13)), search_),
        h('div.sd-quick', ...S.quick.map(q => h('button.mo-bin', { type: 'button', on: { click: () => { st.q = q; search_.value = q; search(); } } }, h('span', q)))),
        h('div.rc-hint', S.note)));
  el.replaceChildren(h('div.sd-panel', head, h('div.panel-scroll', listEl), footEl));
  renderList(); renderFoot();
  if (st.src !== 'builtin' && !st.items.length && !st.loading && !st.error) search();
}
bus.on('project:changed', ({ reason }) => { if (reason !== 'live' && root?.isConnected) renderFoot(); });

/** Po eksporcie: przypomnienie o podziękowaniach, jeśli film zawiera utwory CC BY. */
export function initSoundCredits() {
  document.addEventListener('kadr:exported', e => {
    const used = new Set(store.project.tracks.flatMap(t => t.clips.map(c => c.mediaId)));
    const n = store.project.media.filter(m => m.license?.attribution && used.has(m.id)).length;
    const msg = e.target?.querySelector?.('.kx-msg');
    if (!n || !msg) return;
    const b = h('button.kx-link', { type: 'button' }, 'Kopiuj podziękowania do opisu');
    b.addEventListener('click', openCredits);
    msg.append(h('div', { style: { marginTop: '6px' } }, `Film zawiera ${n} utw. na licencji CC BY – podaj autorów w opisie. `, b));
  });
}
