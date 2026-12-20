// Kadr – eksport MP4 (moduł E): klatki z silnika (renderAt) → WebCodecs VideoEncoder (karta graficzna: NVENC / AMF / Quick Sync / VideoToolbox, albo procesor)
// + miks offline → AAC (lub Opus) → mediabunny Mp4OutputFormat → Blob.
import {
  Output, Mp4OutputFormat, BufferTarget, VideoSampleSource, VideoSample, AudioBufferSource,
  Quality, canEncodeVideo, canEncodeAudio,
} from '../../vendor/mediabunny.min.mjs';
import { store } from '../core/store.js';
import { projectDuration } from '../core/model.js';
import { mixer } from '../audio/mixer.js';
import { CODECS, RESOLUTIONS, fpsRational } from './presets.js';
import { encoderMode } from '../settings/encoder.js';
import { createFitter, defaultFit, aspectDiffers, analyzeReframe, subtitleOverlay, SUBTITLE_ROLE } from './reframe.js';

const AUDIO_BITRATE = 192_000;
const even = n => Math.max(2, Math.round(n / 2) * 2);
const codecDef = id => CODECS.find(c => c.id === id || c.mediabunnyCodec === id) || CODECS[0];

/** Polski komunikat błędu eksportu (np. HEVC niedostępny). */
export class ExportError extends Error {
  constructor(message, { code, cause } = {}) { super(message); this.name = 'ExportError'; this.code = code; this.cause = cause; }
}

const supportCache = new Map();
/**
 * Sprawdza wsparcie kodeka dla konkretnego rozmiaru, z uwzględnieniem wybranego kodera
 * (Ustawienia → Renderowanie: auto / tylko karta graficzna / tylko procesor).
 * @returns {Promise<{supported:boolean, hardware:boolean, software:boolean, mode:string}>}
 *   hardware = eksport pójdzie na GPU; supported = da się eksportować w tym trybie.
 */
export async function codecSupport(codecId, width, height, fps = 30, bitrate = 10_000_000) {
  const raw = await rawCodecSupport(codecId, width, height, fps, bitrate);
  const mode = encoderMode();
  if (mode === 'gpu') return { ...raw, supported: raw.hardware, mode };
  if (mode === 'cpu') return { ...raw, supported: raw.software, hardware: false, mode };
  return { ...raw, mode };
}
/** Surowe możliwości przeglądarki (bez trybu z ustawień). */
export async function rawCodecSupport(codecId, width, height, fps = 30, bitrate = 10_000_000) {
  const mb = codecDef(codecId).mediabunnyCodec;
  const key = [mb, width, height, fps, bitrate].join('/');
  if (supportCache.has(key)) return supportCache.get(key);
  const p = (async () => {
    if (!('VideoEncoder' in window)) return { supported: false, hardware: false, software: false };
    const base = { width: even(width), height: even(height), bitrate, frameRate: fps };
    const safe = async opts => { try { return await canEncodeVideo(mb, { ...base, ...opts }); } catch { return false; } };
    const [hardware, software, any] = await Promise.all([
      safe({ hardwareAcceleration: 'prefer-hardware' }),
      safe({ hardwareAcceleration: 'prefer-software' }),
      safe({}),
    ]);
    return { supported: hardware || software || any, hardware, software };
  })();
  supportCache.set(key, p);
  return p;
}

/** Wybór kodeka audio: AAC, a gdy niedostępny – Opus. */
export async function pickAudioCodec(sampleRate = 48000) {
  for (const codec of ['aac', 'opus']) {
    try { if (await canEncodeAudio(codec, { numberOfChannels: 2, sampleRate, bitrate: AUDIO_BITRATE })) return codec; } catch { /* dalej */ }
  }
  return null;
}

/**
 * Wsparcie wszystkich kodeków × rozdzielczości:
 * {h264: {'1080p': {supported, hardware, software}, …}, hevc: {…}, audio: {aac, opus}}
 */
export async function checkEncoderSupport(fps = 30) {
  const out = { audio: {} };
  await Promise.all(CODECS.map(async c => {
    out[c.id] = {};
    await Promise.all(RESOLUTIONS.map(async r => { out[c.id][r.id] = await codecSupport(c.id, r.width, r.height, fps, 10_000_000); }));
  }));
  const sr = store.project.sampleRate || 48000;
  for (const codec of ['aac', 'opus']) {
    try { out.audio[codec] = await canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: sr, bitrate: AUDIO_BITRATE }); } catch { out.audio[codec] = false; }
  }
  return out;
}

const abortErr = () => new DOMException('Eksport anulowany', 'AbortError');

