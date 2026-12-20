// Źródła klatek dla silnika.
//  * Podgląd: pula wyciszonych, ukrytych <video> (wiele na jedno medium, przydział z powinowactwem do klipu),
//    dokładne przewijanie (await 'seeked', zlewanie szybkich seeków – wygrywa ostatni), przy odtwarzaniu
//    natywne granie z prędkością klipu + korekta dryfu. Obrazy jako ImageBitmap.
//  * Eksport: mediabunny Input(BlobSource) + VideoSampleSink (WebCodecs VideoDecoder, prefer-hardware),
//    sekwencyjny iterator przy rosnących czasach, reset przy cofnięciu.
import { mediaRegistry } from '../core/media.js';
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { clipEnd, sourceTimeAt, speedAt } from '../core/model.js';

const SEEK_EPS = 1e-3;       // przesunięcie celu seeka, żeby nie trafić na granicę klatek
const MAX_PER_MEDIA = 4;
const MAX_VIDEOS = 16;

const mediaInfo = id => store.project.media.find(m => m.id === id);

// ───────────────────────────── obrazy ─────────────────────────────
const bitmaps = new Map(); // mediaId -> {promise, bitmap}
export function loadImage(mediaId) {
  let e = bitmaps.get(mediaId);
  if (!e) {
    const file = mediaRegistry.file(mediaId);
    if (!file) return Promise.resolve(null);
    e = { bitmap: null, promise: null };
    e.promise = createImageBitmap(file, { premultiplyAlpha: 'none' })
      .then(b => { e.bitmap = b; return b; })
      .catch(err => { console.warn('[engine] nie można zdekodować obrazu', mediaId, err); return null; });
    bitmaps.set(mediaId, e);
  }
  return e.promise;
}
// Synchroniczny dostęp (dla szablonów): obraz lub null (i start ładowania + przerysowanie po załadowaniu).
export function getImageSync(mediaId) {
  if (!mediaId) return null;
  const e = bitmaps.get(mediaId);
  if (e) return e.bitmap;
  loadImage(mediaId).then(b => { if (b) bus.emit('render:request'); });
  return null;
}

// ───────────────────────────── pula <video> ─────────────────────────────
let container = null;
function host() {
  if (!container) {
    container = document.createElement('div');
    container.setAttribute('aria-hidden', 'true');
    container.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;overflow:hidden;z-index:-1';
    document.body.appendChild(container);
  }
  return container;
}

const pool = new Map(); // mediaId -> [entry]
let gen = 0;            // numer bieżącej klatki renderu (blokuje elementy użyte w tej klatce)
let entrySeq = 0;

function createEntry(mediaId) {
  const url = mediaRegistry.previewUrl(mediaId); // proxy (lżejsza kopia), jeśli jest – tylko podgląd
  if (!url) return null;
  const v = document.createElement('video');
  v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = 'auto';
  v.disablePictureInPicture = true; v.disableRemotePlayback = true;
  v.style.cssText = 'width:2px;height:2px';
  v.src = url;
  host().appendChild(v);
  const entry = {
    id: ++entrySeq, mediaId, video: v, proxy: url !== mediaRegistry.url(mediaId), owner: null, usedGen: -1, lastUsed: performance.now(),
    target: null, issued: null, seeking: false, waiters: [], lastResync: 0,
    loaded: new Promise(res => {
      if (v.readyState >= 2) return res();
      const done = () => { v.removeEventListener('loadeddata', done); v.removeEventListener('error', done); res(); };
      v.addEventListener('loadeddata', done); v.addEventListener('error', done);
    }),
  };
  v.addEventListener('seeked', () => onSeeked(entry));
  v.addEventListener('error', () => { entry.seeking = false; flushWaiters(entry); });
  return entry;
}

function destroyEntry(e) {
  try { e.video.pause(); e.video.removeAttribute('src'); e.video.load(); e.video.remove(); } catch {}
  flushWaiters(e);
  const list = pool.get(e.mediaId); if (list) list.splice(list.indexOf(e), 1);
}

