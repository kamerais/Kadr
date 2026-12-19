// Zakładka „Nagraj” lewego panelu: lektor z mikrofonu prosto na oś czasu (z dublami) oraz nagrywanie ekranu + kamerki.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { importFiles } from '../core/media.js';
import { createClip, createTrack, clipEnd } from '../core/model.js';
import { h, timecode, shortDur } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { button, select, toggle, section, segmented, toast, modal } from '../ui/widgets.js';
import { transport } from '../ui/transportctl.js';
import * as E from '../ui/edit.js';
import { startCapture, mixAudio, peakDb } from './capture.js';

const KEY = 'kadr.record.v1';
const opt = Object.assign({
  mic: '', countIn: true, playDuring: true, noise: true,            // lektor
  cam: '', camOn: true, scrMic: true, sysAudio: true, fps: 30, corner: 'pd', camSize: 0.26, // ekran
}, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })());
const saveOpt = () => localStorage.setItem(KEY, JSON.stringify(opt));

let rec = null;   // trwające nagranie {kind, stop()}
let root = null;

// ───────── pomocnicze: projekt ─────────
const VO_ROLE = 'voiceover';
function voTrack(p) {
  let tr = p.tracks.find(t => t.role === VO_ROLE);
  if (!tr) { tr = createTrack('audio', 'Lektor'); tr.role = VO_ROLE; const i = p.tracks.findIndex(t => t.kind === 'audio'); p.tracks.splice(i < 0 ? p.tracks.length : i, 0, tr); }
  return tr;
}
function recBin(p, name = 'Nagrania') {
  p.bins ||= [];
  let b = p.bins.find(b => b.name === name && b.auto === 'record');
  if (!b) { b = { id: uid('bin'), name, auto: 'record' }; p.bins.push(b); }
  return b.id;
}
/** Import nagrania + uzupełnienie metadanych (długość z zegara, kosz, tagi). */
async function importRecording(file, extra = {}) {
  const [m] = await importFiles([file], { meta: { recorded: true } });
  if (!m) throw new Error('Nie udało się wczytać nagrania');
  store.update(p => {
    const x = p.media.find(x => x.id === m.id);
    if (!(x.duration > 0) || !isFinite(x.duration)) x.duration = file.recordedDuration || 1;
    x.bin = recBin(p); x.tags = [...new Set([...(x.tags || []), ...(extra.tags || [])])];
    Object.assign(x, extra.meta || {});
  }, 'record-import');
  return store.project.media.find(x => x.id === m.id);
}

// ───────── odliczanie + pasek nagrywania ─────────
/** Odliczanie na pełnym ekranie. Esc przerywa → false. */
function countdown(n = 3) {
  return new Promise(res => {
    const el = h('div.rc-count', String(n));
    document.body.append(el);
    let timer = 0;
    const end = ok => { clearTimeout(timer); removeEventListener('keydown', onKey, true); el.remove(); res(ok); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
    addEventListener('keydown', onKey, true);
    const tick = () => { n--; if (n <= 0) end(true); else { el.textContent = n; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); timer = setTimeout(tick, 1000); } };
    el.classList.add('pop'); timer = setTimeout(tick, 1000);
  });
}
function recordingBar(label, onStop, meter) {
  const time = h('span.rc-bar-time', '0:00');
  const lvl = h('i.rc-bar-lvl');
  const bar = h('div.rc-bar', h('span.rc-bar-dot'), h('strong', label), time, meter && h('span.rc-bar-meter', lvl),
    button('Zatrzymaj', onStop, { variant: 'danger', icon: 'close', small: true }));
  document.body.append(bar);
  const t0 = performance.now();
  let raf = 0;
  const loop = () => {
    const s = (performance.now() - t0) / 1000;
    time.textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    if (meter) lvl.style.width = `${Math.max(0, Math.min(1, (meter() + 60) / 60)) * 100}%`;
    raf = requestAnimationFrame(loop);
  };
  loop();
  return { remove() { cancelAnimationFrame(raf); bar.remove(); } };
}