/**
 * Eksport do MP4.
 * @param {object} o
 * @param {number} o.width, o.height, o.fps, o.bitrate (bit/s)
 * @param {'h264'|'hevc'} o.codec
 * @param {number} [o.from=0], [o.to=czas projektu]
 * @param {(p:{phase, frame, total, progress, elapsed, eta, fps})=>void} [o.onProgress]
 * @param {AbortSignal} [o.signal]
 * @param {(t:number, opts:{exact:boolean}) => Promise<CanvasImageSource>} [o.renderFrame] – domyślnie renderAt z silnika
 * @param {boolean} [o.audio=true]
 * @param {'auto'|'center'|'contain'|'blur'} [o.fit] – dopasowanie kadru, gdy proporcje wyjścia różnią się od projektu
 *        (domyślnie: poziom→pion 'auto', pion→poziom 'blur', inaczej 'contain')
 * @param {number} [o.offsetX=0] – przesunięcie kadru -1…1 dla 'center' (dla 'auto' – lekka poprawka)
 * @param {object} [o.reframe] – gotowa analiza z analyzeReframe() (inaczej liczona tutaj dla fit 'auto')
 * @param {{target:number, truePeak?:number}} [o.loudness] – normalizacja głośności miksu (LUFS, dBTP); brak = bez zmian
 * @returns {Promise<Blob>} video/mp4
 */
