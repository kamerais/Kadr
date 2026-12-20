// Aktualizacje (wersja desktopowa): stan z procesu głównego Electron + okienko „Dostępna aktualizacja”.
// Logika pobierania i instalacji – electron/updater.cjs. W przeglądarce moduł nic nie robi.
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { button } from '../ui/widgets.js';
import { prefs, isDesktop } from './prefs.js';

const subs = new Set();
let state = { state: 'idle' };
let card = null;
const DISMISS_KEY = 'kadr.update.dismissed';

function emit(s) {
  state = { ...state, ...s };
  subs.forEach(f => { try { f(state); } catch (e) { console.error(e); } });
  paintCard();
}

export const updater = {
  get state() { return state; },
  subscribe(fn) { subs.add(fn); fn(state); return () => subs.delete(fn); },
  check: ({ manual = false } = {}) => window.kadrDesktop?.updates?.check({ manual }),
  download: () => window.kadrDesktop?.updates?.download(),
  installNow: () => window.kadrDesktop?.updates?.installNow(),
  openReleases: () => window.kadrDesktop?.updates?.openReleases(),
};

function paintCard() {
  const s = state;
  const show = ['available', 'downloading', 'ready'].includes(s.state) && (s.manual || localStorage.getItem(DISMISS_KEY) !== s.version || s.state !== 'available');
  if (!show) { card?.remove(); card = null; return; }
  if (!card) { card = h('div.kupd', { role: 'status' }); document.body.append(card); }
  const close = () => { localStorage.setItem(DISMISS_KEY, s.version); emit({ manual: false }); card?.remove(); card = null; };
  const head = h('div.kupd-head', h('span.kupd-ic', icon('import', 16)), h('strong', `Kadr ${s.version}`),
    h('button.k-iconbtn', { type: 'button', title: 'Później', on: { click: close } }, icon('close', 14)));
  const parts = [head];
  if (s.state === 'available') {
    parts.push(h('div', s.canInstall ? 'Dostępna nowa wersja. Pobierze się w tle, a zainstaluje przy następnym uruchomieniu.' : 'Dostępna nowa wersja.'));
    if (s.notes) parts.push(h('div.kupd-notes', s.notes));
    parts.push(h('div.kupd-actions', button('Później', close, { variant: 'ghost', small: true }),
      s.canInstall ? button('Pobierz', () => updater.download(), { variant: 'primary', small: true, icon: 'import' })
        : button('Otwórz stronę pobierania', () => updater.openReleases(), { variant: 'primary', small: true, icon: 'open' })));
  } else if (s.state === 'downloading') {
    const bar = h('div.kupd-bar', h('i', { style: { width: Math.round((s.progress || 0) * 100) + '%' } }));
    parts.push(h('div', `Pobieranie… ${Math.round((s.progress || 0) * 100)}%`), bar);
  } else if (s.state === 'ready') {
    parts.push(h('div', s.platform === 'darwin' ? 'Pobrano. Otworzymy plik .dmg – przeciągnij Kadr do folderu Aplikacje.' : 'Pobrano. Nowa wersja zainstaluje się przy następnym uruchomieniu Kadr.'),
      h('div.kupd-actions', button('Przy następnym uruchomieniu', close, { variant: 'ghost', small: true }),
        button(s.platform === 'darwin' ? 'Otwórz instalator' : 'Uruchom ponownie teraz', () => updater.installNow(), { variant: 'primary', small: true })));
  }
  card.replaceChildren(...parts);
}

export function initUpdates() {
  const api = window.kadrDesktop?.updates;
  if (!isDesktop() || !api) return;
  api.onState(s => emit(s));
  api.getState().then(s => emit(s));
  if (prefs.updates) setTimeout(() => updater.check({ manual: false }), 6000); // nie spowalniamy startu
}