// ───────── urządzenia ─────────
async function devices(kind) {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === kind); } catch { return []; }
}
const devOptions = (list, none) => [...(none ? [{ value: 'off', label: none }] : []), { value: '', label: 'Domyślne urządzenie' },
  ...list.filter(d => d.deviceId && d.deviceId !== 'default').map((d, i) => ({ value: d.deviceId, label: d.label || `Urządzenie ${i + 1}` }))];
function micStream(deviceId, noise) {
  return navigator.mediaDevices.getUserMedia({ audio: {
    deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: 1, sampleRate: 48000,
    echoCancellation: false, autoGainControl: false, noiseSuppression: !!noise } });
}
const stopStream = s => s?.getTracks().forEach(t => t.stop());

// ═════════ LEKTOR ═════════
let monitor = null; // {stream, mix, raf}
async function startMonitor(meterEl) {
  stopMonitor();
  try {
    const stream = await micStream(opt.mic, opt.noise);
    const mix = mixAudio(stream.getAudioTracks());
    monitor = { stream, mix, raf: 0 };
    const loop = () => { if (!monitor) return; meterEl.style.setProperty('--v', `${Math.max(0, Math.min(1, (peakDb(mix.analyser) + 60) / 60)) * 100}%`); monitor.raf = requestAnimationFrame(loop); };
    loop();
    return true;
  } catch (e) { toast('Brak dostępu do mikrofonu: ' + e.message, { kind: 'error' }); return false; }
}
function stopMonitor() { if (!monitor) return; cancelAnimationFrame(monitor.raf); stopStream(monitor.stream); monitor.mix.ctx.close(); monitor = null; }

async function recordVoice() {
  if (rec) return;
  const t0 = store.playhead;
  let stream;
  try { stream = await micStream(opt.mic, opt.noise); } catch (e) { toast('Brak dostępu do mikrofonu: ' + e.message, { kind: 'error' }); return; }
  if (opt.countIn && !(await countdown(3))) { stopStream(stream); return; }
  const mix = mixAudio(stream.getAudioTracks());
  let cap;
  try { cap = await startCapture({ audio: mix.track, name: `Lektor ${timecode(t0, store.project.fps).slice(3, 8).replace(':', '-')}` }); }
  catch (e) { stopStream(stream); mix.ctx.close(); toast('Nie można rozpocząć nagrywania: ' + e.message, { kind: 'error' }); return; }
  if (opt.playDuring) transport.play();
  const onPause = ({ playing }) => { if (!playing && rec?.kind === 'voice' && store.playhead < endOfProject() - 0.1) finish(); };
  bus.on('playback:state', onPause);
  const bar = recordingBar('Nagrywanie lektora', () => finish(), () => peakDb(mix.analyser));
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); finish(); } };
  addEventListener('keydown', onKey, true);
  rec = { kind: 'voice', stop: () => finish() };
  cap.onError = e => { toast('Błąd nagrywania: ' + e.message, { kind: 'error' }); finish(); };
  root?.isConnected && renderPanel(root);
  let done = false;
  async function finish() {
    if (done) return; done = true;
    bus.off?.('playback:state', onPause); removeEventListener('keydown', onKey, true);
    bar.remove();
    if (store.playing) transport.pause();
    let file = null;
    try { file = await cap.stop(); } catch (e) { toast('Błąd zapisu nagrania: ' + e.message, { kind: 'error' }); }
    stopStream(stream); mix.ctx.close(); rec = null;
    if (file && file.recordedDuration > 0.3) await placeTake(file, t0);
    else if (file) toast('Nagranie było za krótkie', { kind: 'warn' });
    root?.isConnected && renderPanel(root);
  }
}
const endOfProject = () => store.project.tracks.reduce((d, t) => t.clips.reduce((x, c) => Math.max(x, clipEnd(c)), d), 0);

