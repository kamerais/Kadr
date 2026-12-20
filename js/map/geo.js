// Kadr – dane i matematyka mapy podróży (bez serwera, bez kafelków).
// Kontury państw, jeziora i duże miasta z Natural Earth (domena publiczna), mniejsze miejscowości z GeoNames
// (CC BY 4.0, geonames.org) – pliki w assets/map/,
// wczytywane raz, przy pierwszym użyciu szablonu mapy. Rzutowanie Web Mercator w jednostkach 0..1.

const BASE = new URL('../../assets/map/', import.meta.url);
let worldP = null, citiesP = null, placesP = null;
let WORLD = null, CITIES = null, PLACES = null;
const listeners = new Set();

/** Wywołaj fn, gdy dane mapy się doczytają (np. przerysowanie podglądu). */
export function onGeoReady(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.warn('[mapa]', e); } } };

export const geoReady = () => !!(WORLD && CITIES);
export const worldData = () => WORLD;

/** Wczytuje kontury i miejscowości. Bezpieczne do wielokrotnego wołania. */
export function loadGeo() {
  worldP ||= fetch(new URL('world.json', BASE)).then(r => { if (!r.ok) throw new Error('world.json: ' + r.status); return r.json(); })
    .then(decodeWorld).then(w => { WORLD = w; notify(); return w; })
    .catch(e => { worldP = null; console.warn('[mapa] nie wczytano konturów', e); throw e; });
  citiesP ||= fetch(new URL('cities.json', BASE)).then(r => { if (!r.ok) throw new Error('cities.json: ' + r.status); return r.json(); })
    .then(d => { CITIES = d.cities.map(c => ({ name: c[0], pl: c[1] || c[0], country: c[2], lat: c[3], lon: c[4], pop: c[5], key: fold(c[0]), keyPl: fold(c[1] || c[0]) })); notify(); return CITIES; })
    .catch(e => { citiesP = null; console.warn('[mapa] nie wczytano miejscowości', e); throw e; });
  // mniejsze miejscowości (GeoNames, od 2000 mieszkańców) – do wyszukiwania; nie blokują rysowania
  placesP ||= fetch(new URL('places.tsv', BASE)).then(r => { if (!r.ok) throw new Error('places.tsv: ' + r.status); return r.text(); })
    .then(txt => {
      const out = [];
      for (const line of txt.split('\n')) {
        if (!line || line[0] === '#') continue;
        const [name, cc, lat, lon, pop] = line.split('\t');
        out.push({ name, pl: name, cc, lat: +lat, lon: +lon, pop: +pop, key: fold(name) });
      }
      PLACES = out; notify(); return out;
    })
    .catch(e => { placesP = null; console.warn('[mapa] nie wczytano małych miejscowości', e); return null; });
  return Promise.all([worldP, citiesP, placesP]);
}
const countryName = cc => WORLD?.countries.find(c => c.code === cc)?.name || cc;
const countryPl = en => WORLD?.countries.find(c => c.en === en)?.name || en;

