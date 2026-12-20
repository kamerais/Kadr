// Kadr – mikser audio (moduł E).
// Jeden graf Web Audio budowany tą samą funkcją dla podglądu (AudioContext) i eksportu (OfflineAudioContext),
// więc to, co słychać w podglądzie, jest dokładnie tym, co trafia do pliku.
//
// Klip: AudioBufferSourceNode → fade (GainNode) → poziom (GainNode, gainDb + keyframe'y) → EQ 3-pasmowy
//       → [kompresor głosu + make-up] → StereoPanner → szyna ścieżki (mute) → sesja → master → limiter → analizatory → wyjście.
import { bus } from '../core/bus.js';
import { store } from '../core/store.js';
import { mediaRegistry } from '../core/media.js';
import { clipEnd, projectDuration, valueAt, sourceTimeAt, speedAt, hasSpeedRamp } from '../core/model.js';
import { duckEnvelope, duckSig, scheduleDuck, trackRole } from './ducking.js';
import { getDenoised, ensureDenoised, forgetDenoised } from './denoise.js';
import { flattenCompoundAudio } from '../core/compound.js';

const DEFAULT_SR = 48000;
const LEAD = 0.06;          // s wyprzedzenia przy planowaniu startu (żeby nie uciąć pierwszej próbki)
const XFADE = 0.03;         // s krzyżowego wyciszenia przy przeplanowaniu
const KF_STEP = 1 / 50;     // rozdzielczość próbkowania keyframe'ów audio

// ───────────────────────────── dekodowanie ─────────────────────────────
const buffers = new Map();   // mediaId -> AudioBuffer | null (null = brak dźwięku / błąd)
const pending = new Map();   // mediaId -> Promise<AudioBuffer|null>
let decodeCtx = null;

const dbToGain = db => (db <= -60 ? 0 : Math.pow(10, db / 20));
const gainToDb = g => (g > 1e-6 ? 20 * Math.log10(g) : -Infinity);
const projectSR = () => store.project?.sampleRate || DEFAULT_SR;

function getDecodeCtx() {
  const sr = projectSR();
  if (!decodeCtx || decodeCtx.sampleRate !== sr) decodeCtx = new OfflineAudioContext(2, 1, sr);
  return decodeCtx;
}

function mediaById(id) { return store.project.media.find(m => m.id === id); }
function mediaHasAudio(m) { return !!m && m.kind !== 'image' && m.hasAudio !== false; }

const WHOLE_FILE_LIMIT = 1.5 * 2 ** 30; // decodeAudioData wymaga całego pliku w pamięci
let MB = null;
const mb = () => MB || (MB = import('../../vendor/mediabunny.min.mjs'));

/** Wartość kanału wyjściowego (0 = L, 1 = R) z układu wielokanałowego (L R C LFE Ls Rs …). */
function downmixWeights(n) {
  if (n <= 2) return null;
  const k = Math.SQRT1_2;
  const L = new Float32Array(n), R = new Float32Array(n);
  L[0] = 1; R[1] = 1;
  if (n >= 3) { L[2] = k; R[2] = k; }
  if (n >= 6) { L[4] = k; R[5] = k; } else if (n === 5) { L[3] = k; R[4] = k; } else if (n === 4) { L[2] = 1; L[3] = 0; R[2] = 0; R[3] = 1; }
  return [L, R];
}

