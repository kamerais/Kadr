// LUT-y kolorów: wczytywanie plików .cube (3D i 1D), biblioteka w IndexedDB (magazyn 'luts'),
// wbudowane looki generowane w kodzie i pamięć podręczna dla silnika.
// clip.color.lut = {id, name, strength 0..1, enabled?} – id 'builtin:*' albo 'lut_*' (plik użytkownika).
// Dane LUT: {size N, data Float32Array N³·3 (r najszybciej, potem g, potem b), name}.
import { idb } from '../core/db.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';

const MAX_SIZE = 65;
const cache = new Map();     // id -> {lut|null, promise}
const warned = new Set();

/** Parsuje tekst .cube. Zwraca {size, data, title}. 1D LUT zamienia na 3D 33³. */
export function parseCube(text) {
  let size3 = 0, size1 = 0, title = '';
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    const k = parts[0].toUpperCase();
    if (k === 'TITLE') { title = line.slice(5).trim().replace(/^"|"$/g, ''); continue; }
    if (k === 'LUT_3D_SIZE') { size3 = parseInt(parts[1], 10); continue; }
    if (k === 'LUT_1D_SIZE') { size1 = parseInt(parts[1], 10); continue; }
    if (k === 'DOMAIN_MIN') { dmin = parts.slice(1, 4).map(Number); continue; }
    if (k === 'DOMAIN_MAX') { dmax = parts.slice(1, 4).map(Number); continue; }
    if (k === 'LUT_3D_INPUT_RANGE' || k === 'LUT_1D_INPUT_RANGE') { const a = +parts[1], b = +parts[2]; dmin = [a, a, a]; dmax = [b, b, b]; continue; }
    if (/^[A-Z_]+$/.test(k)) continue; // inne słowa kluczowe – pomijamy
    if (parts.length < 3) continue;
    const r = +parts[0], g = +parts[1], b = +parts[2];
    if (![r, g, b].every(Number.isFinite)) throw new Error('Nieprawidłowa linia danych: ' + line.slice(0, 40));
    vals.push(r, g, b);
  }
  const norm = (v, c) => (v - dmin[c]) / ((dmax[c] - dmin[c]) || 1);
  if (size3) {
    if (size3 < 2 || size3 > MAX_SIZE) throw new Error(`Rozmiar LUT ${size3} nieobsługiwany (2–${MAX_SIZE})`);
    const n3 = size3 ** 3;
    if (vals.length < n3 * 3) throw new Error(`Za mało danych: ${vals.length / 3} z ${n3} wpisów`);
    // Wartości wyjściowe zostają w swojej skali (zwykle 0..1); domena dotyczy wejścia – zakładamy 0..1 po normalizacji.
    return { size: size3, data: Float32Array.from(vals.slice(0, n3 * 3)), title };
  }
  if (size1) {
    if (vals.length < size1 * 3) throw new Error('Za mało danych w LUT 1D');
    const curve = (x, c) => { // x 0..1 → wartość krzywej kanału c
      const t = Math.min(1, Math.max(0, norm(x * (dmax[c] - dmin[c]) + dmin[c], c))) * (size1 - 1);
      const i = Math.floor(t), j = Math.min(size1 - 1, i + 1), f = t - i;
      return vals[i * 3 + c] * (1 - f) + vals[j * 3 + c] * f;
    };
    return generate(33, (r, g, b) => [curve(r, 0), curve(g, 1), curve(b, 2)], title);
  }
  throw new Error('Brak LUT_3D_SIZE / LUT_1D_SIZE – to nie jest plik .cube');
}

/** Tworzy LUT N³ z funkcji f(r,g,b) → [r,g,b] (0..1). */
export function generate(n, f, title = '') {
  const data = new Float32Array(n * n * n * 3);
  let o = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const v = f(r / (n - 1), g / (n - 1), b / (n - 1));
    data[o++] = v[0]; data[o++] = v[1]; data[o++] = v[2];
  }
  return { size: n, data, title };
}

// ───────── wbudowane LUT-y (twórcze, generowane w kodzie) ─────────
const cl = v => Math.min(1, Math.max(0, v));
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const sCurve = (x, k) => cl(x + k * 1.6 * (x - 0.5) * (1 - Math.abs(2 * x - 1))); // krzywa S wokół 0,5
const mixc = (a, b, t) => a + (b - a) * t;
export const BUILTIN = [
  { id: 'builtin:warm', name: 'Ciepły film', make: () => generate(17, (r, g, b) => {
    // ciepłe światła, lekko podniesiona czerń, delikatnie zmniejszone nasycenie
    const y = lum(r, g, b);
    let R = mixc(y, r, 0.88), G = mixc(y, g, 0.88), B = mixc(y, b, 0.88);
    R = R * 1.06 + 0.035; G = G * 1.01 + 0.025; B = B * 0.9 + 0.03;
    return [sCurve(cl(R), 0.12), sCurve(cl(G), 0.12), sCurve(cl(B), 0.1)];
  }) },
  { id: 'builtin:teal-orange', name: 'Teal & orange', make: () => generate(17, (r, g, b) => {
    // cienie w stronę morskiej zieleni, skóra/światła w stronę pomarańczu
    const y = lum(r, g, b), sh = (1 - y) ** 2, hi = y * y;
    let R = r + 0.10 * hi - 0.06 * sh, G = g + 0.03 * hi + 0.02 * sh, B = b - 0.08 * hi + 0.07 * sh;
    const yy = lum(R, G, B);
    R = mixc(yy, R, 1.12); G = mixc(yy, G, 1.12); B = mixc(yy, B, 1.12);
    return [sCurve(cl(R), 0.18), sCurve(cl(G), 0.18), sCurve(cl(B), 0.18)];
  }) },
  { id: 'builtin:cool', name: 'Chłodny', make: () => generate(17, (r, g, b) => {
    const y = lum(r, g, b);
    let R = mixc(y, r, 0.9) * 0.94, G = mixc(y, g, 0.9) * 1.0 + 0.01, B = mixc(y, b, 0.9) * 1.06 + 0.03;
    return [sCurve(cl(R), 0.08), sCurve(cl(G), 0.08), sCurve(cl(B), 0.06)];
  }) },
  { id: 'builtin:bw', name: 'Czerń i biel (kontrast)', make: () => generate(17, (r, g, b) => {
    const y = sCurve(cl(lum(r, g, b) * 1.02), 0.25); return [y, y, y];
  }) },
];
export const isBuiltin = id => typeof id === 'string' && id.startsWith('builtin:');

