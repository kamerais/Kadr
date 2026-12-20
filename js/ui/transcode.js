// Sprawdzanie zaimportowanych filmów: czy mają czytelną ścieżkę audio i obraz, który przeglądarka zdekoduje.
// Jeśli nie – pytamy, czy przekodować materiał (WebCodecs, sprzętowo na GPU) do H.264 lub innego kodeka.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { mediaRegistry } from '../core/media.js';
import { h, tryImport } from './util.js';
import { modal, toast } from './widgets.js';
import { forgetThumbs } from './thumbs.js';

const MB_PATH = '../../vendor/mediabunny.min.mjs';
const VIDEO_CODECS = [
  { id: 'avc', label: 'H.264 (najlepsza zgodność)' },
  { id: 'hevc', label: 'H.265 / HEVC (mniejszy plik)' },
  { id: 'vp9', label: 'VP9' },
  { id: 'av1', label: 'AV1 (najmniejszy plik, wolniej)' },
];
const queue = [];
let busy = false;
const checked = new Set();

export function initTranscodeCheck() {
  bus.on('media:added', ({ media }) => { if (media?.kind === 'video' && !media.recorded && !checked.has(media.id)) { checked.add(media.id); queue.push(media.id); pump(); } });
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const id = queue.shift();
      const m = store.project.media.find(x => x.id === id);
      if (!m || !mediaRegistry.file(id)) continue;
      let report;
      try { report = await analyze(m); } catch (e) { console.warn('[transcode] analiza nieudana', e); continue; }
      if (report.problems.length) await askUser(m, report);
    }
  } finally { busy = false; }
}

/** Co jest w pliku i co da się odczytać. */
export async function analyze(m) {
  const MB = await import(MB_PATH);
  const input = new MB.Input({ source: new MB.BlobSource(mediaRegistry.file(m.id)), formats: MB.ALL_FORMATS });
  try {
    const vt = await input.getPrimaryVideoTrack().catch(() => null);
    const at = await input.getPrimaryAudioTrack().catch(() => null);
    const r = {
      container: (await input.getFormat().catch(() => null))?.name || '?',
      videoCodec: vt?.codec || null, audioCodec: at?.codec || null,
      videoOk: vt ? await vt.canDecode().catch(() => false) : false,
      hasAudioTrack: !!at, audioOk: false, audioConvertible: at ? await at.canDecode().catch(() => false) : false, problems: [],
    };
    if (at) {
      const mixer = await tryImport('../audio/mixer.js');
      const buf = mixer?.decodeMedia ? await mixer.decodeMedia(m.id) : null;
      r.audioOk = !!buf;
    }
    if (!at && m.hasAudio !== false) {
      const mm = store.project.media.find(x => x.id === m.id);
      if (mm) {
        mm.hasAudio = false;
        // plik jednak bez dźwięku – usuń puste klipy audio dodane razem z obrazem
        for (const tr of store.project.tracks) {
          if (tr.kind === 'audio') tr.clips = tr.clips.filter(c => c.mediaId !== m.id);
          else for (const c of tr.clips) if (c.mediaId === m.id) { delete c.link; if (c.audio) c.audio.detached = false; }
        }
        bus.emit('project:changed', { reason: 'probe' });
      }
    }
    if (!vt) r.problems.push('Nie znaleziono ścieżki obrazu, którą Kadr umie odczytać.');
    else if (!r.videoOk) r.problems.push(`Obraz w kodeku ${r.videoCodec || 'nieznanym'} nie jest obsługiwany przez dekoder przeglądarki – podgląd i eksport mogą nie działać.`);
    if (!at) r.problems.push('Film nie ma przypisanej ścieżki audio (albo jest w formacie, którego Kadr nie widzi).');
    else if (!r.audioOk) r.problems.push(`Ścieżka audio (${r.audioCodec || 'nieznany kodek'}) nie daje się odczytać – na osi czasu nie będzie dźwięku.`);
    return r;
  } finally { input.dispose?.(); }
}

async function encodableCodecs(MB, w, h) {
  const out = [];
  for (const c of VIDEO_CODECS) {
    try { if (await MB.canEncodeVideo(c.id, { width: w || 1920, height: h || 1080 })) out.push(c); } catch { /* pomiń */ }
  }
  return out;
}

