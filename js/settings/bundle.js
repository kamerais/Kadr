// Eksport / import ustawień i presetów do jednego pliku .kadrpreset (JSON).
// Zawiera: ustawienia aplikacji, układ paneli, ustawienia modułów z localStorage (bez kluczy API)
// oraz magazyny IndexedDB z presetami (np. LUT-y, własne szablony) – wszystko poza projektami i mediami.
// Moduły mogą też zarejestrować własny rodzaj presetu: registerPresetKind({id, label, export, import}).
import { db } from '../core/db.js';

const FORMAT = 'kadr-presets';
const NOT_PRESETS = new Set(['kv', 'files', 'projects', 'proxies', 'versions']); // dane projektów i mediów – nie presety
const SECRET = /key$|apikey|token|secret|haslo|password/i; // klucze API (np. kadr.subs.elevenlabsKey) – nigdy do pliku
const kinds = new Map();

/** Rejestracja własnego rodzaju presetu przez moduł (np. LUT-y, skróty). */
export function registerPresetKind(k) { kinds.set(k.id, k); }

const localKeys = filter => Object.keys(localStorage).filter(k => k.startsWith('kadr.') && !SECRET.test(k) && filter(k));
const isLayout = k => k.startsWith('kadr.layout');

function builtins() {
  return [
    { id: 'prefs', label: 'Wygląd, język i renderowanie', export: async () => localStorage.getItem('kadr.prefs'),
      import: async v => { if (v) localStorage.setItem('kadr.prefs', v); }, restart: true },
    { id: 'layout', label: 'Układ paneli i stron', export: async () => Object.fromEntries(localKeys(isLayout).map(k => [k, localStorage.getItem(k)])),
      import: async v => { for (const [k, x] of Object.entries(v || {})) if (isLayout(k)) localStorage.setItem(k, x); }, restart: true },
    { id: 'modules', label: 'Ustawienia modułów (skróty, ulubione, wybory w panelach)',
      export: async () => Object.fromEntries(localKeys(k => !isLayout(k) && k !== 'kadr.prefs').map(k => [k, localStorage.getItem(k)])),
      import: async v => { for (const [k, x] of Object.entries(v || {})) if (k.startsWith('kadr.') && !SECRET.test(k)) localStorage.setItem(k, x); }, restart: true },
  ];
}

async function presetStores() {
  const d = await db();
  return [...d.objectStoreNames].filter(n => !NOT_PRESETS.has(n));
}
const STORE_LABELS = { luts: 'LUT-y (.cube)', presets: 'Presety', templates: 'Własne szablony', shortcuts: 'Skróty klawiszowe', looks: 'Looki kolorów', fxpresets: 'Presety efektów' };
async function storeKinds() {
  return (await presetStores()).map(name => ({
    id: 'idb:' + name, label: STORE_LABELS[name] || `Presety: ${name}`,
    export: () => dumpStore(name), import: v => loadStore(name, v),
  }));
}

/** Wszystkie dostępne rodzaje presetów (wbudowane + magazyny + zarejestrowane przez moduły). */
export async function presetKinds() {
  return [...builtins(), ...await storeKinds(), ...kinds.values()];
}

// ---- IndexedDB ----
async function dumpStore(name) {
  const d = await db();
  return new Promise((res, rej) => {
    const out = []; const tx = d.transaction(name, 'readonly'); const s = tx.objectStore(name);
    const req = s.openCursor();
    req.onsuccess = () => { const c = req.result; if (c) { out.push([c.key, c.value]); c.continue(); } };
    tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error);
  });
}
async function loadStore(name, entries) {
  const d = await db();
  if (!d.objectStoreNames.contains(name)) return; // ten Kadr nie ma jeszcze takiego magazynu
  await new Promise((res, rej) => {
    const tx = d.transaction(name, 'readwrite'); const s = tx.objectStore(name);
    for (const [k, v] of entries || []) s.keyPath ? s.put(v) : s.put(v, k);
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
}

// ---- (de)serializacja Blobów i buforów ----
const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function encode(v) {
  if (v instanceof Blob) return { __blob: b64(await v.arrayBuffer()), type: v.type, name: v.name };
  if (v instanceof ArrayBuffer) return { __ab: b64(v) };
  if (ArrayBuffer.isView(v)) return { __ta: v.constructor.name, b: b64(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)) };
  if (Array.isArray(v)) return Promise.all(v.map(encode));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = await encode(x); return o; }
  return v;
}
function decode(v) {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') {
    if ('__blob' in v) return v.name ? new File([unb64(v.__blob)], v.name, { type: v.type }) : new Blob([unb64(v.__blob)], { type: v.type });
    if ('__ab' in v) return unb64(v.__ab).buffer;
    if ('__ta' in v) { const C = globalThis[v.__ta] || Uint8Array; return new C(unb64(v.b).buffer); }
    const o = {}; for (const [k, x] of Object.entries(v)) o[k] = decode(x); return o;
  }
  return v;
}

/** Buduje plik z wybranych rodzajów. */
export async function buildBundle(ids) {
  const parts = {};
  for (const k of await presetKinds()) {
    if (!ids.includes(k.id)) continue;
    try { parts[k.id] = { label: k.label, data: await encode(await k.export()) }; } catch (e) { console.warn('[presety] eksport', k.id, e); }
  }
  let version = null; try { version = await window.kadrDesktop?.version?.(); } catch { /* przeglądarka */ }
  const json = JSON.stringify({ format: FORMAT, version: 1, app: version, created: new Date().toISOString(), parts }, null, 1);
  return new Blob([json], { type: 'application/json' });
}

/** Czyta plik .kadrpreset → {parts:{id:{label,data}}, created}. Rzuca błąd, gdy to nie jest plik presetów. */
export async function readBundle(file) {
  let j;
  try { j = JSON.parse(await file.text()); } catch { throw new Error('To nie jest plik presetów Kadr (niepoprawny JSON).'); }
  if (j?.format !== FORMAT || typeof j.parts !== 'object') throw new Error('To nie jest plik presetów Kadr.');
  return j;
}

/** Wgrywa wybrane części. Zwraca {applied:[…], restart:boolean}. */
export async function applyBundle(bundle, ids) {
  const all = new Map((await presetKinds()).map(k => [k.id, k]));
  const applied = []; let restart = false;
  for (const id of ids) {
    const part = bundle.parts[id];
    let k = all.get(id);
    if (!k && id.startsWith('idb:')) k = { id, label: part.label, import: v => loadStore(id.slice(4), v) };
    if (!part || !k) continue;
    await k.import(decode(part.data));
    applied.push(part.label || k.label);
    restart ||= !!k.restart;
  }
  return { applied, restart };
}