export async function exportVideo(o = {}) {
  const project = o.project || store.project; // kolejka renderowania podaje migawkę projektu
  const width = even(o.width || project.width), height = even(o.height || project.height);
  const fps = o.fps || project.fps || 30;
  const codec = codecDef(o.codec || 'h264');
  const bitrate = o.bitrate || 10_000_000;
  const from = Math.max(0, o.from ?? 0);
  const to = o.to ?? projectDuration(project);
  const { onProgress, signal } = o;
  if (!(to - from > 0)) throw new ExportError('Oś czasu jest pusta – nie ma czego eksportować.', { code: 'empty' });
  if (signal?.aborted) throw abortErr();

  let renderFrame = o.renderFrame;
  if (!renderFrame) {
    try { ({ renderAt: renderFrame } = await import('../engine/render.js')); }
    catch (e) { throw new ExportError('Silnik renderujący nie jest dostępny (js/engine/render.js).', { code: 'engine', cause: e }); }
  }

  // Wsparcie kodeka wideo
  const sup = await codecSupport(codec.id, width, height, Math.round(fps), bitrate);
  if (!sup.supported && sup.mode !== 'auto') {
    throw new ExportError(sup.mode === 'gpu'
      ? `Karta graficzna nie ma sprzętowego kodera ${codec.short} dla ${width}×${height}. W Ustawieniach → Renderowanie wybierz „Automatycznie” albo „Procesor”.`
      : `Procesor (koder programowy) nie obsługuje ${codec.short}${codec.id === 'hevc' ? ' – H.265 da się kodować tylko na karcie graficznej' : ''}. Wybierz H.264, VP9 lub AV1 albo w Ustawieniach → Renderowanie przełącz na kartę graficzną.`, { code: 'codec-unsupported' });
  }
  if (!sup.supported) {
    throw new ExportError(codec.id === 'hevc'
      ? `Ta przeglądarka nie potrafi kodować H.265/HEVC w ${width}×${height}. Wybierz H.264 albo użyj aktualnego Chrome/Edge na komputerze z kartą obsługującą kodowanie HEVC (NVIDIA, AMD, Intel, Mac).`
      : `Kodek ${codec.short} nie jest dostępny dla rozmiaru ${width}×${height} w tej przeglądarce.`, { code: 'codec-unsupported' });
  }

  const { num, den } = fpsRational(fps);
  const frameDur = den / num;
  const total = Math.max(1, Math.round((to - from) * num / den));
  const t0 = performance.now();
  const report = (phase, frame, extra = {}) => {
    if (!onProgress) return;
    const elapsed = (performance.now() - t0) / 1000;
    // wideo ≈ 95% pracy, audio ≈ 3%, finalizacja ≈ 2%
    const progress = phase === 'analyze' ? 0 : phase === 'audio' ? 0.03 * (extra.sub ?? 0) : phase === 'video' ? 0.03 + 0.95 * frame / total : phase === 'finalize' ? 0.98 : phase === 'done' ? 1 : 0;
    const vElapsed = extra.videoElapsed;
    const rate = vElapsed > 0 ? frame / vElapsed : 0;
    const eta = phase === 'video' && rate > 0 ? (total - frame) / rate : phase === 'done' ? 0 : null;
    try { onProgress({ phase, frame, total, progress, sub: extra.sub, loudness: extra.loudness, elapsed, eta, fps: rate, hardware: sup.hardware, codec: codec.id }); } catch { /* ignore */ }
  };

  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const videoSource = new VideoSampleSource({
    codec: codec.mediabunnyCodec,
    quality: new Quality({ bitrate }),
    bitrateMode: 'variable',
    keyFrameInterval: 2,
    latencyMode: 'quality',
    hardwareAcceleration: sup.mode === 'cpu' || (!sup.hardware && sup.mode !== 'auto') ? 'prefer-software' : sup.hardware ? 'prefer-hardware' : 'no-preference',
  });
  output.addVideoTrack(videoSource, { frameRate: num / den });

  // Audio – miks offline tym samym grafem co podgląd.
  let audioBuffer = null, audioSource = null, audioCodec = null, loudnessInfo = null;
  if (o.audio !== false && mixer.hasAudio(from, to, project)) {
    report('audio', 0, { sub: 0 });
    audioCodec = await pickAudioCodec(project.sampleRate || 48000);
    if (audioCodec) {
      audioBuffer = await mixer.renderOffline(from, to, project);
      if (signal?.aborted) throw abortErr();
      // Normalizacja głośności pod platformę (LUFS zintegrowane + limiter true-peak).
      if (Number.isFinite(o.loudness?.target)) {
        report('audio', 0, { sub: 0.5, loudness: true });
        const { normalizeLoudness } = await import('../audio/loudness.js');
        loudnessInfo = normalizeLoudness(audioBuffer, audioBuffer.sampleRate, { target: o.loudness.target, truePeak: o.loudness.truePeak ?? -1 });
      }
      audioSource = new AudioBufferSource({ codec: audioCodec, quality: new Quality({ bitrate: AUDIO_BITRATE }) });
      output.addAudioTrack(audioSource);
    } else console.warn('[export] brak kodera AAC/Opus – eksport bez dźwięku');
    report('audio', 0, { sub: 1 });
  }

  // Dopasowanie kadru (przycięcie / auto-reframe / pasy / rozmyte tło) + napisy rysowane w rozdzielczości wyjścia.
  const differs = aspectDiffers(project.width, project.height, width, height);
  const fitMode = differs ? (o.fit || defaultFit(project.width, project.height, width, height)) : 'contain';
  const overlay = differs ? await subtitleOverlay(project) : null;
  let path = null;
  if (fitMode === 'auto') {
    path = o.reframe || await analyzeReframe({
      from, to, outW: width, outH: height, project, signal, renderFrame: o.renderFrame,
      onProgress: p => report('analyze', 0, { sub: p }),
    });
    if (signal?.aborted) throw abortErr();
  }
  const fit = createFitter({ mode: fitMode, outW: width, outH: height, offset: o.offsetX ?? o.offset ?? 0, path, overlay });
  const frameOpts = overlay ? { exact: true, hideTrackRoles: [SUBTITLE_ROLE], project } : { exact: true, project };

  const onAbort = () => { output.cancel().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await output.start();
    // Audio podajemy kawałkami (~1 s) przeplatanie z klatkami wideo – równe przeplatanie w MP4 i mała kolejka.
    const audioFeed = audioSource ? audioChunks(audioBuffer) : null;
    let audioUntil = 0, audioDone = !audioFeed;
    const feedAudio = async upTo => {
      while (!audioDone && audioUntil < upTo) {
        const n = audioFeed.next();
        if (n.done) { audioDone = true; audioSource.close(); break; }
        await audioSource.add(n.value.buf); audioUntil = n.value.end;
      }
    };
    const tv = performance.now();
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw abortErr();
      await feedAudio(i * frameDur + 1);
      const t = from + i * frameDur;
      const canvas = await renderFrame(t, frameOpts);
      if (signal?.aborted) throw abortErr();
      const sample = new VideoSample(fit(canvas, t), { timestamp: i * frameDur, duration: frameDur });
      try { await videoSource.add(sample, i === 0 ? { keyFrame: true } : undefined); } finally { sample.close(); }
      if ((i & 3) === 0 || i === total - 1) report('video', i + 1, { videoElapsed: (performance.now() - tv) / 1000 });
    }
    await feedAudio(Infinity);
    videoSource.close();
    report('finalize', total);
    await output.finalize();
  } catch (e) {
    if (output.state !== 'canceled' && output.state !== 'finalized') await output.cancel().catch(() => {});
    if (signal?.aborted || e?.name === 'AbortError') throw abortErr();
    if (e instanceof ExportError) throw e;
    throw new ExportError(`Eksport nie powiódł się: ${e?.message || e}`, { code: 'encode', cause: e });
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  report('done', total);
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  blob.exportInfo = { width, height, fps, codec: codec.id, fit: fitMode, faces: !!path?.faces, hardware: sup.hardware, audioCodec, loudness: loudnessInfo, frames: total, seconds: (performance.now() - t0) / 1000 };
  return blob;
}

function* audioChunks(buf) {
  const chunk = buf.sampleRate; // 1 s
  for (let s = 0; s < buf.length; s += chunk) {
    const n = Math.min(chunk, buf.length - s);
    const part = new AudioBuffer({ numberOfChannels: buf.numberOfChannels, length: n, sampleRate: buf.sampleRate });
    for (let ch = 0; ch < buf.numberOfChannels; ch++) part.copyToChannel(buf.getChannelData(ch).subarray(s, s + n), ch);
    yield { buf: part, end: (s + n) / buf.sampleRate };
  }
}