async function askUser(m, rep) {
  const MB = await import(MB_PATH);
  const codecs = await encodableCodecs(MB, m.width, m.height);
  return new Promise(resolve => {
    const sel = h('select.k-input', codecs.map(c => h('option', { value: c.id }, c.label)));
    const save = h('input', { type: 'checkbox', checked: true });
    const prog = h('div.tc-progress', { hidden: true }, h('div.tc-bar'), h('span.tc-pct', '0%'));
    const info = h('div.tc-info',
      h('p', h('strong', m.name)),
      h('ul.tc-problems', rep.problems.map(p => h('li', p))),
      h('p.tc-meta', `Kontener: ${rep.container} · obraz: ${rep.videoCodec || '—'} · dźwięk: ${rep.audioCodec || '—'}`),
      rep.hasAudioTrack && !rep.audioOk && !rep.audioConvertible ? h('p.tc-note', `Uwaga: dźwięku w kodeku ${rep.audioCodec} ta przeglądarka nie umie zdekodować, więc przekodowanie poprawi tylko obraz. Taki plik najlepiej nagrać/wyeksportować z dźwiękiem AAC.`) : null,
      rep.hasAudioTrack ? null : h('p.tc-note', 'Uwaga: przekodowanie nie doda dźwięku, którego nie ma w pliku – pomoże, jeśli dźwięk jest w formacie nieobsługiwanym przez przeglądarkę albo gdy obraz się nie odtwarza.'),
      codecs.length ? h('label.tc-row', h('span', 'Przekoduj do:'), sel) : h('p.tc-note', 'Ta przeglądarka nie ma dostępnego kodera wideo.'),
      h('label.tc-check', save, h('span', 'Zapisz przekodowany plik na dysku')),
      prog);
    let conv = null;
    modal({
      title: 'Ten film może wymagać przekodowania', body: info, width: 520,
      onClose: () => { conv?.cancel?.(); resolve(); },
      actions: [
        { label: 'Pomiń', variant: 'ghost' },
        codecs.length && { label: 'Przekoduj', variant: 'primary', icon: 'check', onClick: async () => {
          prog.hidden = false; sel.disabled = save.disabled = true;
          try {
            await transcode(m, rep, sel.value, save.checked, (p) => { prog.querySelector('.tc-bar').style.width = (p * 100).toFixed(1) + '%'; prog.querySelector('.tc-pct').textContent = Math.round(p * 100) + '%'; }, c => { conv = c; });
            toast(`Przekodowano: ${m.name}`, { kind: 'ok' });
          } catch (e) {
            if (e?.name !== 'ConversionCanceledError') toast(`Nie udało się przekodować: ${e?.message || e}`, { kind: 'error', ms: 6000 });
          }
          resolve();
          return true;
        } },
      ].filter(Boolean),
    });
  });
}

async function transcode(m, rep, codec, saveToDisk, onProgress, onConv) {
  const MB = await import(MB_PATH);
  const file = mediaRegistry.file(m.id);
  const aac = await MB.canEncodeAudio('aac').catch(() => false);
  let output, lostAudio = false, lastErr;
  // najpierw sprzętowo (NVENC), a gdy sterownik odmówi – bez wymuszania
  for (const hw of ['prefer-hardware', 'no-preference']) {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
    try {
      const conv = await MB.Conversion.init({
        input, output, showWarnings: false,
        video: { codec, forceTranscode: true, quality: MB.QUALITY_HIGH, hardwareAcceleration: hw },
        audio: { codec: aac ? 'aac' : 'opus', forceTranscode: true, sampleRate: 48000, numberOfChannels: 2 },
      });
      onConv(conv);
      if (!conv.isValid) throw new Error('nie da się przekonwertować tego pliku (' + conv.discardedTracks.map(d => d.reason).join(', ') + ')');
      lostAudio = conv.discardedTracks.some(d => d.track.type === 'audio');
      conv.onProgress = p => onProgress(p);
      await conv.execute();
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if (e?.name === 'ConversionCanceledError' || hw !== 'prefer-hardware') break;
      onProgress(0);
    } finally { input.dispose?.(); }
  }
  if (lastErr) throw lastErr;
  const base = m.name.replace(/\.[^.]+$/, '');
  const newFile = new File([output.target.buffer], `${base}-${codec === 'avc' ? 'h264' : codec}.mp4`, { type: 'video/mp4' });

  // podmień plik w projekcie (te same klipy, nowe źródło)
  const [fs, mx, wf] = await Promise.all([tryImport('../engine/frameSource.js'), tryImport('../audio/mixer.js'), tryImport('../audio/waveform.js')]);
  fs?.forgetMedia?.(m.id); mx?.forgetMedia?.(m.id); wf?.forgetPeaks?.(m.id); forgetThumbs(m.id);
  mediaRegistry.relink(m.id, newFile);
  store.update(p => { const mm = p.media.find(x => x.id === m.id); if (mm) { mm.name = newFile.name; mm.size = newFile.size; mm.hasAudio = rep.hasAudioTrack && !lostAudio; mm.transcodedFrom = m.name; } }, 'transcode');
  mx?.decodeMedia?.(m.id);
  bus.emit('render:request');
  if (lostAudio) toast('Obraz przekodowany, ale dźwięku z tego pliku nie udało się odczytać.', { kind: 'warn', ms: 6000 });
  if (saveToDisk) await saveFile(newFile);
}

async function saveFile(file) {
  try {
    if (window.showSaveFilePicker) {
      const hnd = await window.showSaveFilePicker({ suggestedName: file.name, types: [{ description: 'Wideo MP4', accept: { 'video/mp4': ['.mp4'] } }] });
      const w = await hnd.createWritable(); await w.write(file); await w.close();
      return;
    }
  } catch (e) { if (e?.name === 'AbortError') return; }
  const a = h('a', { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
