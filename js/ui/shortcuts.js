// Skróty klawiszowe. Ignorowane podczas pisania w polach tekstowych.
import { store } from '../core/store.js';
import { isTyping } from './util.js';
import { transport } from './transportctl.js';
import { timeline, cancelDrag } from './timeline.js';
import { saveProject, openProject } from './project.js';
import { duplicateClips } from './edit.js';

export const SHORTCUTS = [
  ['Spacja', 'Odtwórz / pauza'], ['J / K / L', 'Wstecz / stop / naprzód'], ['← / →', 'Klatka wstecz / naprzód (Shift: 10 klatek)'],
  ['Home / End', 'Początek / koniec'], ['S', 'Podziel w głowicy'], ['Delete', 'Usuń (Shift: zamknij lukę)'],
  ['Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y', 'Cofnij / ponów'], ['Ctrl+S', 'Zapisz projekt'], ['Ctrl+Alt+S', 'Zapisz wersję w historii'], ['Ctrl+O', 'Otwórz projekt'], ['Ctrl+D', 'Duplikuj'],
  ['Ctrl+A', 'Zaznacz wszystko'], ['M', 'Dodaj znacznik'], ['+ / -', 'Przybliż / oddal oś'], ['Shift+Z', 'Dopasuj oś'],
  ['V / C', 'Narzędzie zaznaczania / żyletka'], ['N', 'Przyciąganie'], ['Shift+1 … Shift+6', 'Strony: Montaż, Cięcie, Kolor, Audio, Efekty, Grafika'], ['Esc', 'Anuluj przeciąganie / odznacz'],
];

export function initShortcuts() {
  window.addEventListener('keydown', onKey);
}

function onKey(e) {
  if (isTyping(e)) return;
  if (document.querySelector('#modal-root .k-backdrop, .home:not([hidden])')) return; // otwarte okno modalne / ekran projektów
  const mod = e.ctrlKey || e.metaKey, k = e.key;
  const done = () => { e.preventDefault(); e.stopPropagation(); };
  if (mod) {
    const kl = k.toLowerCase();
    if (kl === 'z' && !e.shiftKey) { store.undo(); prune(); return done(); }
    if ((kl === 'z' && e.shiftKey) || kl === 'y') { store.redo(); prune(); return done(); }
    if (kl === 's' && e.altKey) { import('./history.js').then(m => m.saveVersion({ label: 'Wersja ręczna', force: true })).then(v => v && import('./widgets.js').then(w => w.toast('Zapisano wersję w historii', { kind: 'ok' }))); return done(); }
    if (kl === 's') { saveProject({ saveAs: e.shiftKey }); return done(); }
    if (kl === 'o') { openProject(); return done(); }
    if (kl === 'd') { duplicateClips(); return done(); }
    if (kl === 'a') { store.select(store.project.tracks.filter(t => !t.locked).flatMap(t => t.clips.map(c => c.id))); return done(); }
    if (k === '=' || k === '+') { timeline.zoomIn(); return done(); }
    if (k === '-') { timeline.zoomOut(); return done(); }
    return;
  }
  if (e.altKey) return;
  // przycisk z fokusem: spacja/enter nie powinny go "klikać" zamiast odtwarzać
  switch (k) {
    case ' ': transport.toggle(); return done();
    case 'j': case 'J': transport.shuttle(-1); return done();
    case 'k': case 'K': transport.shuttle(0); return done();
    case 'l': case 'L': transport.shuttle(1); return done();
    case 'ArrowLeft': transport.step(e.shiftKey ? -10 : -1); return done();
    case 'ArrowRight': transport.step(e.shiftKey ? 10 : 1); return done();
    case 'Home': transport.toStart(); return done();
    case 'End': transport.toEnd(); return done();
    case 's': case 'S': timeline.split(); return done();
    case 'Delete': case 'Backspace': timeline.deleteSelection(e.shiftKey); return done();
    case 'm': case 'M': timeline.addMarker(); return done();
    case '+': case '=': timeline.zoomIn(); return done();
    case '-': case '_': timeline.zoomOut(); return done();
    case 'z': case 'Z': if (e.shiftKey) { timeline.zoomToFit(); return done(); } return;
    case 'v': case 'V': timeline.setTool('select'); return done();
    case 'c': case 'C': timeline.setTool('razor'); return done();
    case 'n': case 'N': timeline.toggleSnap(); return done();
    case 'Escape': if (!cancelDrag() && store.selection.length) store.select([]); return done();
  }
}
function prune() {
  const ids = store.selection.filter(id => store.findClip(id));
  if (ids.length !== store.selection.length) store.select(ids);
}