/** Dekoduje pierwszą ścieżkę audio pliku przez mediabunny do jednego AudioBuffer (max. 2 kanały). */
async function decodeWithMediabunny(file) {
  const { Input, BlobSource, ALL_FORMATS, AudioBufferSink } = await mb();
  const input = new Input({ source: new BlobSource(file, { maxCacheSize: 32 * 2 ** 20 }), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    if (!(await track.canDecode())) throw new Error(`kodek ${track.codec || '?'} nie jest obsługiwany przez dekoder`);
    const sr = track.sampleRate, srcCh = track.numberOfChannels || 2;
    const outCh = Math.min(2, srcCh);
    const end = await track.computeDuration();
    if (!(end > 0)) return null;
    const length = Math.ceil(end * sr) + 1;
    const out = new AudioBuffer({ length, numberOfChannels: outCh, sampleRate: sr });
    const dst = [...Array(outCh)].map((_, c) => out.getChannelData(c));
    const sink = new AudioBufferSink(track);
    let written = 0;
    for await (const { buffer, timestamp } of sink.buffers()) {
      let at = Math.round(timestamp * sr), skip = 0;
      if (at < 0) { skip = -at; at = 0; }
      const n = Math.min(buffer.length - skip, length - at);
      if (n <= 0) continue;
      const ch = buffer.numberOfChannels, w = downmixWeights(ch);
      if (!w) {
        for (let c = 0; c < outCh; c++) dst[c].set(buffer.getChannelData(Math.min(c, ch - 1)).subarray(skip, skip + n), at);
      } else {
        for (let i = 0; i < ch; i++) {
          const src = buffer.getChannelData(i);
          for (let c = 0; c < 2; c++) {
            const g = w[c][i]; if (!g) continue;
            const d = dst[c];
            for (let k = 0; k < n; k++) d[at + k] += src[skip + k] * g;
          }
        }
      }
      written += n;
    }
    if (!written) throw new Error('dekoder nie zwrócił żadnych próbek');
    return out;
  } finally { input.dispose?.(); }
}

/** Dekoduje dźwięk pliku raz (cache po mediaId). Zwraca AudioBuffer albo null. */
export function decodeMedia(mediaId) {
  if (buffers.has(mediaId)) return Promise.resolve(buffers.get(mediaId));
  if (pending.has(mediaId)) return pending.get(mediaId);
  const file = mediaRegistry.file(mediaId);
  const m = mediaById(mediaId);
  if (!file || (m && !mediaHasAudio(m))) return Promise.resolve(null);
  const p = (async () => {
    let buf = null;
    // 1) mediabunny + WebCodecs: czyta plik kawałkami (duże nagrania, MOV/MKV, PCM z kamer/OBS),
    //    czasy próbek bezwzględne – tak samo jak klatki obrazu w frameSource.
    try { buf = await decodeWithMediabunny(file); } catch (e) { console.warn('[mixer] mediabunny nie odczytał dźwięku', mediaId, e?.message || e); }
    // 2) zapas: decodeAudioData całego pliku (tylko gdy plik zmieści się w pamięci).
    if (!buf && file.size < WHOLE_FILE_LIMIT) {
      try { buf = await getDecodeCtx().decodeAudioData(await file.arrayBuffer()); }
      catch (e) { console.warn('[mixer] decodeAudioData nie odczytał dźwięku', mediaId, e?.message || e); }
    }
    pending.delete(mediaId);
    buffers.set(mediaId, buf);
    if (buf) bus.emit('audio:decoded', { mediaId });
    else bus.emit('audio:decode-failed', { mediaId });
    return buf;
  })();
  pending.set(mediaId, p);
  return p;
}
/** Zdekodowany bufor, jeśli już gotowy (bez czekania). */
export function getAudioBuffer(mediaId) { return buffers.get(mediaId) || null; }

function decodeAllKnown() {
  for (const m of store.project.media) if (mediaHasAudio(m) && mediaRegistry.file(m.id)) decodeMedia(m.id);
}

// ───────────────────────────── budowa grafu ─────────────────────────────
/** Lista klipów z dźwiękiem: [{track, clip}] (pomija szablony, obrazy, media bez dźwięku). */
function audibleClips(project) {
  const out = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      // klip zagnieżdżony: jego ścieżki audio/wideo przeliczone na czas osi (gra przez szynę ścieżki zewnętrznej)
      if (clip.type === 'compound') { out.push(...flattenCompoundAudio(project, track, clip, isAudible)); continue; }
      if (isAudible(track, clip, project)) out.push({ track, clip });
    }
  }
  return out;
}
function isAudible(track, clip, project) {
  if (clip.type !== 'media' || !clip.mediaId) return false;
  const m = project.media.find(x => x.id === clip.mediaId);
  if (!mediaHasAudio(m)) return false;
  // dźwięk tego obrazu leży osobno na ścieżce audio (połączony klip) – nie graj go drugi raz
  return !(track.kind === 'video' && clip.audio?.detached);
}

