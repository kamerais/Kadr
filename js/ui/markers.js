// Panel „Znaczniki” (lewy panel stron Montaż i Cięcie): lista znaczników osi czasu
// z nazwą, notatką, kolorem i flagą rozdziału + rozdziały YouTube do opisu filmu.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { projectDuration } from '../core/model.js';
import { h, timecode, rafBatch } from './util.js';
import { icon } from './icons.js';
import { button, iconButton, contextMenu, toast } from './widgets.js';
import { transport } from './transportctl.js';
import * as E from './edit.js';
import { MARKER_COLORS, markerHex, isChapter, buildChapters } from '../export/chapters.js';

const INTRO_KEY = 'kadr.chapters.intro';
export const autoIntro = () => localStorage.getItem(INTRO_KEY) !== '0';

let root = null, listEl, chapEl, countEl;
let cssDone = false;
export function ensureMarkersCss() {
  if (cssDone) return; cssDone = true;
  const href = new URL('../../css/markers.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel=stylesheet]')].some(l => l.href === href)) return;
  document.head.append(h('link', { rel: 'stylesheet', href }));
}

export function renderMarkersPanel(el) {
  ensureMarkersCss();
  root = h('div.mk');
  countEl = h('span.mk-count');
  const head = h('div.panel-toolbar',
    button('Dodaj w głowicy', () => { E.addMarker(store.playhead); }, { variant: 'primary', icon: 'marker', small: true, title: 'Dodaj znacznik w miejscu głowicy (M)' }),
    h('div.flex1'), countEl);
  listEl = h('div.mk-list');
  chapEl = h('div.mk-chap');
  root.append(head, h('div.panel-scroll', listEl, chapEl));
  el.replaceChildren(root);
  refresh();
}

const refresh = rafBatch(() => {
  if (!root?.isConnected) return;
  if (root.contains(document.activeElement) && document.activeElement.matches('input, textarea')) { pendingWhileTyping = true; return; }
  renderList(); renderChapters(); markCurrent();
});
let pendingWhileTyping = false;
bus.on('project:changed', () => refresh());
bus.on('playhead:changed', () => markCurrent());

function renderList() {
  const ms = (store.project.markers || []).filter(m => m.kind !== 'beat'); // znaczniki rytmu pomijamy (bywa ich kilkaset)
  countEl.textContent = ms.length ? `${ms.length} ${ms.length === 1 ? 'znacznik' : ms.length % 10 >= 2 && ms.length % 10 <= 4 && !(ms.length % 100 >= 12 && ms.length % 100 <= 14) ? 'znaczniki' : 'znaczników'}` : '';
  if (!ms.length) {
    listEl.replaceChildren(h('div.mk-empty',
      h('div.mk-empty-ic', icon('marker', 24)),
      h('strong', 'Brak znaczników'),
      h('span', 'Naciśnij M albo „Dodaj w głowicy”, aby oznaczyć ważne miejsca. Znaczniki-rozdziały trafią do listy rozdziałów YouTube.')));
    return;
  }
  const fps = store.project.fps;
  listEl.replaceChildren(...ms.map(m => {
    const dot = h('button.mk-dot', { type: 'button', title: 'Kolor znacznika', style: { background: markerHex(m) } });
    dot.addEventListener('click', e => {
      const r = dot.getBoundingClientRect();
      contextMenu(r.left, r.bottom + 4, MARKER_COLORS.map(c => ({ label: c.label, icon: 'marker', color: c.hex, onClick: () => E.updateMarker(m.id, { color: c.id }) })));
      e.stopPropagation();
    });
    const tc = h('button.mk-tc', { type: 'button', title: 'Przejdź do znacznika' }, timecode(m.t, fps));
    tc.addEventListener('click', () => transport.seek(m.t));
    const name = h('input.mk-name', { type: 'text', value: m.label || '', placeholder: 'Nazwa', spellcheck: false, 'aria-label': 'Nazwa znacznika' });
    const note = h('input.mk-note', { type: 'text', value: m.note || '', placeholder: 'Notatka…', spellcheck: false, 'aria-label': 'Notatka' });
    for (const [inp, key] of [[name, 'label'], [note, 'note']]) {
      inp.addEventListener('change', () => E.updateMarker(m.id, { [key]: key === 'label' ? (inp.value.trim() || m.label) : inp.value }));
      inp.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') inp.value = key === 'label' ? m.label : (m.note || ''); inp.blur(); } e.stopPropagation(); });
      inp.addEventListener('blur', () => { if (pendingWhileTyping) { pendingWhileTyping = false; refresh(); } });
    }
    const chap = h('button.mk-chapbtn', { type: 'button', title: isChapter(m) ? 'Rozdział YouTube – kliknij, aby wyłączyć' : 'Zwykły znacznik – kliknij, aby zrobić z niego rozdział YouTube', 'aria-pressed': isChapter(m) }, 'Rozdział');
    chap.classList.toggle('on', isChapter(m));
    chap.addEventListener('click', () => E.updateMarker(m.id, { chapter: !isChapter(m) }));
    const del = iconButton('trash', () => E.removeMarker(m.id), { title: 'Usuń znacznik', size: 14, cls: 'mk-del' });
    return h('div.mk-row', { dataset: { id: m.id, t: m.t } },
      dot, h('div.mk-main', h('div.mk-line', tc, h('span.flex1'), chap, del), name, note));
  }));
}

