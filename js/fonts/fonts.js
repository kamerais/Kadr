// Kadr – czcionki z Google Fonts: katalog (assets/fonts/google-fonts.json), pobieranie jednym kliknięciem,
// zapis w IndexedDB (magazyn kv, klucze 'font:<rodzina>') i rejestracja przez FontFace, więc działają offline,
// w podglądzie i w eksporcie. Czcionki Google Fonts są na licencji OFL / Apache – można ich używać w filmach.
import { idb } from '../core/db.js';
import { bus } from '../core/bus.js';

const CSS_API = 'https://fonts.googleapis.com/css2';
const KEY = fam => 'font:' + fam;
const INDEX_KEY = 'fonts:index';
export const CATEGORY = { s: 'Bezszeryfowe', r: 'Szeryfowe', d: 'Ozdobne', h: 'Odręczne', m: 'Stałej szerokości' };

/** Czcionki systemowe dostępne bez pobierania (bezpieczne na Windows / macOS). */
export const SYSTEM_FONTS = ['Arial', 'Georgia', 'Impact', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Courier New'];

let catalogP = null;
/** @returns {Promise<{family, cat, weights:number[], ext:boolean, italic:boolean, popular:boolean}[]>} */
export function catalog() {
  catalogP ||= fetch(new URL('../../assets/fonts/google-fonts.json', import.meta.url)).then(r => r.json()).then(d =>
    d.fonts.map(([family, cat, w, ext, it], i) => ({ family, cat, weights: [...w].map(c => +c * 100), ext: !!ext, italic: !!it, popular: i < d.popular })))
    .catch(e => { catalogP = null; throw e; });
  return catalogP;
}

// ───────── zainstalowane ─────────
const installed = new Map(); // family -> {family, cat, faces:[…], addedAt, size}
const registered = new Map(); // family -> FontFace[]
let initP = null;

export const installedFonts = () => [...installed.values()].sort((a, b) => a.family.localeCompare(b.family));
export const isInstalled = fam => installed.has(fam);

function register(rec) {
  if (registered.has(rec.family)) return registered.get(rec.family);
  const list = [];
  for (const f of rec.faces) {
    try {
      const ff = new FontFace(rec.family, f.data, { weight: String(f.weight), style: f.style || 'normal', unicodeRange: f.unicodeRange || undefined, display: 'block' });
      document.fonts.add(ff); list.push(ff);
      ff.load().catch(e => console.warn('[czcionki] nie wczytano', rec.family, f.weight, e));
    } catch (e) { console.warn('[czcionki] FontFace', rec.family, e); }
  }
  registered.set(rec.family, list);
  return list;
}

/** Wczytuje pobrane czcionki z bazy (raz, na starcie). */
export function initFonts() {
  initP ||= (async () => {
    let names = [];
    try { names = (await idb('kv', 'readonly', s => s.get(INDEX_KEY))) || []; } catch (e) { console.warn('[czcionki] baza', e); }
    await Promise.all(names.map(async fam => {
      try { const rec = await idb('kv', 'readonly', s => s.get(KEY(fam))); if (rec) { installed.set(fam, rec); register(rec); } }
      catch (e) { console.warn('[czcionki]', fam, e); }
    }));
    await Promise.allSettled([...registered.values()].flat().map(f => f.loaded));
    if (installed.size) bus.emit('fonts:changed', {});
  })();
  return initP;
}

/** Czeka, aż rodzina będzie gotowa do rysowania na canvasie (podgląd/eksport). */
export async function ensureFont(fam) {
  if (!fam) return;
  await initFonts();
  const list = registered.get(fam);
  if (list) await Promise.allSettled(list.map(f => f.loaded));
}

const saveIndex = () => idb('kv', 'readwrite', s => s.put([...installed.keys()], INDEX_KEY));

/** Parsuje CSS z Google Fonts (css2) → lista @font-face z podzbiorem z komentarza. */
export function parseFontCss(css) {
  const out = [];
  const re = /(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*{([^}]*)}/g;
  let m;
  while ((m = re.exec(css))) {
    const body = m[2];
    const get = k => (new RegExp(k + '\\s*:\\s*([^;]+);').exec(body) || [])[1]?.trim();
    const url = (/url\(([^)]+)\)/.exec(get('src') || '') || [])[1]?.replace(/['"]/g, '');
    if (!url) continue;
    out.push({ subset: m[1] || '', weight: (get('font-weight') || '400').split(/\s+/)[0], style: get('font-style') || 'normal', unicodeRange: get('unicode-range') || '', url });
  }
  return out;
}

/**
 * Pobiera rodzinę z Google Fonts (wszystkie grubości, krój prosty; podzbiory łaciński + łaciński rozszerzony
 * – polskie znaki) i zapisuje w Kadrze.
 */
export async function installFont(meta, { onProgress } = {}) {
  const fam = meta.family;
  if (installed.has(fam)) return installed.get(fam);
  const weights = (meta.weights?.length ? meta.weights : [400]).join(';');
  const url = `${CSS_API}?family=${encodeURIComponent(fam).replace(/%20/g, '+')}:wght@${weights}&display=block`;
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(`Google Fonts: ${res.status}`);
  const faces = parseFontCss(await res.text());
  const wanted = faces.filter(f => !f.subset || f.subset === 'latin' || f.subset === 'latin-ext');
  const list = wanted.length ? wanted : faces;
  if (!list.length) throw new Error('Brak plików czcionki w odpowiedzi Google Fonts');
  const byUrl = new Map();
  let done = 0, size = 0;
  await Promise.all([...new Set(list.map(f => f.url))].map(async u => {
    const r = await fetch(u, { mode: 'cors', credentials: 'omit' });
    if (!r.ok) throw new Error(`plik czcionki: ${r.status}`);
    const buf = await r.arrayBuffer();
    byUrl.set(u, buf); size += buf.byteLength;
    onProgress?.(++done / byUrl.size);
  }));
  const rec = {
    family: fam, cat: meta.cat || 'd', addedAt: Date.now(), size, source: 'Google Fonts',
    faces: list.map(f => ({ weight: f.weight, style: f.style, unicodeRange: f.unicodeRange, subset: f.subset, data: byUrl.get(f.url) })),
  };
  await idb('kv', 'readwrite', s => s.put(rec, KEY(fam)));
  installed.set(fam, rec);
  await saveIndex();
  await Promise.allSettled(register(rec).map(f => f.loaded));
  bus.emit('fonts:changed', { family: fam });
  return rec;
}

export async function removeFont(fam) {
  for (const f of registered.get(fam) || []) document.fonts.delete(f);
  registered.delete(fam); installed.delete(fam);
  await idb('kv', 'readwrite', s => s.delete(KEY(fam)));
  await saveIndex();
  bus.emit('fonts:changed', { family: fam });
}

// ───────── podgląd w przeglądarce czcionek: tylko znaki próbki (parametr text=, kilka kB) ─────────
const previewP = new Map();
export function previewFamily(fam, text) {
  if (installed.has(fam)) return Promise.resolve(fam);
  let hsh = 0; for (const ch of text) hsh = (hsh * 31 + ch.codePointAt(0)) | 0;
  const alias = 'kadr-pv-' + fam.replace(/[^\w]/g, '_') + '-' + (hsh >>> 0).toString(36);
  const key = alias;
  if (!previewP.has(key)) {
    previewP.set(key, (async () => {
      const u = `${CSS_API}?family=${encodeURIComponent(fam).replace(/%20/g, '+')}&text=${encodeURIComponent(text)}&display=block`;
      const css = await (await fetch(u, { mode: 'cors', credentials: 'omit' })).text();
      const f = parseFontCss(css)[0]; if (!f) throw new Error('brak');
      const buf = await (await fetch(f.url, { mode: 'cors', credentials: 'omit' })).arrayBuffer();
      const ff = new FontFace(alias, buf); await ff.load(); document.fonts.add(ff);
      return alias;
    })().catch(e => { previewP.delete(key); throw e; }));
  }
  return previewP.get(key);
}