function totalVideos() { let n = 0; for (const l of pool.values()) n += l.length; return n; }

// Przydział elementu: najpierw ten, który już obsługuje klip; potem wolny (nieużyty w tej klatce) najbliższy celowi.
function acquire(mediaId, clipId, target) {
  let list = pool.get(mediaId);
  if (!list) pool.set(mediaId, list = []);
  let e = list.find(x => x.owner === clipId && x.usedGen !== gen);
  if (!e) {
    let best = null, bestD = Infinity;
    for (const x of list) {
      if (x.usedGen === gen) continue;
      const d = Math.abs((x.target ?? x.video.currentTime) - target) + (x.owner ? 0.001 : 0);
      if (d < bestD) { bestD = d; best = x; }
    }
    // Daleki seek na zajętym elemencie jest droższy niż nowy element (o ile mamy limit).
    if (best && bestD > 1 && list.length < MAX_PER_MEDIA) best = null;
    e = best;
    if (!e) {
      if (list.length >= MAX_PER_MEDIA) return null;
      if (totalVideos() >= MAX_VIDEOS) evictLRU();
      e = createEntry(mediaId);
      if (!e) return null;
      list.push(e);
    }
  }
  e.owner = clipId; e.usedGen = gen; e.lastUsed = performance.now();
  return e;
}

function evictLRU() {
  let old = null;
  for (const l of pool.values()) for (const e of l) if (e.usedGen !== gen && (!old || e.lastUsed < old.lastUsed)) old = e;
  if (old) destroyEntry(old);
}

function flushWaiters(e) { const w = e.waiters; e.waiters = []; for (const r of w) r(); }

function issueSeek(e, time) {
  e.issued = time; e.seeking = true;
  try { e.video.currentTime = time; } catch { e.seeking = false; flushWaiters(e); }
}
function onSeeked(e) {
  if (e.target != null && e.issued !== e.target) { issueSeek(e, e.target); return; } // zlewanie: tylko najnowszy cel
  e.seeking = false;
  flushWaiters(e);
}
// Seek z koalescencją. Promise rozwiązuje się, gdy element pokazuje NAJNOWSZY cel.
function seekTo(e, time) {
  e.target = time;
  const v = e.video;
  if (!e.seeking && Math.abs(v.currentTime - time) < 1e-4 && v.readyState >= 2) return Promise.resolve();
  const p = new Promise(res => e.waiters.push(res));
  if (!e.seeking) issueSeek(e, time);
  return p;
}

const frameOf = e => {
  const v = e.video;
  if (v.readyState < 2 || !v.videoWidth) return null;
  // Proxy ma mniej pikseli – podajemy rozmiar oryginału, żeby dopasowanie, transformacje i efekty
  // wyglądały identycznie jak przy pełnej rozdzielczości (kompozytor tylko skaluje teksturę).
  const m = e.proxy ? mediaInfo(e.mediaId) : null;
  if (m?.width && m?.height) return { image: v, width: m.width, height: m.height, key: 'v' + e.id, static: false, proxy: true };
  return { image: v, width: v.videoWidth, height: v.videoHeight, key: 'v' + e.id, static: false };
};

function clampSrc(mediaId, t) {
  const d = mediaInfo(mediaId)?.duration;
  const tt = Math.max(0, t);
  return d > 0 ? Math.min(tt, Math.max(0, d - 0.01)) : tt;
}

/**
 * Klatka podglądu.
 * @param {string} mediaId
 * @param {number} t czas w źródle (s)
 * @param {{clipId?:string, mode?:'seek'|'play'|'hold'|'preroll', speed?:number, fps?:number}} opts
 *   seek   – dokładnie (czeka na 'seeked', zlewa szybkie seeki); domyślnie
 *   play   – odtwarzanie: element gra natywnie, korekta dryfu > ~1.5 klatki, nie czeka
 *   hold   – podczas odtwarzania: element zatrzymany na klatce t (np. stopklatka w przejściu), nie czeka
 *   preroll– przygotuj element (seek, pauza) bez zwracania klatki
 * @returns {Promise<{image, width, height, key, static}|null>}
 */
