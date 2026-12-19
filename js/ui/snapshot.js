// Migawka podglądu: mała kopia ostatnio narysowanej klatki – miniatura projektu na ekranie startowym
// oraz źródło dla wektoroskopów strony Kolor. Kopia powstaje zaraz po rysowaniu (bufor WebGL jest wtedy czytelny).
import { store } from '../core/store.js';
import { tryImport } from './util.js';

const MAX_W = 400, MAX_H = 225;
let cv = null, owner = null, lastPlayCopy = 0;
const listeners = new Set();

/** Subskrypcja świeżej klatki (canvas 2D o maks. 400×225). Zwraca funkcję wypisania. */
export function onSnapshot(fn) { listeners.add(fn); if (cv && owner === store.project.id) fn(cv); return () => listeners.delete(fn); }

export async function initSnapshot() {
  const m = await tryImport('../engine/render.js');
  m?.onPreviewDrawn?.((src, { playing }) => {
    const now = performance.now();
    // podczas odtwarzania wystarczy kilka kopii na sekundę (wektoroskopy), w pauzie – każda klatka
    if (playing && now - lastPlayCopy < (listeners.size ? 90 : 1500)) return;
    lastPlayCopy = now;
    const s = Math.min(MAX_W / src.width, MAX_H / src.height);
    const w = Math.max(2, Math.round(src.width * s)), h = Math.max(2, Math.round(src.height * s));
    cv ||= document.createElement('canvas');
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    owner = store.project.id;
    for (const fn of listeners) fn(cv);
  });
}

/** JPEG (data URL) ostatniej klatki bieżącego projektu albo null, gdy klatka jest pusta/czarna. */
export function snapshotFor(projectId) {
  if (!cv || owner !== projectId) return null;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 23) { sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; n++; }
  if (sum / n < 6) return null; // sama czerń (np. głowica poza klipami) – zostaw poprzednią miniaturę
  return cv.toDataURL('image/jpeg', 0.8);
}
