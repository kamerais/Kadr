// Ustawienia aplikacji (nie projektu): motyw, język, kodowanie, aktualizacje, samouczek.
// Jedno miejsce w localStorage ('kadr.prefs'), zmiany ogłaszane zdarzeniem 'prefs:changed' na bus.
import { bus } from '../core/bus.js';

const KEY = 'kadr.prefs';
export const DEFAULT_PREFS = {
  theme: 'dark',            // 'dark' | 'light' | 'custom'
  custom: { base: 'dark', bg: '#14161b', accent: '#ff7a45', accent2: '#3ec7b8', accent3: '#8b7cff', text: '#eceef2' },
  lang: null,               // null = jak system (pl → polski, inaczej angielski)
  encoder: 'auto',          // 'auto' | 'gpu' | 'cpu' – koder wideo przy eksporcie
  updates: true,            // sprawdzaj aktualizacje przy starcie (wersja desktopowa)
  tutorialDone: false,
};

function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* uszkodzone – domyślne */ }
  return { ...DEFAULT_PREFS, ...saved, custom: { ...DEFAULT_PREFS.custom, ...(saved.custom || {}) } };
}

export const prefs = load();

/** Zmiana ustawień: setPrefs({theme:'light'}). Zapisuje i ogłasza zmianę. */
export function setPrefs(patch) {
  const changed = Object.keys(patch);
  Object.assign(prefs, patch);
  if (patch.custom) prefs.custom = { ...DEFAULT_PREFS.custom, ...prefs.custom, ...patch.custom };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  bus.emit('prefs:changed', { keys: changed, prefs });
}

/** Język interfejsu: ustawiony ręcznie albo z systemu. */
export function currentLang() {
  if (prefs.lang) return prefs.lang;
  const sys = (navigator.languages?.[0] || navigator.language || 'pl').toLowerCase();
  return sys.startsWith('pl') ? 'pl' : 'en';
}

export const isDesktop = () => !!window.kadrDesktop?.isDesktop;
export const isMac = () => /Mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
