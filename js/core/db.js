// Wspólna baza IndexedDB „kadr”. Jedno miejsce na wersję bazy i listę magazynów.
//  kv       – ustawienia (np. ostatni projekt)
//  files    – pliki mediów (klucz = media.id, wspólne dla projektów)
//  projects – biblioteka projektów {id, name, savedAt, …, project}
//  proxies  – lekkie kopie mediów do płynnego podglądu (klucz = media.id) {file, width, height, createdAt, sourceSize}
//  luts     – LUT-y kolorów użytkownika (klucz = id) {id, name, size, data:Float32Array, addedAt}
//  versions – historia wersji projektów (klucz = `${projectId}:${at}`) {projectId, at, label, auto, …, project}
const DB_NAME = 'kadr';
const DB_VERSION = 4;
export const STORES = ['kv', 'files', 'projects', 'proxies', 'versions', 'luts'];

let dbP;
export function db() {
  dbP ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const n of STORES) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbP = null; rej(r.error); };
    r.onblocked = () => console.warn('[Kadr] baza zablokowana przez inną kartę – zamknij pozostałe okna Kadr');
  });
  return dbP;
}

/** Jedna transakcja na magazynie: idb('files', 'readonly', s => s.get(id)) → wynik żądania. */
export async function idb(storeName, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(storeName, mode); const s = tx.objectStore(storeName);
    const req = fn(s); tx.oncomplete = () => res(req?.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  });
}
