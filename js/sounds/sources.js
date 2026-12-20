// Źródła darmowych dźwięków z licencjami pozwalającymi na użycie w filmach (także zarabiających):
// CC0, domena publiczna i CC BY (wymaga podania autora – Kadr składa tekst podziękowań do opisu filmu).
// Licencje „NC” (niekomercyjne), „ND” (bez zmian) i „SA” (na tej samej licencji) są pomijane.
//  • Wikimedia Commons – bez konta i bez klucza.
//  • Freesound – efekty dźwiękowe; potrzebny darmowy klucz API (konto na freesound.org), wpisywany w Kadr.

const KEY_FS = 'kadr.sounds.freesoundKey';
export const freesoundKey = { get: () => localStorage.getItem(KEY_FS) || '', set: v => v ? localStorage.setItem(KEY_FS, v.trim()) : localStorage.removeItem(KEY_FS) };

/** Pobranie z sieci: w aplikacji desktopowej przez proces główny, w przeglądarce bezpośrednio (CORS) albo przez serve.py (/remote). */
export async function remoteFetch(url, { signal } = {}) {
  const api = window.kadrDesktop;
  if (api?.fetchRemote) {
    const r = await api.fetchRemote(url);
    return new Blob([r.data], { type: r.type || '' });
  }
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.blob();
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    const res = await fetch('/remote?url=' + encodeURIComponent(url), { signal });
    if (!res.ok) throw new Error(res.status === 403 ? 'Serwis niedozwolony' : 'Brak połączenia z serwisem (' + res.status + ')');
    return await res.blob();
  }
}
const json = async (url, o) => JSON.parse(await (await remoteFetch(url, o)).text());

const strip = html => { const d = new DOMParser().parseFromString(String(html || ''), 'text/html'); return (d.body.textContent || '').replace(/\s+/g, ' ').trim(); };

/** Licencja z krótkiej nazwy (np. „CC BY 4.0”, „CC0”, „Public domain”) → {code, attribution} albo null, gdy nie pasuje do zasad. */
export function classifyLicense(short, url = '') {
  const s = String(short || '').trim(), u = String(url || '').toLowerCase();
  const low = s.toLowerCase();
  if (/(\bnc\b|non-?commercial|\bnd\b|no-?deriv|\bsa\b|share-?alike|gfdl|gpl|fair use|copyright)/i.test(low.replace(/-/g, ' ')) || /-(nc|nd|sa)\b|\/by-(nc|nd|sa)/.test(u)) return null;
  if (/^cc0|publicdomain\/zero/.test(low) || /publicdomain\/zero/.test(u)) return { code: 'CC0', attribution: false };
  if (/public domain|^pd\b|^pd-|publicdomain\/mark/.test(low) || /publicdomain\/mark/.test(u)) return { code: 'Domena publiczna', attribution: false };
  const m = /^cc[- ]by[- ]?(\d\.\d)?/i.exec(s) || /licenses\/by\/(\d\.\d)/.exec(u);
  if (m) return { code: `CC BY${m[1] ? ' ' + m[1] : ''}`, attribution: true };
  if (/^attribution$/i.test(s)) return { code: 'CC BY', attribution: true };
  return null;
}
const CC_URL = code => code === 'CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/' : code.startsWith('CC BY')
  ? `https://creativecommons.org/licenses/by/${code.split(' ')[2] || '4.0'}/` : null;