/** Wstawia dubel na ścieżkę „Lektor”. Nagranie w miejscu poprzedniego (±0,3 s) staje się kolejnym dublem tej samej kwestii. */
async function placeTake(file, t0) {
  const p = store.project;
  const prev = p.tracks.find(t => t.role === VO_ROLE)?.clips.find(c => Math.abs(c.start - t0) < 0.3 && c.take);
  const group = prev?.take.group || uid('take');
  const n = Math.max(0, ...p.media.filter(m => m.take?.group === group).map(m => m.take.n)) + 1;
  const m = await importRecording(file, { tags: ['lektor'], meta: { take: { group, n, start: t0 } } });
  let cid = null;
  store.update(p => {
    const tr = voTrack(p);
    tr.clips = tr.clips.filter(c => c.take?.group !== group); // poprzedni dubel tej kwestii schodzi z osi (zostaje w bibliotece)
    const c = createClip({ type: 'media', mediaId: m.id, start: t0, duration: m.duration, name: `Lektor · dubel ${n}` });
    c.take = { group, n };
    E.overwriteRange(p, tr, c.start, clipEnd(c));
    tr.clips.push(c); E.sortTrack(tr); cid = c.id;
  }, 'voiceover');
  store.select([cid]);
  toast(`Nagrano dubel ${n} (${shortDur(m.duration)})`, { kind: 'ok' });
}

/** Zamiana dubla na osi czasu (ten sam początek, długość nowego nagrania). */
function useTake(m) {
  store.update(p => {
    const tr = voTrack(p);
    let c = tr.clips.find(c => c.take?.group === m.take.group);
    if (!c) { c = createClip({ type: 'media', mediaId: m.id, start: m.take.start, duration: m.duration }); tr.clips.push(c); }
    c.mediaId = m.id; c.in = 0; c.duration = m.duration; c.name = `Lektor · dubel ${m.take.n}`; c.take = { group: m.take.group, n: m.take.n };
    E.overwriteRange(p, tr, c.start, clipEnd(c), [c.id]); E.sortTrack(tr);
  }, 'take-switch');
  toast(`Na osi czasu: dubel ${m.take.n}`, { kind: 'ok' });
}

let audition = null;
function playTake(m, btn) {
  audition?.pause();
  if (audition?.dataset.id === m.id) { audition = null; btn.classList.remove('on'); return; }
  import('../core/media.js').then(({ mediaRegistry }) => {
    const url = mediaRegistry.url(m.id); if (!url) return toast('Brak pliku nagrania', { kind: 'warn' });
    audition = new Audio(url); audition.dataset.id = m.id; audition.play();
    btn.classList.add('on'); audition.onended = () => { btn.classList.remove('on'); audition = null; };
  });
}

function takesList() {
  const p = store.project;
  const groups = new Map();
  for (const m of p.media) if (m.take) { if (!groups.has(m.take.group)) groups.set(m.take.group, []); groups.get(m.take.group).push(m); }
  if (!groups.size) return h('div.rc-hint', 'Dublami są kolejne nagrania zaczęte w tym samym miejscu osi czasu. Pojawią się tutaj – możesz je odsłuchać i wybrać najlepszy.');
  const onTl = new Map();
  for (const c of p.tracks.find(t => t.role === VO_ROLE)?.clips || []) if (c.take) onTl.set(c.take.group, c.mediaId);
  return h('div.rc-takes', ...[...groups.entries()].sort((a, b) => a[1][0].take.start - b[1][0].take.start).map(([g, list]) =>
    h('div.rc-take-group',
      h('div.rc-take-head', icon('mic', 13), h('span', `Kwestia od ${timecode(list[0].take.start, p.fps).slice(3)}`), h('em', `${list.length} dubl${list.length === 1 ? 'el' : list.length < 5 ? 'e' : 'i'}`)),
      ...list.sort((a, b) => a.take.n - b.take.n).map(m => {
        const used = onTl.get(g) === m.id;
        const pb = h('button.rc-take-play', { type: 'button', title: 'Odsłuchaj' }, icon('play', 12));
        pb.addEventListener('click', () => playTake(m, pb));
        return h('div.rc-take', { class: used ? 'used' : null }, pb, h('span.rc-take-n', `Dubel ${m.take.n}`), h('span.rc-take-d', shortDur(m.duration)),
          used ? h('span.rc-take-on', 'na osi') : button('Użyj', () => useTake(m), { small: true, variant: 'ghost' }));
      }))));
}

