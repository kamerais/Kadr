// Prosta szyna zdarzeń (pub/sub) współdzielona przez wszystkie moduły.
const listeners = new Map();
export const bus = {
  on(evt, fn) { (listeners.get(evt) || listeners.set(evt, new Set()).get(evt)).add(fn); return () => this.off(evt, fn); },
  off(evt, fn) { listeners.get(evt)?.delete(fn); },
  emit(evt, payload) { listeners.get(evt)?.forEach(fn => { try { fn(payload); } catch (e) { console.error(`[bus:${evt}]`, e); } }); },
};
// Zdarzenia (patrz docs/KONTRAKTY.md):
// 'project:changed' {reason}      – model projektu zmieniony (po każdej mutacji store.update)
// 'selection:changed' {clipIds}   – zmiana zaznaczenia
// 'playhead:changed' {t}          – pozycja głowicy (sekundy)
// 'playback:state' {playing}      – start/stop odtwarzania
// 'media:added' {media}           – nowy plik w bibliotece
// 'render:request'                – poproś podgląd o przerysowanie klatki
