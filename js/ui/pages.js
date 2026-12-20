// Strony pracy (pasek między podglądem a osią czasu): każda strona to inny, skupiony układ paneli
// – Montaż, Cięcie, Kolor, Audio, Efekty, Grafika – oraz szybkie przejście do eksportu.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { DEFAULT_COLOR } from '../core/model.js';
import { h } from './util.js';
import { icon } from './icons.js';
import { toast } from './widgets.js';
import { thumbnailEnabled } from '../thumbnail/maker.js';

/**
 * left: zakładki lewego panelu na tej stronie (pierwsza domyślna), [] = panel ukryty
 * insp: czy inspektor jest widoczny · inspTab: zakładka inspektora preferowana na tej stronie
 * size: domyślne rozmiary paneli (px) – użytkownik może je zmienić, każda strona pamięta własne
 */
export const PAGES = [
  { id: 'edit', label: 'Montaż', icon: 'film', desc: 'Pełny warsztat: media, oś czasu i inspektor',
    left: ['media', 'sounds', 'templates', 'fx', 'subs', 'markers', 'multicam', 'record'], insp: true, inspTab: null, size: { left: 300, right: 330, tl: 300 } },
  { id: 'cut', label: 'Cięcie', icon: 'razor', desc: 'Szybkie cięcie – duży podgląd, media i oś czasu',
    left: ['media', 'markers', 'multicam'], insp: false, inspTab: null, size: { left: 280, right: 330, tl: 280 } },
  { id: 'color', label: 'Kolor', icon: 'color', desc: 'Korekcja i looki z wektoroskopami na żywo',
    left: ['scopes', 'fx'], insp: true, inspTab: 'color', size: { left: 360, right: 360, tl: 210 } },
  { id: 'audio', label: 'Audio', icon: 'speaker', desc: 'Mikser ścieżek, głośność, EQ i fade klipów',
    left: ['mixer', 'sounds', 'media', 'record'], insp: true, inspTab: 'audio', size: { left: 380, right: 340, tl: 360 } },
  { id: 'fx', label: 'Efekty', icon: 'sparkles', desc: 'Efekty, przejścia i klatki kluczowe',
    left: ['fx'], insp: true, inspTab: 'effects', size: { left: 320, right: 350, tl: 280 } },
  { id: 'graphics', label: 'Grafika', icon: 'template', desc: 'Animowane szablony, tytuły i B-roll',
    left: ['templates', 'subs', 'media'], insp: true, inspTab: 'template', size: { left: 320, right: 350, tl: 280 } },
];
export const pageById = id => PAGES.find(p => p.id === id) || PAGES[0];

/** Pasek stron. onSwitch(id) zmienia układ; getPage() zwraca bieżącą stronę. */
export function buildPageBar(el, { onSwitch, getPage, onExport }) {
  const desc = h('span.pg-desc');
  const tabs = h('div.pg-tabs', { role: 'tablist', 'aria-label': 'Strony' });
  const actions = h('div.pg-actions');
  const btns = PAGES.map((p, i) => {
    const b = h('button.pg-tab', { type: 'button', role: 'tab', dataset: { id: p.id }, title: `${p.label} – ${p.desc} (Shift+${i + 1})` },
      h('span.pg-ic', icon(p.icon, 15)), h('span.pg-label', p.label));
    b.addEventListener('click', () => onSwitch(p.id));
    tabs.append(b);
    return b;
  });
  const exportB = h('button.pg-tab.pg-export', { type: 'button', title: 'Eksport – render pliku MP4 (H.264 / H.265)' }, h('span.pg-ic', icon('export', 15)), h('span.pg-label', 'Eksport'));
  exportB.addEventListener('click', onExport);
  tabs.append(h('span.pg-sep'), exportB);
  el.replaceChildren(h('div.pg-left', h('span.pg-kicker', 'Strona'), desc), tabs, actions);

  const sync = () => {
    const cur = getPage();
    btns.forEach(b => { const on = b.dataset.id === cur.id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    desc.textContent = cur.desc;
    actions.replaceChildren(...pageActions(cur.id));
  };
  bus.on('ui:page', sync);
  bus.on('thumbnail:toggle', sync);
  sync();
}

// ---------------- szybkie akcje strony ----------------
let gradeClipboard = null;
function pageActions(id) {
  const act = (ic, label, fn, title) => { const b = h('button.pg-act', { type: 'button', title: title || label }, icon(ic, 14), h('span', label)); b.addEventListener('click', fn); return b; };
  const sel = () => { const c = store.selectedClip(); if (!c) toast('Najpierw zaznacz klip na osi czasu', { kind: 'warn' }); return c; };
  if (id === 'color') return [
    act('duplicate', 'Kopiuj korekcję', () => { const c = sel(); if (!c) return; gradeClipboard = JSON.parse(JSON.stringify(c.color)); toast('Skopiowano korekcję kolorów'); }, 'Kopiuj ustawienia koloru zaznaczonego klipu'),
    act('check', 'Wklej', () => {
      if (!gradeClipboard) return toast('Najpierw skopiuj korekcję z innego klipu', { kind: 'warn' });
      const ids = store.selection.filter(i => store.findClip(i)?.track.kind === 'video');
      if (!ids.length) return toast('Zaznacz klipy wideo, do których wkleić korekcję', { kind: 'warn' });
      store.update(p => { for (const t of p.tracks) for (const c of t.clips) if (ids.includes(c.id)) c.color = JSON.parse(JSON.stringify(gradeClipboard)); }, 'paste-grade');
      toast(`Wklejono korekcję do ${ids.length} klip(ów)`, { kind: 'ok' });
    }, 'Wklej skopiowaną korekcję do zaznaczonych klipów'),
    act('sparkles', 'Dopasuj kolor', () => import('../tools/colormatch.js').then(m => m.openColorMatch()), 'Dopasuj kolor zaznaczonych klipów do innego ujęcia jednym kliknięciem'),
    act('reset', 'Zeruj', () => { const c = sel(); if (!c) return; store.update(p => { for (const t of p.tracks) { const x = t.clips.find(k => k.id === c.id); if (x) x.color = DEFAULT_COLOR(); } }, 'reset-grade'); }, 'Przywróć neutralny kolor zaznaczonego klipu'),
  ];
  if (id === 'audio') return [
    act('speaker', 'Zeruj mikser', () => store.update(p => { for (const t of p.tracks) { t.gainDb = 0; t.solo = false; } }, 'mixer-reset'), 'Głośność wszystkich ścieżek na 0 dB, wyłącz solo'),
  ];
  if ((id === 'graphics' || id === 'edit') && thumbnailEnabled()) return [
    act('thumbnail', 'Miniatura', () => import('../thumbnail/maker.js').then(m => m.openThumbnailMaker()), 'Miniatura YouTube z klatki w głowicy (dodatek – wyłączysz w Ustawieniach projektu)'),
  ];
  if (id === 'cut') return [
    act('split', 'Podziel', () => window.__kadrUI?.timeline?.split(), 'Podziel w głowicy (S)'),
    act('ripple', 'Usuń z luką', () => window.__kadrUI?.timeline?.deleteSelection(true), 'Usuń zaznaczone i zamknij lukę (Shift+Delete)'),
    act('razor', 'Wykryj ujęcia', () => import('../tools/shots.js').then(m => m.openShotDetection()), 'Znajdź cięcia w gotowym nagraniu i podziel klip na ujęcia'),
  ];
  return [];
}