const EXT_MIME = { mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', webm: 'audio/webm' };
export const mimeFor = (ext, fallback) => EXT_MIME[String(ext).toLowerCase()] || (fallback?.startsWith('audio/') ? fallback : 'audio/mpeg');

// ───────── Wikimedia Commons ─────────
async function searchCommons(q, { page = 0, signal } = {}) {
  const limit = 40;
  const params = new URLSearchParams({
    action: 'query', format: 'json', origin: '*', generator: 'search', gsrnamespace: '6', gsrlimit: String(limit), gsroffset: String(page * limit),
    gsrsearch: `${q} filetype:audio`, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata|metadata', iimetadataversion: 'latest',
    iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|AttributionRequired|ObjectName|Credit|ImageDescription',
  });
  const r = await json('https://commons.wikimedia.org/w/api.php?' + params, { signal });
  const pages = Object.values(r?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const out = [];
  for (const p of pages) {
    const ii = p.imageinfo?.[0]; if (!ii) continue;
    const em = ii.extmetadata || {};
    const lic = classifyLicense(em.LicenseShortName?.value, em.LicenseUrl?.value);
    if (!lic) continue;
    const meta = Object.fromEntries((ii.metadata || []).map(x => [x.name, x.value]));
    const ext = (ii.url.split('.').pop() || 'ogg').toLowerCase();
    if (/^(mid|midi)$/.test(ext)) continue;
    out.push({
      id: 'commons:' + p.pageid, source: 'commons', sourceLabel: 'Wikimedia Commons',
      title: strip(em.ObjectName?.value) || p.title.replace(/^File:/, '').replace(/\.[^.]+$/, ''),
      author: strip(em.Artist?.value) || 'nieznany autor',
      license: { ...lic, url: em.LicenseUrl?.value || CC_URL(lic.code) },
      pageUrl: ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}`,
      fileUrl: ii.url, ext, mime: mimeFor(ext, ii.mime), size: ii.size,
      duration: +meta.length || +meta.playtime_seconds || null,
    });
  }
  return { items: out, more: !!r.continue };
}

// ───────── Freesound ─────────
async function searchFreesound(q, { page = 0, signal } = {}) {
  const key = freesoundKey.get();
  if (!key) throw Object.assign(new Error('Wpisz darmowy klucz API Freesound'), { needsKey: true });
  const params = new URLSearchParams({
    query: q, page: String(page + 1), page_size: '40', token: key,
    fields: 'id,name,username,license,previews,duration,url,tags',
    filter: 'license:("Creative Commons 0" OR "Attribution")',
  });
  const r = await json('https://freesound.org/apiv2/search/?' + params, { signal });
  if (r?.detail) throw new Error(String(r.detail));
  const out = [];
  for (const s of r?.results || []) {
    const lic = classifyLicense('', s.license) || (/zero/.test(s.license) ? { code: 'CC0', attribution: false } : null);
    if (!lic) continue;
    const url = s.previews?.['preview-hq-mp3']; if (!url) continue;
    out.push({
      id: 'freesound:' + s.id, source: 'freesound', sourceLabel: 'Freesound',
      title: String(s.name || '').replace(/\.[a-z0-9]{2,4}$/i, ''), author: s.username || 'nieznany autor',
      license: { ...lic, url: s.license || CC_URL(lic.code) }, pageUrl: s.url || `https://freesound.org/s/${s.id}/`,
      fileUrl: url, ext: 'mp3', mime: 'audio/mpeg', duration: s.duration || null, tags: s.tags?.slice(0, 6),
    });
  }
  return { items: out, more: !!r.next };
}

export const SOURCES = {
  commons: { id: 'commons', label: 'Wikimedia Commons', search: searchCommons,
    quick: ['Kevin MacLeod', 'ambient', 'piano', 'epic', 'jazz', 'guitar', 'whoosh', 'applause'],
    note: 'Muzyka i dźwięki z Wikimedia Commons – bez konta. Pokazujemy tylko CC0, domenę publiczną i CC BY.' },
  freesound: { id: 'freesound', label: 'Freesound', search: searchFreesound, needsKey: true,
    quick: ['whoosh', 'click', 'pop', 'swoosh', 'impact', 'notification', 'typing', 'crowd'],
    note: 'Efekty dźwiękowe z Freesound (podgląd MP3). Pokazujemy tylko CC0 i CC BY.' },
};

/** Tekst podziękowań (do opisu filmu) dla mediów z licencją wymagającą lub zalecającą podanie autora. */
export function creditsText(media, { all = false } = {}) {
  const lines = [];
  for (const m of media) {
    const L = m.license; if (!L || (!all && !L.attribution)) continue;
    lines.push(`„${L.title || m.name}” – ${L.author || 'nieznany autor'} (${L.source || 'źródło nieznane'}), licencja ${L.code}${L.url ? ' ' + L.url : ''}${L.pageUrl ? '\n  ' + L.pageUrl : ''}`);
  }
  return lines.length ? 'Muzyka i dźwięki:\n' + lines.map(l => '• ' + l).join('\n') : '';
}
