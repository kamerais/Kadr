// Kadr – dodatkowe pozycje menu osi czasu: rytm muzyki, zagnieżdżanie, warstwy korekcyjne.
import { store } from '../core/store.js';
import { menuExtras } from './timeline.js';
import { canNest, nestSelection, unnestClip, addAdjustmentLayer } from './nest.js';
import { canDetectBeats, openBeatDialog, removeBeatMarkers, beatMarkers } from '../audio/beatsui.js';
import { keysFor } from './shortcuts.js';
import { toast } from './widgets.js';

const sc = id => keysFor(id)[0];
let inited = false;
export function initTools() {
  if (inited) return; inited = true;
  menuExtras.clip.push((c, track) => {
    const p = store.project, locked = track.locked;
    return [
      canDetectBeats(p, c) ? { label: 'Rytm muzyki – propozycje znaczników…', icon: 'music', shortcut: sc('beats'), onClick: () => openBeatDialog(c.id) } : null,
      c.type === 'compound'
        ? { label: 'Rozwiń zagnieżdżenie', icon: 'grid', disabled: locked, onClick: () => unnestClip(c.id) }
        : { label: store.selection.length > 1 ? `Zagnieźdź zaznaczone (${store.selection.length})` : 'Zagnieźdź klip', icon: 'grid', shortcut: sc('nest'), disabled: locked || !canNest(p, store.selection), onClick: () => nestSelection() },
      track.kind === 'video' ? { label: 'Warstwa korekcyjna nad zaznaczeniem', icon: 'color', shortcut: sc('adjust'), onClick: () => addAdjustmentLayer() } : null,
    ].filter(Boolean);
  });
  menuExtras.empty.push(t => [
    { label: 'Dodaj warstwę korekcyjną tutaj', icon: 'color', onClick: () => { store.select([]); addAdjustmentLayer(t); } },
    beatMarkers(store.project).length ? { label: `Usuń znaczniki rytmu (${beatMarkers(store.project).length})`, icon: 'trash', onClick: () => { const n = removeBeatMarkers(); toast(`Usunięto ${n} znaczników rytmu`); } } : null,
  ].filter(Boolean));
}