export async function getPreviewFrame(mediaId, t, opts = {}) {
  const m = mediaInfo(mediaId);
  if (m?.kind === 'image') {
    const b = await loadImage(mediaId);
    return b ? { image: b, width: b.width, height: b.height, key: 'b' + mediaId, static: true } : null;
  }
  if (m && m.kind !== 'video') return null;
  const mode = opts.mode || 'seek';
  const target = clampSrc(mediaId, t) + SEEK_EPS;
  const e = acquire(mediaId, opts.clipId ?? mediaId, target);
  if (!e) return null;
  const v = e.video;
  const fps = opts.fps || 30, speed = Math.min(16, Math.max(0.0625, opts.speed || 1));

  if (mode === 'seek' || mode === 'preroll') {
    if (!v.paused) v.pause();
    if (mode === 'preroll') { if (Math.abs((e.target ?? v.currentTime) - target) > 0.5 / fps) seekTo(e, target); return null; }
    await e.loaded;
    await seekTo(e, target);
    // Jeśli w międzyczasie ktoś przestawił cel – oddajemy to co jest (render i tak zostanie odrzucony jako stary).
    return frameOf(e);
  }

  if (mode === 'hold') {
    if (!v.paused) v.pause();
    if (Math.abs((e.seeking ? e.target : v.currentTime) - target) > 0.5 / fps) seekTo(e, target);
    return frameOf(e);
  }

  // mode === 'play'
  const now = performance.now();
  if (v.paused || v.ended) {
    if (Math.abs(v.currentTime - target) > 1.5 / fps && !e.seeking) seekTo(e, target);
    v.playbackRate = speed;
    if (!v.ended || target < v.duration - 0.05) v.play().catch(() => {});
  } else if (!e.seeking) {
    const drift = v.currentTime - target; // >0: wideo przed zegarem
    if (Math.abs(drift) > 1.5 / fps) {
      if (Math.abs(drift) < 0.3) {
        v.playbackRate = Math.max(0.0625, speed * Math.min(1.25, Math.max(0.75, 1 - drift * 2)));
      } else if (now - e.lastResync > 300) {
        e.lastResync = now;
        // lekkie wyprzedzenie – seek trwa, a wideo dalej gra
        seekTo(e, clampSrc(mediaId, t + Math.min(0.1, 0.05 * speed)) + SEEK_EPS);
        v.playbackRate = speed;
      }
    } else if (v.playbackRate !== speed && Math.abs(drift) < 0.5 / fps) {
      v.playbackRate = speed;
    }
  }
  return frameOf(e);
}

// Początek / koniec klatki renderu (blokada elementów i pauza nieużywanych podczas odtwarzania).
export function beginFrame() { return ++gen; }
export function endFrame() {
  for (const l of pool.values()) for (const e of l) {
    if (e.usedGen !== gen && !e.video.paused) e.video.pause();
  }
}

/** Ustawia elementy <video> na start odtwarzania od t (seek + play aktywnych klipów, preroll nadchodzących). */
export async function prepareForPlayback(project, t) {
  beginFrame();
  const waits = [];
  for (const tr of project.tracks) {
    if (tr.kind !== 'video' || tr.hidden) continue;
    for (const c of tr.clips) {
      if (c.type !== 'media' || !c.mediaId || mediaInfo(c.mediaId)?.kind !== 'video') continue;
      const active = t >= c.start && t < clipEnd(c);
      const soon = c.start > t && c.start - t < 1.0;
      if (!active && !soon) continue;
      const src = sourceTimeAt(c, Math.max(0, t - c.start));
      const target = clampSrc(c.mediaId, src) + SEEK_EPS;
      const e = acquire(c.mediaId, c.id, target);
      if (!e) continue;
      e.video.pause();
      e.video.playbackRate = speedAt(c, Math.max(0, t - c.start));
      waits.push(e.loaded.then(() => seekTo(e, target)));
    }
  }
  await Promise.race([Promise.all(waits), new Promise(r => setTimeout(r, 1500))]);
  endFrame();
}