/** Synchronicznie: dane LUT albo null (zaczyna ładowanie; po załadowaniu – render:request). */
export function getLut(id) {
  if (!id) return null;
  const e = cache.get(id);
  if (e) return e.lut;
  loadLut(id).then(l => { if (l) bus.emit('render:request'); });
  return null;
}
/** Asynchronicznie: dane LUT albo null (brak – ostrzeżenie raz). */
export function loadLut(id) {
  if (!id) return Promise.resolve(null);
  let e = cache.get(id);
  if (e) return e.promise;
  e = { lut: null, promise: null };
  cache.set(id, e);
  e.promise = (async () => {
    let lut = null;
    const b = BUILTIN.find(x => x.id === id);
    if (b) lut = { ...b.make(), name: b.name };
    else {
      try {
        const rec = await idb('luts', 'readonly', s => s.get(id));
        if (rec) lut = { size: rec.size, data: rec.data instanceof Float32Array ? rec.data : new Float32Array(rec.data), name: rec.name };
      } catch (err) { console.warn('[Kadr] LUT – błąd odczytu', err); }
    }
    if (!lut && !warned.has(id)) { warned.add(id); console.warn(`[Kadr] Brak LUT-a „${id}” w bibliotece – klip renderowany bez niego.`); }
    e.lut = lut;
    if (lut) lut.version = (lut.version || 0) + 1;
    return lut;
  })();
  return e.promise;
}
/** Doładowuje wszystkie LUT-y użyte w projekcie (przed eksportem / dokładnym renderem). */
export async function preloadProjectLuts(project) {
  const ids = new Set();
  for (const tr of project?.tracks || []) for (const c of tr.clips) if (c.color?.lut?.id) ids.add(c.color.lut.id);
  await Promise.all([...ids].map(loadLut));
}

/** Zapisuje LUT użytkownika w bibliotece. Zwraca {id, name, size}. */
export async function saveLut(name, lut) {
  const id = uid('lut');
  const rec = { id, name, size: lut.size, data: lut.data, addedAt: Date.now() };
  await idb('luts', 'readwrite', s => s.put(rec, id));
  cache.set(id, { lut: { size: lut.size, data: lut.data, name }, promise: Promise.resolve({ size: lut.size, data: lut.data, name }) });
  bus.emit('luts:changed', { id });
  return { id, name, size: lut.size };
}
export async function deleteLut(id) {
  if (isBuiltin(id)) return;
  await idb('luts', 'readwrite', s => s.delete(id));
  cache.delete(id);
  bus.emit('luts:changed', { id });
}
/** Lista LUT-ów: wbudowane + biblioteka użytkownika [{id, name, size, builtin}]. */
export async function listLuts() {
  const out = BUILTIN.map(b => ({ id: b.id, name: b.name, size: 17, builtin: true }));
  try {
    const recs = await idb('luts', 'readonly', s => s.getAll());
    for (const r of (recs || []).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))) out.push({ id: r.id, name: r.name, size: r.size, builtin: false });
  } catch (err) { console.warn('[Kadr] LUT – lista niedostępna', err); }
  return out;
}
/** Wczytuje plik .cube (File) i zapisuje w bibliotece. */
export async function importCubeFile(file) {
  if (file.size > 40 * 1024 * 1024) throw new Error('Plik jest za duży');
  const lut = parseCube(await file.text());
  const name = (lut.title || file.name.replace(/\.cube$/i, '')).slice(0, 60);
  return saveLut(name, lut);
}

/** Pasek 2D RGBA8 dla shadera: szer. N·N (plaster = niebieski), wys. N (zielony). */
export function lutStrip(lut) {
  const n = lut.size, out = new Uint8Array(n * n * n * 4), d = lut.data;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const i = ((b * n + g) * n + r) * 3;
    const o = (g * n * n + b * n + r) * 4;
    out[o] = Math.round(cl(d[i]) * 255); out[o + 1] = Math.round(cl(d[i + 1]) * 255); out[o + 2] = Math.round(cl(d[i + 2]) * 255); out[o + 3] = 255;
  }
  return out;
}