function makeMaster(ctx) {
  const master = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5; limiter.knee.value = 0; limiter.ratio.value = 20;
  limiter.attack.value = 0.001; limiter.release.value = 0.08;
  master.connect(limiter);
  return { master, limiter };
}

/** Ustawia/aktualizuje parametry węzłów klipu (bez przeplanowania). */
function applyClipParams(nodes, clip, track, ctx, smooth) {
  const a = clip.audio || {};
  const set = (param, v) => {
    if (smooth) param.setTargetAtTime(v, ctx.currentTime, 0.015);
    else param.value = v;
  };
  if (!clip.keyframes?.['audio.gainDb']?.length) set(nodes.level.gain, a.mute ? 0 : dbToGain(a.gainDb ?? 0));
  if (!clip.keyframes?.['audio.pan']?.length) set(nodes.pan.pan, Math.max(-1, Math.min(1, a.pan ?? 0)));
  set(nodes.low.gain, a.eq?.low ?? 0);
  set(nodes.mid.gain, a.eq?.mid ?? 0);
  set(nodes.high.gain, a.eq?.high ?? 0);
  set(nodes.trackGain.gain, trackLevel(track));
}

/**
 * Buduje i planuje graf dla przedziału projektu [fromT, toT) w kontekście ctx.
 * Czas projektu fromT odpowiada czasowi kontekstu ctxStart.
 * Zwraca {sources, clipNodes: Map(clipId → nodes), trackBuses: Map(trackId → GainNode)}.
 */
/** Poziom szyny ścieżki: wyciszenie, solo (track.solo na dowolnej ścieżce) i głośność ścieżki track.gainDb. */
function trackLevel(track) {
  if (track.muted) return 0;
  if (soloActive && !track.solo) return 0;
  return dbToGain(track.gainDb ?? 0);
}
let soloActive = false;
const updateSolo = project => { soloActive = project.tracks.some(t => t.solo); };

/** Bufor do odtworzenia klipu: odszumiony, gdy włączono odszumianie i jest gotowy (inaczej oryginał + start liczenia). */
function clipBuffer(clip) {
  const buf = buffers.get(clip.mediaId);
  const dn = clip.audio?.denoise;
  if (!buf || !dn?.enabled) return buf;
  const s = dn.strength ?? 0.6;
  const d = getDenoised(clip.mediaId, s);
  if (d) return d;
  ensureDenoised(clip.mediaId, s, buf);
  return buf;
}
const getBuf = id => buffers.get(id) || null;
// ───────────── szyna ścieżki: głośność/mute/solo → EQ ścieżki → kompresor → panorama → [mierniki] ─────────────
// track.eq = {on, hpf (Hz, 0 = wył.), low, lowFreq, mid, midFreq, midQ, high, highFreq} (dB / Hz)
// track.comp = {on, threshold (dB), ratio, attack (s), release (s), makeup (dB)} · track.pan (-1…1)
export const TRACK_EQ_DEFAULT = () => ({ on: true, hpf: 0, low: 0, lowFreq: 120, mid: 0, midFreq: 1200, midQ: 1, high: 0, highFreq: 8000 });
export const TRACK_COMP_DEFAULT = () => ({ on: false, threshold: -20, ratio: 3, attack: 0.01, release: 0.2, makeup: 0 });
export const trackEq = track => ({ ...TRACK_EQ_DEFAULT(), ...(track.eq || {}) });
export const trackComp = track => ({ ...TRACK_COMP_DEFAULT(), ...(track.comp || {}) });