// ═════════ EKRAN + KAMERA ═════════
async function pickDesktopSource() {
  const api = window.kadrDesktop;
  if (!api?.captureSources) return true; // przeglądarka – wybór w oknie systemu
  const list = await api.captureSources();
  return new Promise(res => {
    let chosen = null;
    const grid = h('div.rc-src-grid', ...list.map(s => {
      const b = h('button.rc-src', { type: 'button' }, s.thumb ? h('img', { src: s.thumb, alt: '' }) : h('div.rc-src-ph', icon('screen', 26)),
        h('span', s.kind === 'screen' ? `Ekran: ${s.name}` : s.name));
      b.addEventListener('click', async () => { chosen = s.id; await api.chooseCapture(s.id); m.close(); });
      return b;
    }));
    const m = modal({ title: 'Co nagrać?', width: 720, body: h('div', h('p.rc-hint', 'Wybierz cały ekran albo jedno okno. Dźwięk systemu nagrywa się tylko przy całym ekranie.'), grid),
      onClose: () => res(!!chosen), actions: [{ label: 'Anuluj', variant: 'ghost' }] });
  });
}

async function recordScreen() {
  if (rec) return;
  if (!navigator.mediaDevices?.getDisplayMedia) return toast('Ta przeglądarka nie pozwala nagrywać ekranu', { kind: 'error' });
  if (!(await pickDesktopSource())) return;
  const streams = [];
  let screen, cam = null, mic = null;
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: opt.fps, max: opt.fps } }, audio: !!opt.sysAudio, selfBrowserSurface: 'exclude', systemAudio: opt.sysAudio ? 'include' : 'exclude' });
    streams.push(screen);
    if (opt.camOn && opt.cam !== 'off') {
      try { cam = await navigator.mediaDevices.getUserMedia({ video: { deviceId: opt.cam ? { exact: opt.cam } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } }); streams.push(cam); }
      catch (e) { toast('Kamera niedostępna – nagrywam sam ekran (' + e.message + ')', { kind: 'warn' }); }
    }
    if (opt.scrMic && opt.mic !== 'off') {
      try { mic = await micStream(opt.mic, opt.noise); streams.push(mic); } catch (e) { toast('Mikrofon niedostępny: ' + e.message, { kind: 'warn' }); }
    }
  } catch (e) { streams.forEach(stopStream); if (e.name !== 'NotAllowedError') toast('Nie można nagrać ekranu: ' + e.message, { kind: 'error' }); return; }

  if (opt.countIn && !(await countdown(3))) { streams.forEach(stopStream); return; }
  const t0 = store.playhead;
  const audioTracks = [screen.getAudioTracks()[0], mic?.getAudioTracks()[0]].filter(Boolean);
  const mix = audioTracks.length ? mixAudio(audioTracks) : null;
  const caps = [];
  try {
    caps.push({ kind: 'screen', cap: await startCapture({ video: screen.getVideoTracks()[0], audio: mix?.track, fps: opt.fps, name: 'Ekran ' + stamp() }) });
    if (cam) caps.push({ kind: 'cam', cap: await startCapture({ video: cam.getVideoTracks()[0], fps: 30, name: 'Kamera ' + stamp() }) });
  } catch (e) {
    for (const c of caps) c.cap.cancel(); streams.forEach(stopStream); mix?.ctx.close();
    return toast('Nie można rozpocząć nagrywania: ' + e.message, { kind: 'error' });
  }
  const bar = recordingBar(cam ? 'Nagrywanie ekranu + kamery' : 'Nagrywanie ekranu', () => finish(), mix ? () => peakDb(mix.analyser) : null);
  screen.getVideoTracks()[0].addEventListener('ended', () => finish()); // „Zatrzymaj udostępnianie” w systemie
  rec = { kind: 'screen', stop: () => finish() };
  for (const c of caps) c.cap.onError = e => { toast('Błąd nagrywania: ' + e.message, { kind: 'error' }); finish(); };
  root?.isConnected && renderPanel(root);
  let done = false;
  async function finish() {
    if (done) return; done = true;
    bar.remove();
    const files = {};
    for (const c of caps) { try { files[c.kind] = await c.cap.stop(); } catch (e) { toast('Błąd zapisu: ' + e.message, { kind: 'error' }); } }
    streams.forEach(stopStream); mix?.ctx.close(); rec = null;
    if (files.screen) await placeScreen(files.screen, files.cam, t0);
    root?.isConnected && renderPanel(root);
  }
}
const stamp = () => new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace(/:/g, '-');

