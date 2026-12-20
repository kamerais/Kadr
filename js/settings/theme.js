// Motywy: ciemny (domyślny), jasny i własny (kolory wybrane przez użytkownika).
// Własny motyw liczymy w JS do zwykłych kolorów hex – oś czasu (canvas) czyta tokeny przez getComputedStyle.
import { bus } from '../core/bus.js';
import { prefs } from './prefs.js';

export const THEMES = [
  { id: 'dark', label: 'Ciemny', sw: { bg: '#0f1013', panel: '#16181d', top: '#1d2027', accent: '#ff7a45' } },
  { id: 'light', label: 'Jasny', sw: { bg: '#e9ecf1', panel: '#f5f6f9', top: '#ffffff', accent: '#e8622c' } },
  { id: 'custom', label: 'Własne kolory', sw: null },
];

/** Gotowe zestawy do motywu własnego (punkt wyjścia do zmian). */
export const CUSTOM_PRESETS = [
  { label: 'Grafit', base: 'dark', bg: '#14161b', accent: '#ff7a45', accent2: '#3ec7b8', accent3: '#8b7cff', text: '#eceef2' },
  { label: 'Północ', base: 'dark', bg: '#0e1424', accent: '#4f9dff', accent2: '#39d0a0', accent3: '#b07cff', text: '#e6ecf7' },
  { label: 'Las', base: 'dark', bg: '#101713', accent: '#7ed957', accent2: '#3fc1c9', accent3: '#e6b450', text: '#e7efe9' },
  { label: 'Śliwka', base: 'dark', bg: '#17111c', accent: '#ff5fa2', accent2: '#5fd3c4', accent3: '#a98bff', text: '#f0e8f3' },
  { label: 'Papier', base: 'light', bg: '#f1ede6', accent: '#d9541e', accent2: '#16897b', accent3: '#6a59e6', text: '#221d16' },
  { label: 'Błękit', base: 'light', bg: '#e8eef7', accent: '#2a6fdb', accent2: '#0e9f8d', accent3: '#8a4fd8', text: '#162033' },
];

// ---- kolory ----
const hex2rgb = h => { h = String(h).replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); const n = parseInt(h, 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const rgb2hex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
/** Mieszanka a→b w proporcji t (0 = a, 1 = b). */
export const mix = (a, b, t) => { const x = hex2rgb(a), y = hex2rgb(b); return rgb2hex(x.map((v, i) => v + (y[i] - v) * t)); };
export const luminance = c => { const [r, g, b] = hex2rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const rgba = (c, a) => `rgba(${hex2rgb(c).join(',')},${a})`;

/** Tokeny CSS motywu własnego z kilku kolorów bazowych. */
export function customTokens(c) {
  const light = c.base === 'light' || luminance(c.bg) > 0.45;
  const toward = '#ffffff', away = '#000000';
  const bg = c.bg, text = c.text || (light ? '#1a1d24' : '#eceef2');
  const step = t => mix(bg, toward, t); // ciemny motyw: panele jaśniejsze od tła
  return {
    light,
    vars: {
      '--bg-0': light ? mix(bg, away, 0.03) : mix(bg, away, 0.2),
      '--bg-1': light ? mix(bg, toward, 0.45) : bg,
      '--bg-2': light ? '#ffffff' : step(0.05),
      '--bg-3': light ? mix(bg, away, 0.07) : step(0.1),
      '--line': light ? mix(bg, away, 0.14) : step(0.13),
      '--line-hover': light ? mix(bg, away, 0.26) : step(0.2),
      '--surface-top': light ? '#ffffff' : step(0.035),
      '--surface-deep': light ? mix(bg, away, 0.02) : mix(bg, away, 0.12),
      '--stage': light ? mix(bg, away, 0.12) : mix(bg, away, 0.45),
      '--text-0': text,
      '--text-1': mix(text, bg, 0.3),
      '--text-2': mix(text, bg, 0.52),
      '--accent': c.accent, '--accent-2': c.accent2, '--accent-3': c.accent3,
      '--clip-video': mix(c.accent3, '#3a5f9e', 0.55),
      '--clip-audio': mix(c.accent2, '#1d4f49', 0.45),
      '--clip-template': mix(c.accent3, '#000000', 0.15),
      '--shadow': `0 8px 28px ${light ? 'rgba(30,40,60,.16)' : 'rgba(0,0,0,.45)'}`,
      '--tint': rgba(text, 0.05),
    },
  };
}

const CUSTOM_KEYS = Object.keys(customTokens(CUSTOM_PRESETS[0]).vars);

/** Nakłada motyw z ustawień na <html>. Wywoływane przy starcie i po każdej zmianie. */
export function applyTheme(p = prefs) {
  const root = document.documentElement;
  const id = THEMES.some(t => t.id === p.theme) ? p.theme : 'dark';
  root.dataset.theme = id;
  for (const k of CUSTOM_KEYS) root.style.removeProperty(k);
  delete root.dataset.base;
  if (id === 'custom') {
    const { light, vars } = customTokens(p.custom);
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    root.dataset.base = light ? 'light' : 'dark';
  }
  const bg = getComputedStyle(root).getPropertyValue('--bg-0').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  window.kadrDesktop?.setTheme?.({ bg, light: id === 'light' || root.dataset.base === 'light' });
  bus.emit('ui:theme', { theme: id });
}

export function initTheme() {
  applyTheme();
  bus.on('prefs:changed', ({ keys }) => { if (keys.includes('theme') || keys.includes('custom')) applyTheme(); });
}