function makeTrackBus(ctx, track, dest, meters) {
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.Q.value = Math.SQRT1_2;
  const low = ctx.createBiquadFilter(); low.type = 'lowshelf';
  const mid = ctx.createBiquadFilter(); mid.type = 'peaking';
  const high = ctx.createBiquadFilter(); high.type = 'highshelf';
  // Kompresor jest zawsze w torze (wyłączony = stosunek 1:1), żeby opóźnienie lookahead było jednakowe na każdej ścieżce.
  const comp = ctx.createDynamicsCompressor();
  const makeup = ctx.createGain();
  const pan = ctx.createStereoPanner();
  input.connect(hp); hp.connect(low); low.connect(mid); mid.connect(high); high.connect(comp); comp.connect(makeup); makeup.connect(pan); pan.connect(dest);
  input.chain = { hp, low, mid, high, comp, makeup, pan };
  if (meters) {
    const split = ctx.createChannelSplitter(2);
    const al = ctx.createAnalyser(), ar = ctx.createAnalyser();
    al.fftSize = ar.fftSize = 1024;
    pan.connect(split); split.connect(al, 0); split.connect(ar, 1);
    input.chain.analysers = [al, ar];
  }
  input.gain.value = trackLevel(track);
  applyTrackParams(input, track, ctx, false);
  return input;
}

/** Parametry szyny ścieżki (EQ, kompresor, panorama) – bez przeplanowania. */
function applyTrackParams(bus_, track, ctx, smooth) {
  const ch = bus_?.chain; if (!ch) return;
  const set = (param, v) => { if (smooth) param.setTargetAtTime(v, ctx.currentTime, 0.015); else param.value = v; };
  const eq = trackEq(track), c = trackComp(track);
  const on = eq.on !== false;
  set(ch.hp.frequency, on && eq.hpf > 0 ? eq.hpf : 10);
  set(ch.low.frequency, eq.lowFreq); set(ch.low.gain, on ? eq.low : 0);
  set(ch.mid.frequency, eq.midFreq); set(ch.mid.Q, eq.midQ); set(ch.mid.gain, on ? eq.mid : 0);
  set(ch.high.frequency, eq.highFreq); set(ch.high.gain, on ? eq.high : 0);
  if (c.on) {
    set(ch.comp.threshold, c.threshold); set(ch.comp.ratio, Math.max(1, c.ratio)); set(ch.comp.knee, 6);
    set(ch.comp.attack, c.attack); set(ch.comp.release, c.release); set(ch.makeup.gain, dbToGain(c.makeup));
  } else {
    set(ch.comp.threshold, 0); set(ch.comp.ratio, 1); set(ch.comp.knee, 0); set(ch.makeup.gain, 1);
  }
  set(ch.pan.pan, Math.max(-1, Math.min(1, track.pan ?? 0)));
}

/** Krzywa EQ ścieżki (dB) dla częstotliwości freqs (Hz) – do rysowania w mikserze. */
let eqCtx = null;
export function trackEqResponse(track, freqs) {
  eqCtx ||= new OfflineAudioContext(1, 128, 48000);
  const tmp = makeTrackBus(eqCtx, { ...track, muted: false, solo: false }, eqCtx.destination, false);
  const out = new Float32Array(freqs.length).fill(0), mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
  for (const k of ['hp', 'low', 'mid', 'high']) {
    tmp.chain[k].getFrequencyResponse(freqs, mag, ph);
    for (let i = 0; i < freqs.length; i++) out[i] += 20 * Math.log10(Math.max(1e-6, mag[i]));
  }
  try { tmp.disconnect(); } catch { /* ignore */ }
  return out;
}