/** Ekran na ścieżce wideo (z dźwiękiem na połączonej ścieżce audio), kamerka nad nim jako obraz w obrazie. */
async function placeScreen(fileS, fileC, t0) {
  const ms = await importRecording(fileS, { tags: ['ekran'] });
  const mc = fileC ? await importRecording(fileC, { tags: ['kamera'] }) : null;
  const vid = E.addMediaClip(ms.id, t0);
  if (mc) {
    store.update(p => {
      const below = p.tracks.findIndex(t => t.clips.some(c => c.id === vid));
      let tr = p.tracks.slice(0, below).reverse().find(t => t.kind === 'video' && !t.locked && !t.role && !t.clips.some(c => c.start < t0 + mc.duration && clipEnd(c) > t0));
      if (!tr) { tr = createTrack('video', 'Kamera'); p.tracks.splice(Math.max(0, below), 0, tr); }
      const c = createClip({ type: 'media', mediaId: mc.id, start: t0, duration: Math.min(mc.duration, ms.duration + 0.5), name: 'Kamera' });
      const W = p.width, H = p.height;
      const camAr = (mc.width || 16) / (mc.height || 9), fit = Math.min(W / (mc.width || W), H / (mc.height || H));
      const s = opt.camSize * W / ((mc.width || W) * fit);
      const cw = (mc.width || W) * fit * s, chh = cw / camAr, m = Math.round(W * 0.025);
      const right = opt.corner[0] === 'p', bottom = opt.corner[1] === 'd'; // l/p = lewo/prawo, g/d = góra/dół
      c.transform.scale = s;
      c.transform.x = (right ? 1 : -1) * (W / 2 - cw / 2 - m);
      c.transform.y = (bottom ? 1 : -1) * (H / 2 - chh / 2 - m);
      tr.clips.push(c); E.sortTrack(tr);
    }, 'record-cam');
  }
  toast(mc ? 'Wstawiono nagranie ekranu i kamerkę w rogu' : 'Wstawiono nagranie ekranu', { kind: 'ok' });
}

