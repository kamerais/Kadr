// Zapis strumieni na żywo (mikrofon, ekran, kamera) do pliku przez mediabunny + WebCodecs (sprzętowe kodowanie).
// Plik zapisuje się na bieżąco na dysk (OPFS – prywatny folder przeglądarki), więc długie nagrania nie zapychają pamięci;
// gdy OPFS jest niedostępny – w pamięci. Wynik ma poprawne czasy i indeks (przewijanie działa od razu, w przeciwieństwie do MediaRecorder).

let MB = null;
const mb = async () => (MB ||= await import('../../vendor/mediabunny.min.mjs'));

/** Ustawienia kodowania dostępne w tej przeglądarce. */
export async function pickFormat({ video = false, width = 1920, height = 1080 } = {}) {
  const M = await mb();
  const audio = await M.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000 }).catch(() => null)
    || await M.getFirstEncodableAudioCodec(['opus', 'aac']).catch(() => null);
  if (!video) {
    return audio === 'aac' ? { container: 'mp4', ext: 'm4a', mime: 'audio/mp4', audio } : { container: 'webm', ext: 'webm', mime: 'audio/webm', audio: audio || 'opus' };
  }
  for (const codec of ['avc', 'vp9', 'vp8']) {
    for (const hw of ['prefer-hardware', 'no-preference']) {
      const ok = await M.canEncodeVideo(codec, { width, height, bitrate: videoBitrateFor(width, height, 30), hardwareAcceleration: hw }).catch(() => false);
      if (!ok) continue;
      const mp4 = codec === 'avc';
      return { container: mp4 ? 'mp4' : 'webm', ext: mp4 ? 'mp4' : 'webm', mime: mp4 ? 'video/mp4' : 'video/webm', video: codec, hw,
        audio: !mp4 && audio === 'aac' ? 'opus' : audio };
    }
  }
  throw new Error('Brak kodera wideo (H.264 / VP9 / VP8) w tej przeglądarce');
}
const even = v => Math.max(2, Math.round(v / 2) * 2);
const videoBitrateFor = (w, h, fps) => Math.round(Math.min(40e6, Math.max(3e6, w * h * (fps > 31 ? 6 : 4))));

async function opfsFile(name) {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('nagrania', { create: true });
    const fh = await dir.getFileHandle(name, { create: true });
    const writable = await fh.createWritable();
    return { fh, writable };
  } catch { return null; }
}

/**
 * Rozpoczyna zapis. tracks: {video?: MediaStreamVideoTrack, audio?: MediaStreamAudioTrack}.
 * Zwraca {stop() → Promise<File>, cancel(), elapsed(), format}.
 */
export async function startCapture({ video = null, audio = null, name = 'nagranie', fps = 30, videoBitrate = 0 } = {}) {
  const M = await mb();
  const set = video?.getSettings?.() || {};
  const W = even(set.width || 1920), H = even(set.height || 1080);
  const fmt = await pickFormat({ video: !!video, width: W, height: H });
  const fileName = `${name}.${fmt.ext}`;
  const disk = await opfsFile(`${Date.now()}-${fileName.replace(/[^\w.-]+/g, '_')}`);
  const target = disk ? new M.StreamTarget(disk.writable, { chunked: true, chunkSize: 4 * 1024 * 1024 }) : new M.BufferTarget();
  const format = fmt.container === 'mp4' ? new M.Mp4OutputFormat({ fastStart: disk ? false : 'in-memory' }) : new M.WebMOutputFormat();
  const output = new M.Output({ format, target });
  const sources = [];
  if (video) {
    const vs = new M.MediaStreamVideoTrackSource(video, {
      codec: fmt.video, bitrate: videoBitrate || videoBitrateFor(W, H, fps), keyFrameInterval: 2, latencyMode: 'realtime',
      sizeChangeBehavior: 'contain', hardwareAcceleration: fmt.hw, transform: { width: W, height: H, fit: 'contain' },
    });
    output.addVideoTrack(vs, { frameRate: fps });
    sources.push(vs);
  }
  if (audio && fmt.audio) {
    const as = new M.MediaStreamAudioTrackSource(audio, { codec: fmt.audio, bitrate: 192_000 });
    output.addAudioTrack(as);
    sources.push(as);
  }
  if (!sources.length) throw new Error('Brak strumienia do nagrania');
  let failed = null, onError = null;
  for (const s of sources) s.errorPromise?.catch(e => { if (!failed) { failed = e; console.error('[record]', e); onError?.(e); } });
  await output.start();
  const t0 = performance.now();
  let stopped = false;
  return {
    format: fmt,
    elapsed: () => (performance.now() - t0) / 1000,
    get error() { return failed; },
    /** fn(err) – wołane raz, gdy koder zgłosi błąd w trakcie nagrania. */
    set onError(fn) { onError = fn; if (failed) fn(failed); },
    async stop() {
      if (stopped) return null; stopped = true;
      const dur = (performance.now() - t0) / 1000;
      if (failed) { await this.cancel(); stopped = true; throw failed; }
      await output.finalize();
      let file;
      if (disk) { file = await disk.fh.getFile(); file = new File([file], fileName, { type: fmt.mime }); }
      else file = new File([target.buffer], fileName, { type: fmt.mime });
      file.recordedDuration = dur;
      return file;
    },
    async cancel() { stopped = true; try { await output.cancel(); } catch { } try { await disk?.writable.abort?.(); } catch { } },
  };
}

/** Miks kilku ścieżek audio (np. mikrofon + dźwięk systemu) w jedną. Zwraca {track, ctx, gains, analyser}. */
export function mixAudio(tracks, gains = []) {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const dest = ctx.createMediaStreamDestination();
  const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
  const nodes = tracks.filter(Boolean).map((t, i) => {
    const src = ctx.createMediaStreamSource(new MediaStream([t]));
    const g = ctx.createGain(); g.gain.value = gains[i] ?? 1;
    src.connect(g).connect(dest); g.connect(analyser);
    return g;
  });
  return { track: dest.stream.getAudioTracks()[0], ctx, gains: nodes, analyser };
}

/** Poziom szczytowy z analizatora w dBFS. */
export function peakDb(analyser) {
  const a = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(a);
  let m = 0; for (const v of a) m = Math.max(m, Math.abs(v));
  return m > 0 ? 20 * Math.log10(m) : -90;
}