export function buildGraph(ctx, project, fromT, toT, ctxStart, dest, { meters = false } = {}) {
  const sources = [];
  const clipNodes = new Map();
  const trackBuses = new Map();
  updateSolo(project);
  const duck = duckEnvelope(project, getBuf);
  for (const { track, clip } of audibleClips(project)) {
    const buf = clipBuffer(clip);
    if (!buf) continue;
    const cs = clip.start, ce = clipEnd(clip), ramp = hasSpeedRamp(clip);
    const segStart = Math.max(fromT, cs), segEnd = Math.min(toT, ce);
    if (segEnd - segStart <= 1e-4) continue;
    const offset = sourceTimeAt(clip, segStart - cs);
    if (offset >= buf.duration) continue;
    const srcDur = Math.min(sourceTimeAt(clip, segEnd - cs) - offset, buf.duration - offset);
    const when = ctxStart + (segStart - fromT);

    let bus_ = trackBuses.get(track.id);
    if (!bus_) { bus_ = makeTrackBus(ctx, track, dest, meters); trackBuses.set(track.id, bus_); }

    const src = ctx.createBufferSource();
    src.buffer = buf; src.playbackRate.value = speedAt(clip, segStart - cs);
    if (ramp) {
      // Rampa prędkości: automatyka playbackRate – pozycja w buforze sama „całkuje” prędkość.
      const n = Math.max(2, Math.ceil((segEnd - segStart) / KF_STEP) + 1), curve = new Float32Array(n);
      for (let i = 0; i < n; i++) curve[i] = speedAt(clip, segStart - cs + (segEnd - segStart) * i / (n - 1));
      try { src.playbackRate.setValueCurveAtTime(curve, Math.max(when, ctx.currentTime), segEnd - segStart); } catch { /* zbyt krótki odcinek */ }
    }
    const fade = ctx.createGain();
    const level = ctx.createGain();
    const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 200;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1500; mid.Q.value = 0.9;
    const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 6000;
    const pan = ctx.createStereoPanner();
    src.connect(fade); fade.connect(level); level.connect(low); low.connect(mid); mid.connect(high);
    let tail = high;
    const a = clip.audio || {};
    if (a.compressor) {
      // Preset "głos": wyrównanie dynamiki mowy + make-up gain.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -26; comp.knee.value = 10; comp.ratio.value = 4;
      comp.attack.value = 0.005; comp.release.value = 0.18;
      const makeup = ctx.createGain(); makeup.gain.value = dbToGain(6);
      tail.connect(comp); comp.connect(makeup); tail = makeup;
    }
    // Ściszanie pod mową (ducking) – tylko klipy ścieżek „Muzyka”.
    let duckNode = null;
    if (duck && trackRole(project, track) === 'music') {
      duckNode = ctx.createGain();
      tail.connect(duckNode); tail = duckNode;
    }
    tail.connect(pan); pan.connect(bus_);

    const nodes = { src, fade, level, low, mid, high, pan, duck: duckNode, trackGain: bus_ };
    applyClipParams(nodes, clip, track, ctx, false);

    // Obwiednia fade in/out (czas projektu → czas kontekstu).
    const fi = Math.max(0, Math.min(a.fadeIn || 0, clip.duration));
    const fo = Math.max(0, Math.min(a.fadeOut || 0, clip.duration));
    const env = tt => {
      let g = 1;
      if (fi > 0 && tt < cs + fi) g = Math.min(g, Math.max(0, (tt - cs) / fi));
      if (fo > 0 && tt > ce - fo) g = Math.min(g, Math.max(0, (ce - tt) / fo));
      return g;
    };
    const toCtx = tt => ctxStart + (tt - fromT);
    fade.gain.setValueAtTime(env(segStart), when);
    const pts = [];
    if (fi > 0) pts.push(cs + fi);
    if (fo > 0) pts.push(ce - fo, ce);
    for (const p of pts.sort((x, y) => x - y)) if (p > segStart && p <= segEnd + 1e-6) fade.gain.linearRampToValueAtTime(env(p), toCtx(p));

    // Keyframe'y audio.gainDb / audio.pan (próbkowane).
    const kfAuto = (path, param, map) => {
      const kf = clip.keyframes?.[path];
      if (!kf?.length) return;
      if (a.mute && path === 'audio.gainDb') { param.value = 0; return; }
      param.setValueAtTime(map(valueAt(clip, path, segStart - cs)), when);
      for (let tt = segStart + KF_STEP; tt < segEnd; tt += KF_STEP) param.linearRampToValueAtTime(map(valueAt(clip, path, tt - cs)), toCtx(tt));
    };
    kfAuto('audio.gainDb', level.gain, dbToGain);
    kfAuto('audio.pan', pan.pan, v => Math.max(-1, Math.min(1, v)));
    if (duckNode) scheduleDuck(duckNode.gain, duck, segStart, segEnd, toCtx);

    if (meters) {
      const split = ctx.createChannelSplitter(2);
      const al = ctx.createAnalyser(), ar = ctx.createAnalyser();
      al.fftSize = ar.fftSize = 1024;
      pan.connect(split); split.connect(al, 0); split.connect(ar, 1);
      nodes.analysers = [al, ar];
    }

    src.start(Math.max(when, ctx.currentTime), offset, srcDur);
    sources.push(src);
    clipNodes.set(clip.id, nodes);
  }
  return { sources, clipNodes, trackBuses };
}

