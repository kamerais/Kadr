// Samouczek: okno powitalne przy pierwszym uruchomieniu (język + motyw) i krótka wycieczka po interfejsie.
import { bus } from '../core/bus.js';
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { modal, button } from '../ui/widgets.js';
import { prefs, setPrefs, currentLang } from './prefs.js';
import { LANGS } from '../i18n/i18n.js';

const STEPS = [
  { sel: '.home-new', home: true, title: 'Nowy projekt', text: 'Tu zakładasz projekt: nazwa, kategoria, rozdzielczość, klatkaż i preset platformy (domyślnie YouTube). Wszystko zmienisz później.' },
  { sel: '.home-main', home: true, title: 'Twoje projekty', text: 'Projekty zapisują się same. Kliknij kartę, aby wrócić do montażu – prawy przycisk myszy daje kopiowanie, zmianę nazwy i usuwanie.' },
  { sel: '#left-panel', title: 'Media, szablony i efekty', text: 'Zaimportuj wideo, dźwięk i zdjęcia (albo po prostu przeciągnij pliki do okna). Zakładki u góry panelu prowadzą do szablonów, efektów i napisów.' },
  { sel: '#viewer', title: 'Podgląd', text: 'Podgląd na żywo. Spacja odtwarza, J/K/L przewija, a klipy na podglądzie możesz przesuwać i skalować myszą.' },
  { sel: '#timeline', title: 'Oś czasu', text: 'Przeciągnij tu media. S dzieli klip w miejscu głowicy, Delete usuwa, Ctrl+Z cofa. Kółkiem z Ctrl przybliżasz.' },
  { sel: '#inspector', title: 'Inspektor', text: 'Ustawienia zaznaczonego klipu: położenie, kolor, efekty, przejścia, dźwięk i treść szablonu.' },
  { sel: '#pagebar', title: 'Strony pracy', text: 'Montaż, Cięcie, Kolor, Audio, Efekty i Grafika – każda strona układa panele pod inne zadanie (Shift+1…6).' },
  { sel: '#topbar .k-btn-primary', title: 'Eksport', text: 'Gotowy film zapiszesz jako MP4 pod YouTube, Shorts, TikToka i inne – także kilka platform naraz.' },
  { sel: '[data-kadr-settings]', title: 'Ustawienia', text: 'Tu zmienisz język, motyw i kolory, sposób renderowania (karta graficzna albo procesor), aktualizacje oraz zapiszesz swoje presety do pliku. Samouczek uruchomisz tu ponownie.' },
];

const homeOpen = () => !!document.querySelector('.home:not([hidden])');

/** Krótka wycieczka po interfejsie. */
export function startTour() {
  const wasHome = homeOpen();
  const steps = STEPS;
  let i = 0;
  const hole = h('div.ktour-hole');
  const titleEl = h('h3'), textEl = h('p'), dots = h('div.ktour-dots', steps.map(() => h('i')));
  const back = button('Wstecz', () => go(i - 1), { variant: 'ghost', small: true });
  const next = button('Dalej', () => go(i + 1), { variant: 'primary', small: true });
  const card = h('div.ktour-card', { role: 'dialog', 'aria-live': 'polite' }, titleEl, textEl,
    h('div.ktour-foot', dots, h('button.ktour-skip', { type: 'button', on: { click: () => end() } }, 'Zakończ'), back, next));
  const root = h('div.ktour', hole, card);
  document.body.append(root);
  const onKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); end(); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(i - 1); }
  };
  addEventListener('keydown', onKey, true);
  addEventListener('resize', place);

  function setHome(open) { if (open !== homeOpen()) bus.emit('ui:home', { open }); }
  function target() { return document.querySelector(steps[i].sel); }
  function place() {
    const el = target(); const r = el?.getBoundingClientRect();
    const vis = r && r.width > 4 && r.height > 4;
    if (vis) Object.assign(hole.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px', opacity: 1 });
    else Object.assign(hole.style, { left: innerWidth / 2 + 'px', top: innerHeight / 2 + 'px', width: '0px', height: '0px' });
    const cw = 340, ch = card.offsetHeight || 180, m = 14;
    let x, y;
    if (!vis) { x = (innerWidth - cw) / 2; y = (innerHeight - ch) / 2; }
    else if (r.right + m + cw < innerWidth) { x = r.right + m; y = r.top; }          // na prawo
    else if (r.left - m - cw > 0) { x = r.left - m - cw; y = r.top; }                // na lewo
    else if (r.bottom + m + ch < innerHeight) { x = r.left + r.width / 2 - cw / 2; y = r.bottom + m; } // pod
    else { x = r.left + r.width / 2 - cw / 2; y = r.top - m - ch; }                 // nad
    card.style.left = Math.max(10, Math.min(innerWidth - cw - 10, x)) + 'px';
    card.style.top = Math.max(10, Math.min(innerHeight - ch - 10, y)) + 'px';
  }
  function go(n) {
    if (n >= steps.length) return end(true);
    i = Math.max(0, n);
    const s = steps[i];
    setHome(!!s.home);
    titleEl.textContent = s.title; textEl.textContent = s.text;
    dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
    back.disabled = i === 0;
    next.querySelector('span').textContent = i === steps.length - 1 ? 'Zaczynamy' : 'Dalej';
    setTimeout(place, 220); // ekran projektów ma animację zamykania
    place();
  }
  function end(finished) {
    removeEventListener('keydown', onKey, true); removeEventListener('resize', place);
    root.remove();
    setHome(wasHome);
    setPrefs({ tutorialDone: true });
    if (finished) bus.emit('ui:tour-done', {});
  }
  go(0);
}

/** Okno powitalne: wybór języka i motywu, potem propozycja samouczka. */
export function showWelcome() {
  const langBtns = LANGS.map(l => h('button.kset-lang', { type: 'button', dataset: { id: l.id }, on: { click: () => { setPrefs({ lang: l.id }); sync(); } } }, h('b', l.id.toUpperCase()), l.label));
  const themeBtns = [['dark', 'Ciemny'], ['light', 'Jasny']].map(([id, label]) =>
    h('button.kset-lang', { type: 'button', dataset: { id }, on: { click: () => { setPrefs({ theme: id }); sync(); } } }, label));
  const sync = () => {
    const lang = currentLang();
    langBtns.forEach(b => b.classList.toggle('on', b.dataset.id === lang));
    themeBtns.forEach(b => b.classList.toggle('on', b.dataset.id === prefs.theme));
  };
  sync();
  const body = h('div.kset-welcome', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
    h('p.kset-hint', { style: { margin: 0, fontSize: '13px' } }, 'Kadr to edytor wideo, który działa na Twoim komputerze. Wybierz język i wygląd – zmienisz je potem w Ustawieniach.'),
    h('div.k-label', 'Język / Language'), h('div.kset-langs', langBtns),
    h('div.k-label', 'Motyw'), h('div.kset-langs', themeBtns));
  modal({
    title: 'Witaj w Kadrze', width: 480, body,
    onClose: () => setPrefs({ tutorialDone: true }),
    actions: [
      { label: 'Pomiń', variant: 'ghost' },
      { label: 'Pokaż samouczek', variant: 'primary', icon: 'play', onClick: () => { setTimeout(startTour, 160); } },
    ],
  });
}

/** Przy pierwszym uruchomieniu – okno powitalne. */
export function maybeFirstRun() {
  if (prefs.tutorialDone) return;
  setTimeout(showWelcome, 500);
}