// ═════════ panel ═════════
export function renderRecordPanel(el) {
  root = el;
  renderPanel(el);
}
async function renderPanel(el) {
  const mics = await devices('audioinput'), cams = await devices('videoinput');
  if (el !== root) return;
  const meter = h('div.rc-meter', h('i'));
  const recB = rec?.kind === 'voice'
    ? button('Zatrzymaj nagrywanie', () => rec.stop(), { variant: 'danger', icon: 'close' })
    : button('Nagraj lektora od głowicy', () => recordVoice(), { variant: 'primary', icon: 'record' });
  recB.disabled = !!rec && rec.kind !== 'voice';
  const testB = button(monitor ? 'Wyłącz podsłuch poziomu' : 'Sprawdź poziom mikrofonu', async () => { if (monitor) stopMonitor(); else await startMonitor(meter.firstChild); renderPanel(el); }, { small: true, variant: 'ghost', icon: 'mic' });
  if (monitor) { cancelAnimationFrame(monitor.raf); const loop = () => { if (!monitor) return; meter.firstChild.style.setProperty('--v', `${Math.max(0, Math.min(1, (peakDb(monitor.mix.analyser) + 60) / 60)) * 100}%`); monitor.raf = requestAnimationFrame(loop); }; loop(); }

  const vo = section('Lektor (mikrofon)', { collapsible: false });
  vo.append(
    select({ label: 'Mikrofon', value: opt.mic, options: devOptions(mics), onChange: v => { opt.mic = v; saveOpt(); if (monitor) startMonitor(meter.firstChild); } }),
    h('div.rc-meter-row', meter, testB),
    toggle({ label: 'Odliczanie 3 s przed startem', value: opt.countIn, onChange: v => { opt.countIn = v; saveOpt(); } }),
    toggle({ label: 'Odtwarzaj film podczas nagrywania (użyj słuchawek)', value: opt.playDuring, onChange: v => { opt.playDuring = v; saveOpt(); } }),
    toggle({ label: 'Redukcja szumu mikrofonu', value: opt.noise, onChange: v => { opt.noise = v; saveOpt(); } }),
    recB,
    h('div.rc-hint', 'Nagranie trafia na ścieżkę „Lektor” w miejscu głowicy. Pauza (Spacja) lub Esc kończy nagrywanie.'),
    takesList());

  const scrB = rec?.kind === 'screen'
    ? button('Zatrzymaj nagrywanie', () => rec.stop(), { variant: 'danger', icon: 'close' })
    : button('Nagraj ekran', () => recordScreen(), { variant: 'primary', icon: 'screen' });
  scrB.disabled = !!rec && rec.kind !== 'screen';
  const sc = section('Ekran i kamerka (poradniki)', { collapsible: false });
  sc.append(
    h('div.rc-row2',
      select({ label: 'Kamerka', value: opt.camOn ? opt.cam : 'off', options: devOptions(cams, 'Bez kamerki'), onChange: v => { opt.camOn = v !== 'off'; opt.cam = v === 'off' ? '' : v; saveOpt(); renderPanel(el); } }),
      select({ label: 'Klatki/s', value: opt.fps, options: [{ value: 30, label: '30' }, { value: 60, label: '60' }], onChange: v => { opt.fps = +v; saveOpt(); } })),
    opt.camOn ? h('div.rc-row2',
      h('div.k-field', h('label.k-label', 'Kamerka w rogu'), segmented({ value: opt.corner, onChange: v => { opt.corner = v; saveOpt(); }, options: [
        { value: 'lg', label: '↖' }, { value: 'pg', label: '↗' }, { value: 'ld', label: '↙' }, { value: 'pd', label: '↘' }] })),
      select({ label: 'Wielkość', value: opt.camSize, options: [{ value: 0.2, label: 'Mała' }, { value: 0.26, label: 'Średnia' }, { value: 0.34, label: 'Duża' }], onChange: v => { opt.camSize = +v; saveOpt(); } })) : null,
    toggle({ label: 'Mikrofon (ten wybrany wyżej)', value: opt.scrMic, onChange: v => { opt.scrMic = v; saveOpt(); } }),
    toggle({ label: 'Dźwięk komputera', value: opt.sysAudio, onChange: v => { opt.sysAudio = v; saveOpt(); } }),
    scrB,
    h('div.rc-hint', 'Ekran i kamerka nagrywają się do osobnych plików: ekran ląduje na ścieżce wideo, kamerka nad nim jako okienko w rogu – możesz ją potem przesunąć, powiększyć albo wyciąć.'));
  el.replaceChildren(h('div.panel-scroll.rc-panel', vo, sc));
}
bus.on('project:changed', ({ reason }) => { if (root?.isConnected && !rec && ['voiceover', 'take-switch', 'undo', 'redo', 'load', 'media-remove'].includes(reason)) renderPanel(root); });