// ───────────────────────────── kontekst czasu rzeczywistego ─────────────────────────────
let ctx = null, masterChain = null, analysers = null;
let session = null;          // {out: GainNode, sources, clipNodes, trackBuses, startT, ctxStart, sig}
let running = false;
let startT = 0, ctxStart = 0, perfStart = 0, lastT = 0;
let useAudioClock = false;
let lastNow = 0;

function ensureCtx() {
  if (ctx) return ctx;
  try { ctx = new AudioContext({ sampleRate: projectSR(), latencyHint: 'playback' }); }
  catch { ctx = new AudioContext({ latencyHint: 'playback' }); }
  const { master, limiter } = makeMaster(ctx);
  const split = ctx.createChannelSplitter(2);
  const al = ctx.createAnalyser(), ar = ctx.createAnalyser();
  al.fftSize = ar.fftSize = 2048;
  limiter.connect(ctx.destination);
  limiter.connect(split); split.connect(al, 0); split.connect(ar, 1);
  masterChain = { master, limiter };
  analysers = [al, ar];
  ctx.addEventListener('statechange', () => {
    // Kontekst ruszył dopiero teraz (np. po geście użytkownika) – przełącz na zegar audio bez skoku.
    if (running && ctx.state === 'running' && !useAudioClock) startSession(mixer.now());
  });
  return ctx;
}

// Sygnatura "struktury" planowania – jeśli się zmieni, trzeba przeplanować źródła.
function timingSig(project) {
  const parts = [];
  for (const { track, clip } of audibleClips(project)) {
    const a = clip.audio || {};
    parts.push([track.id, clip.id, clip.mediaId, clip.start, clip.in, clip.duration, clip.speed, a.fadeIn, a.fadeOut, !!a.compressor,
      JSON.stringify(clip.keyframes?.['audio.gainDb'] || null), JSON.stringify(clip.keyframes?.['audio.pan'] || null), JSON.stringify(clip.keyframes?.speed || null),
      buffers.get(clip.mediaId) ? 1 : 0, a.denoise?.enabled ? (clipBuffer(clip) === buffers.get(clip.mediaId) ? 'o' : 'd') + (a.denoise.strength ?? 0.6) : '', track.duckRole || ''].join(':'));
  }
  parts.push('duck=' + duckSig(project, getBuf));
  return parts.join('|');
}

function stopSession(fade = true) {
  if (!session) return;
  const s = session; session = null;
  const t0 = ctx.currentTime;
  try {
    if (fade) { s.out.gain.setValueAtTime(s.out.gain.value, t0); s.out.gain.linearRampToValueAtTime(0, t0 + XFADE); }
    for (const src of s.sources) { try { src.stop(fade ? t0 + XFADE + 0.01 : 0); } catch { /* już zatrzymany */ } }
  } catch { /* ignore */ }
  setTimeout(() => { try { s.out.disconnect(); } catch { /* ignore */ } }, (XFADE + 0.1) * 1000);
}

function startSession(fromT) {
  ensureCtx();
  stopSession(true);
  const project = store.project;
  const now = performance.now();
  useAudioClock = ctx.state === 'running';
  startT = fromT;
  ctxStart = ctx.currentTime + LEAD;
  perfStart = now + LEAD * 1000;
  lastNow = fromT;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, ctx.currentTime);
  out.gain.linearRampToValueAtTime(1, ctxStart + 0.005);
  out.connect(masterChain.master);
  const end = Math.max(projectDuration(project), fromT) + 0.5;
  const g = buildGraph(ctx, project, fromT, end, ctxStart, out, { meters: true });
  session = { out, ...g, sig: timingSig(project) };
  // Doczytaj brakujące bufory; po zdekodowaniu przeplanuj.
  for (const { clip } of audibleClips(project)) {
    if (!buffers.has(clip.mediaId)) decodeMedia(clip.mediaId);
  }
}