export function stopPlayback() {
  for (const l of pool.values()) for (const e of l) {
    if (!e.video.paused) e.video.pause();
    e.video.playbackRate = 1;
  }
}

/** Zwalnia elementy <video> dla mediów, których już nie ma w projekcie. */
export function pruneMedia(project) {
  const ids = new Set(project.media.map(m => m.id));
  for (const [id, l] of pool) if (!ids.has(id)) [...l].forEach(destroyEntry);
  for (const [id, b] of bitmaps) if (!ids.has(id)) { b.bitmap?.close?.(); bitmaps.delete(id); }
}

// ───────────────────────────── dokładne klatki (eksport) ─────────────────────────────
let MB = null;
async function mb() { return MB || (MB = await import('../../vendor/mediabunny.min.mjs')); }

const inputs = new Map();  // mediaId -> Promise<{input, track, hw}>
const streams = new Map(); // slotKey -> ExactStream
const MAX_STREAMS = 8;
const EXACT_EPS = 1e-3;

async function openInput(mediaId) {
  let p = inputs.get(mediaId);
  if (!p) {
    p = (async () => {
      const { Input, BlobSource, ALL_FORMATS } = await mb();
      const file = mediaRegistry.file(mediaId);
      if (!file) throw new Error('Brak pliku dla ' + mediaId);
      const input = new Input({ source: new BlobSource(file, { maxCacheSize: 64 * 2 ** 20 }), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error('Brak ścieżki wideo w ' + file.name);
      let hw = 'no-preference';
      try {
        const cfg = await track.getDecoderConfig();
        if (cfg && 'VideoDecoder' in globalThis) {
          const s = await VideoDecoder.isConfigSupported({ ...cfg, hardwareAcceleration: 'prefer-hardware' });
          if (s.supported) hw = 'prefer-hardware';
        }
      } catch {}
      const first = await track.getFirstTimestamp().catch(() => 0);
      return { input, track, hw, first };
    })();
    inputs.set(mediaId, p);
    p.catch(() => inputs.delete(mediaId));
  }
  return p;
}

class ExactStream {
  constructor(src) {
    this.src = src; this.sink = null; this.it = null; this.cur = null; this.next = null; this.done = false;
    this.lastUsed = 0; this.hw = src.hw;
  }
  async makeSink() {
    const { VideoSampleSink } = await mb();
    this.sink = new VideoSampleSink(this.src.track, { hardwareAcceleration: this.hw });
  }
  async restart(t) {
    this.cur?.close(); this.next?.close(); this.cur = this.next = null; this.done = false;
    try { await this.it?.return(); } catch {}
    if (!this.sink) await this.makeSink();
    this.it = this.sink.samples(t);
  }
  async pull() {
    if (this.next || this.done) return;
    const r = await this.it.next();
    if (r.done) this.done = true; else this.next = r.value;
  }
  async sampleAt(t) {
    const need = t + EXACT_EPS;
    if (!this.it || (this.cur && need < this.cur.timestamp) || (!this.cur && this.lastT != null && t < this.lastT) ||
        (this.cur && t - this.cur.timestamp > 2.5)) {
      await this.restart(t);
    }
    this.lastT = t;
    for (;;) {
      await this.pull();
      if (!this.next || this.next.timestamp > need) break;
      this.cur?.close(); this.cur = this.next; this.next = null;
    }
    if (!this.cur) { // t przed pierwszą klatką z iteratora – weź pierwszą dostępną
      const s = await this.sink.getSample(Math.max(t, this.src.first));
      if (s) { this.cur = s; } else if (this.next) { this.cur = this.next; this.next = null; }
    }
    return this.cur;
  }
  async frameAt(t) {
    try {
      return await this.sampleAt(t);
    } catch (err) {
      if (this.hw !== 'prefer-hardware') throw err;
      console.warn('[engine] dekoder sprzętowy zawiódł, przełączam na domyślny', err);
      this.hw = 'no-preference'; this.sink = null; this.it = null;
      return await this.sampleAt(t);
    }
  }
  dispose() {
    this.cur?.close(); this.next?.close(); this.cur = this.next = null;
    try { this.it?.return(); } catch {}
    this.it = null; this.sink = null;
  }
}

let useCounter = 0;
let idleTimer = 0;
/**
 * Dokładna klatka źródła w czasie t (s, czas źródła) – do eksportu.
 * Zwraca {image: VideoFrame, width, height, key, close()}; wywołujący MUSI wywołać close().
 * Dla obrazów zwraca ImageBitmap (close() to no-op).
 * @param {{slot?:string}} opts – osobny strumień dekodowania np. per klip (gdy to samo medium gra dwa razy naraz)
 */
export async function getExactFrame(mediaId, t, opts = {}) {
  const m = mediaInfo(mediaId);
  if (m?.kind === 'image') {
    const b = await loadImage(mediaId);
    return b ? { image: b, width: b.width, height: b.height, key: 'b' + mediaId, static: true, close() {} } : null;
  }
  if (m && m.kind !== 'video') return null;
  const key = mediaId + '|' + (opts.slot ?? '');
  let s = streams.get(key);
  if (!s) {
    const src = await openInput(mediaId);
    s = streams.get(key);
    if (!s) {
      if (streams.size >= MAX_STREAMS) {
        let old = null; for (const [k, x] of streams) if (!old || x.lastUsed < old[1].lastUsed) old = [k, x];
        old[1].dispose(); streams.delete(old[0]);
      }
      s = new ExactStream(src); streams.set(key, s);
    }
  }
  s.lastUsed = ++useCounter;
  clearTimeout(idleTimer); idleTimer = setTimeout(disposeExact, 15000); // auto-zwolnienie dekoderów po eksporcie
  // Serializacja dostępu do jednego strumienia.
  const run = (s.queue || Promise.resolve()).then(() => s.frameAt(clampSrc(mediaId, t)));
  s.queue = run.catch(() => {});
  const sample = await run;
  if (!sample) return null;
  const frame = sample.toVideoFrame();
  return {
    image: frame, width: frame.displayWidth, height: frame.displayHeight, key: 'x' + key, static: false,
    close() { try { frame.close(); } catch {} },
  };
}

/** Zwalnia dekodery i pliki eksportu. */
export function disposeExact() {
  clearTimeout(idleTimer);
  for (const s of streams.values()) s.dispose();
  streams.clear();
  for (const p of inputs.values()) p.then(x => x.input.dispose?.()).catch(() => {});
  inputs.clear();
}

/** Zwalnia elementy podglądu <video> pliku (np. po włączeniu/wyłączeniu proxy) – powstaną na nowo z właściwym adresem. */
export function forgetPreview(mediaId) {
  const l = pool.get(mediaId); if (l) [...l].forEach(destroyEntry);
}

/** Zapomina wszystko o pliku mediów (np. po podmianie na przekodowaną wersję). */
export function forgetMedia(mediaId) {
  const l = pool.get(mediaId); if (l) [...l].forEach(destroyEntry);
  const b = bitmaps.get(mediaId); if (b) { b.bitmap?.close?.(); bitmaps.delete(mediaId); }
  for (const [k, s] of streams) if (k.startsWith(mediaId)) { s.dispose(); streams.delete(k); }
  const p = inputs.get(mediaId); if (p) { p.then(x => x.input.dispose?.()).catch(() => {}); inputs.delete(mediaId); }
}