// ───────── Mercator ─────────
const MAX_LAT = 85.05;
export const mercX = lon => (lon + 180) / 360;
export function mercY(lat) {
  const s = Math.sin(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}
export const unmercY = y => (Math.atan(Math.sinh((0.5 - y) * 2 * Math.PI)) * 180) / Math.PI;

/** Odległość po kole wielkim w km. */
export function distanceKm(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ───────── kontury → Path2D w jednostkach Mercatora (×SCALE) ─────────
export const SCALE = 1000; // Path2D w przestrzeni 0..1000 (lepsza precyzja niż 0..1)
function decodeRing(flat, q) {
  const n = flat.length / 2, lon = new Float64Array(n), lat = new Float64Array(n);
  let x = 0, y = 0;
  for (let i = 0; i < n; i++) { x += flat[i * 2]; y += flat[i * 2 + 1]; lon[i] = x / q; lat[i] = y / q; }
  return { lon, lat };
}
function ringPath(r, path, bb) {
  for (let i = 0; i < r.lon.length; i++) {
    const X = mercX(r.lon[i]) * SCALE, Y = mercY(r.lat[i]) * SCALE;
    if (i) path.lineTo(X, Y); else path.moveTo(X, Y);
    if (X < bb[0]) bb[0] = X; if (Y < bb[1]) bb[1] = Y; if (X > bb[2]) bb[2] = X; if (Y > bb[3]) bb[3] = Y;
  }
  path.closePath();
}
function decodeWorld(d) {
  const q = d.q || 100;
  const countries = d.countries.map(c => {
    const rings = c.r.map(f => decodeRing(f, q));
    const path = new Path2D(), bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rings) ringPath(r, path, bb);
    return { name: c.n, en: c.en, code: c.a, rings, path, bb };
  });
  const lakes = d.lakes.map(f => { const r = decodeRing(f, q); const path = new Path2D(), bb = [Infinity, Infinity, -Infinity, -Infinity]; ringPath(r, path, bb); return { path, bb }; });
  return { countries, lakes };
}

function pointInRing(r, lon, lat) {
  let inside = false;
  for (let i = 0, j = r.lon.length - 1; i < r.lon.length; j = i++) {
    const xi = r.lon[i], yi = r.lat[i], xj = r.lon[j], yj = r.lat[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
/** Państwo zawierające punkt (lub null). */
export function countryAt(lon, lat) {
  if (!WORLD) return null;
  for (const c of WORLD.countries) {
    let inside = false;
    for (const r of c.rings) if (pointInRing(r, lon, lat)) inside = !inside; // dziury (enklawy) parzystością
    if (inside) return c;
  }
  return null;
}

// ───────── wyszukiwanie miejsc ─────────
export const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Zamienia tekst na punkt: „50.06, 19.94” (szer., dł.), nazwa miejscowości (po polsku lub w oryginale,
 * opcjonalnie z państwem po przecinku: „Paris, France”) albo nazwa państwa (środek konturu).
 * @returns {{lat, lon, label, country?, approx?}|null}
 */
export function resolvePlace(text) {
  let raw = String(text || '').trim();
  if (!raw) return null;
  // „Nazwa @szer,dł” – miejsce znalezione w internecie (współrzędne zapisane przy nazwie)
  const at = /^(.*?)\s*@\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw);
  if (at) { const lat = +at[2], lon = +at[3]; if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon, label: at[1].trim() || raw }; }
  const m = /^(-?\d+(?:[.,]\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)\s*°?\s*([EW])?$/i.exec(raw);
  if (m) {
    let lat = parseFloat(m[1].replace(',', '.')), lon = parseFloat(m[3].replace(',', '.'));
    if (/s/i.test(m[2] || '')) lat = -Math.abs(lat);
    if (/w/i.test(m[4] || '')) lon = -Math.abs(lon);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon, label: raw };
  }
  const [namePart, ...rest] = raw.split(',');
  const key = fold(namePart), ctry = fold(rest.join(','));
  if (CITIES) {
    let best = null;
    for (const c of CITIES) { // posortowane malejąco wg populacji – pierwsze trafienie jest najważniejsze
      if (c.key !== key && c.keyPl !== key) continue;
      if (ctry && !fold(c.country).includes(ctry) && !fold(countryPl(c.country)).includes(ctry)) continue;
      best = c; break;
    }
    if (best) return { lat: best.lat, lon: best.lon, label: namePart.trim(), country: countryPl(best.country) };
  }
  if (PLACES) {
    for (const c of PLACES) {
      if (c.key !== key) continue;
      if (ctry && !(fold(countryName(c.cc)).includes(ctry) || fold(c.cc) === ctry)) continue;
      return { lat: c.lat, lon: c.lon, label: namePart.trim(), country: countryName(c.cc) };
    }
  }
  if (WORLD) {
    const c = WORLD.countries.find(x => fold(x.name) === key || fold(x.en) === key);
    if (c) {
      // środek największego pierścienia
      let big = c.rings[0];
      for (const r of c.rings) if (r.lon.length > big.lon.length) big = r;
      let sx = 0, sy = 0; for (let i = 0; i < big.lon.length; i++) { sx += big.lon[i]; sy += big.lat[i]; }
      return { lat: sy / big.lat.length, lon: sx / big.lon.length, label: namePart.trim(), approx: true };
    }
  }
  return null;
}

/** Podpowiedzi do pola miejsca (najwyżej `limit`). */
export function suggestPlaces(text, limit = 12) {
  const key = fold(text);
  if (!CITIES || key.length < 2) return [];
  const out = [];
  const seen = new Set();
  for (const c of CITIES) {
    if (c.keyPl.startsWith(key) || c.key.startsWith(key)) { out.push({ value: c.pl, label: `${c.pl}${c.pl !== c.name ? ` (${c.name})` : ''} · ${countryPl(c.country)}` }); seen.add(c.key); if (out.length >= limit) return out; }
  }
  for (const c of PLACES || []) {
    if (!c.key.startsWith(key) || seen.has(c.key)) continue;
    seen.add(c.key); out.push({ value: c.name, label: `${c.name} · ${countryName(c.cc)}` });
    if (out.length >= limit) break;
  }
  return out;
}

/** Największe miejscowości w prostokącie (stopnie), do tła mapy. */
export function citiesIn(lonMin, latMin, lonMax, latMax, limit = 12) {
  const out = [];
  if (!CITIES) return out;
  for (const c of CITIES) {
    if (c.lat < latMin || c.lat > latMax) continue;
    let lon = c.lon;
    while (lon < lonMin) lon += 360; while (lon > lonMax) lon -= 360;
    if (lon < lonMin) continue;
    out.push({ ...c, lon }); if (out.length >= limit) break;
  }
  return out;
}

/** Etykieta miejsca bez dopisanych współrzędnych („Hallstatt @47.56,13.65” → „Hallstatt”). */
export const placeLabel = text => String(text || '').replace(/\s*@\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/, '').trim();

/**
 * Wyszukiwanie w internecie – OpenStreetMap Nominatim (© współtwórcy OpenStreetMap, ODbL).
 * Tylko na wyraźne kliknięcie (zasady Nominatim: bez autouzupełniania, maks. 1 zapytanie/s).
 * @returns {Promise<{value:string, label:string}[]>}
 */
let lastOnline = 0;
export async function searchOnline(q) {
  const wait = 1100 - (Date.now() - lastOnline);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastOnline = Date.now();
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=pl&q=${encodeURIComponent(q)}`;
  const r = await fetch(u, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) throw new Error('Nominatim: ' + r.status);
  const list = await r.json();
  return list.map(x => {
    const name = (x.name || x.display_name.split(',')[0]).trim();
    return { value: `${name} @${(+x.lat).toFixed(4)},${(+x.lon).toFixed(4)}`, label: x.display_name };
  });
}