// Zegar kontekstu w czasie "tego, co właśnie słychać" (uwzględnia opóźnienie wyjścia).
function audibleCtxTime() {
  if (typeof ctx.getOutputTimestamp === 'function') {
    const ts = ctx.getOutputTimestamp();
    if (ts.contextTime > 0 && ts.performanceTime > 0) {
      return ts.contextTime + Math.max(0, performance.now() - ts.performanceTime) / 1000;
    }
  }
  return ctx.currentTime - (ctx.outputLatency || 0) - (ctx.baseLatency || 0);
}

export const mixer = {
  /** Czas projektu (s) zsynchronizowany z tym, co słychać. */
  now() {
    if (!running) return lastT;
    let t;
    if (useAudioClock && ctx && ctx.state === 'running') t = startT + Math.max(0, audibleCtxTime() - ctxStart);
    else t = startT + Math.max(0, performance.now() - perfStart) / 1000;
    if (t < lastNow && lastNow - t < 0.05) t = lastNow; // monotoniczność przy drobnych drganiach zegara
    lastNow = t;
    return t;
  },
  isRunning() { return running; },
  /** Start odtwarzania od czasu projektu fromT. Można wołać ponownie (np. seek w trakcie odtwarzania). */
  play(fromT = store.playhead) {
    ensureCtx();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    running = true;
    startSession(Math.max(0, fromT));
  },
  stop() {
    if (running) lastT = this.now();
    running = false;
    if (ctx) stopSession(true);
  },
  /** Poziomy w dBFS: {l, r} = szczyt, {lRms, rRms} = RMS. clipId – poziom pojedynczego klipu (w trakcie odtwarzania). */
  getLevels(clipId) {
    const silent = { l: -Infinity, r: -Infinity, lRms: -Infinity, rRms: -Infinity };
    if (!ctx || !running) return silent;
    const an = clipId ? session?.clipNodes.get(clipId)?.analysers : analysers;
    if (!an) return silent;
    return readAnalysers(an);
  },
  /** Poziomy szyny ścieżki (po EQ, kompresorze i panoramie) + redukcja kompresora w dB (gr ≤ 0). */
  getTrackLevels(trackId) {
    const silent = { l: -Infinity, r: -Infinity, lRms: -Infinity, rRms: -Infinity, gr: 0 };
    if (!ctx || !running) return silent;
    const ch = session?.trackBuses.get(trackId)?.chain;
    if (!ch?.analysers) return silent;
    return { ...readAnalysers(ch.analysers), gr: Math.min(0, ch.comp.reduction || 0) };
  },
  /** Miks offline przedziału [from, to) projektu → stereo AudioBuffer @ project.sampleRate. */
  async renderOffline(from = 0, to = null, project = store.project) {
    if (to == null) to = projectDuration(project);
    const sr = project.sampleRate || DEFAULT_SR;
    await Promise.all(audibleClips(project).map(({ clip }) => decodeMedia(clip.mediaId)));
    // eksport czeka na odszumione wersje (podgląd w tym czasie gra oryginał)
    await Promise.all(audibleClips(project).filter(({ clip }) => clip.audio?.denoise?.enabled && buffers.get(clip.mediaId) && clip.start < to && clipEnd(clip) > from)
      .map(({ clip }) => ensureDenoised(clip.mediaId, clip.audio.denoise.strength ?? 0.6, buffers.get(clip.mediaId))));
    const length = Math.max(1, Math.ceil((to - from) * sr));
    const off = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: sr });
    const { master, limiter } = makeMaster(off);
    limiter.connect(off.destination);
    buildGraph(off, project, from, to, 0, master);
    updateSolo(store.project); // migawka z kolejki nie zmienia stanu solo podglądu
    return off.startRendering();
  },
  /** Czy projekt zawiera słyszalne klipy w przedziale. */
  hasAudio(from = 0, to = Infinity, project = store.project) {
    updateSolo(project);
    const r = audibleClips(project).some(({ clip, track }) => trackLevel(track) > 0 && !clip.audio?.mute && clip.start < to && clipEnd(clip) > from);
    updateSolo(store.project);
    return r;
  },
  get context() { return ctx; },
};
let levelBuf = new Float32Array(0);
function readAnalysers(an) {
  const res = {};
  an.forEach((a, i) => {
    const data = levelBuf.length === a.fftSize ? levelBuf : (levelBuf = new Float32Array(a.fftSize));
    a.getFloatTimeDomainData(data);
    let pk = 0, sum = 0;
    for (let k = 0; k < data.length; k++) { const v = data[k], av = v < 0 ? -v : v; if (av > pk) pk = av; sum += v * v; }
    res[i ? 'r' : 'l'] = gainToDb(pk);
    res[i ? 'rRms' : 'lRms'] = gainToDb(Math.sqrt(sum / data.length));
  });
  return res;
}