function markCurrent() {
  if (!listEl?.isConnected) return;
  const ms = (store.project.markers || []).filter(m => m.kind !== 'beat');
  let cur = null; for (const m of ms) if (m.t <= store.playhead + 1e-6) cur = m.id;
  listEl.querySelectorAll('.mk-row').forEach(r => r.classList.toggle('cur', r.dataset.id === cur));
}

function renderChapters() {
  const res = buildChapters(store.project.markers, { to: projectDuration(store.project), autoIntro: autoIntro() });
  const intro = h('label.mk-check', h('input', { type: 'checkbox', checked: autoIntro(), on: { change: e => { localStorage.setItem(INTRO_KEY, e.target.checked ? '1' : '0'); renderChapters(); } } }), ' Dodaj „Wstęp” od 0:00, gdy pierwszy znacznik jest dalej');
  const pre = h('pre.mk-pre', res.text || '—');
  const probs = h('ul.mk-probs', res.problems.map(p => h('li', { class: p.level }, icon(p.level === 'error' ? 'info' : 'check', 13), h('span', p.text))));
  const status = res.chapters.length ? (res.ok ? h('span.mk-ok', icon('check', 13), ' Gotowe do opisu na YouTube') : h('span.mk-bad', icon('info', 13), ' YouTube nie pokaże tych rozdziałów')) : null;
  chapEl.replaceChildren(
    h('div.mk-chap-head', icon('marker', 14), h('strong', 'Rozdziały YouTube'), status),
    h('p.mk-help', 'Wklej tę listę do opisu filmu – YouTube podzieli pasek odtwarzania na rozdziały.'),
    pre, probs, intro,
    h('div.k-row', button('Kopiuj rozdziały', () => copyChapters(res.text), { icon: 'duplicate', small: true }),
      button('Zapisz .txt', () => saveChaptersTxt(res.text, store.project.name), { icon: 'save', small: true })));
  for (const b of chapEl.querySelectorAll('.k-row button')) b.disabled = !res.text;
}

export async function copyChapters(text) {
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); toast('Skopiowano rozdziały do schowka', { kind: 'ok' }); return true; }
  catch { toast('Nie udało się skopiować – zaznacz tekst ręcznie', { kind: 'warn' }); return false; }
}
export function saveChaptersTxt(text, name = 'film') {
  if (!text) return;
  const blob = new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `${safe(name)} - rozdzialy.txt`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
const safe = s => String(s || 'film').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'film';