function onProjectChanged({ reason } = {}) {
  if (reason === 'load' || reason === 'import') decodeAllKnown();
  if (!running || !session) return;
  const project = store.project;
  updateSolo(project);
  const sig = timingSig(project);
  if (sig === session.sig) {
    // Tylko parametry (gain/pan/EQ/mute) – aktualizacja na żywo bez przerwy w dźwięku.
    for (const { track, clip } of audibleClips(project)) {
      const n = session.clipNodes.get(clip.id);
      if (n) { n.trackGain = session.trackBuses.get(track.id) || n.trackGain; applyClipParams(n, clip, track, ctx, true); }
    }
    for (const track of project.tracks) { const b = session.trackBuses.get(track.id); if (b) applyTrackParams(b, track, ctx, true); }
    return;
  }
  // Zmieniła się struktura (cięcie, przesunięcie, fade, kompresor…) – płynne przeplanowanie od bieżącego czasu.
  if (reason === 'live') { scheduleRestart(); return; }
  startSession(mixer.now());
}
let restartTimer = 0;
function scheduleRestart() {
  // Przy przeciąganiu suwaka fade'u nie przeplanowuj 60× na sekundę.
  if (restartTimer) return;
  restartTimer = setTimeout(() => { restartTimer = 0; if (running) startSession(mixer.now()); }, 120);
}

let inited = false;
/** Inicjalizacja (bez tworzenia AudioContext – powstaje leniwie przy pierwszym play()). */
export async function initMixer() {
  if (inited) return mixer;
  inited = true;
  bus.on('media:added', ({ media }) => { if (mediaHasAudio(media)) decodeMedia(media.id); });
  bus.on('project:changed', onProjectChanged);
  bus.on('audio:decoded', ({ mediaId }) => {
    if (running && session && audibleClips(store.project).some(({ clip }) => clip.mediaId === mediaId)) startSession(mixer.now());
  });
  bus.on('audio:denoise', ({ done, mediaId }) => {
    if (done && running && session && audibleClips(store.project).some(({ clip }) => clip.mediaId === mediaId && clip.audio?.denoise?.enabled)) startSession(mixer.now());
  });
  // Siatka bezpieczeństwa – gdyby odtwarzacz nie wołał mixer.play/stop bezpośrednio.
  bus.on('playback:state', ({ playing }) => {
    if (playing && !running) mixer.play(store.playhead);
    else if (!playing && running) mixer.stop();
  });
  bus.on('playhead:changed', ({ t }) => { if (!running) lastT = t; });
  // Pierwszy gest użytkownika odblokowuje dźwięk (polityka autoplay).
  const unlock = () => { ensureCtx(); if (ctx.state !== 'running') ctx.resume().catch(() => {}); };
  window.addEventListener('pointerdown', unlock, { once: true, capture: true });
  window.addEventListener('keydown', unlock, { once: true, capture: true });
  decodeAllKnown();
  return mixer;
}

/** Usuwa zdekodowany dźwięk z pamięci podręcznej (np. po podmianie pliku). */
export function forgetMedia(mediaId) { buffers.delete(mediaId); forgetDenoised(mediaId); }
