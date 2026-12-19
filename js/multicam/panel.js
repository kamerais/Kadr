// Panel „Multikamera” (lewy panel stron Montaż i Cięcie): tworzenie grupy z zaznaczonych klipów
// (synchronizacja dźwiękiem), podgląd wszystkich kamer naraz, przełączanie klawiszami 1–9 / kliknięciem
// (na żywo w trakcie odtwarzania), auto-montaż wg tego, kto mówi.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { mediaRegistry } from '../core/media.js';
import { clipEnd } from '../core/model.js';
import { h, timecode, isTyping } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { button, select, segmented, slider, toast, confirmDialog } from '../ui/widgets.js';
import { audioLag, buildGroup, switchAngle, programAngle, dissolveGroup, speakerPlan, applyPlan, angleAt } from './core.js';

const SPS = 100;
let syncMode = localStorage.getItem('kadr.mc.sync') || 'audio';
let groupSel = null;
let creating = false; // „Nowa grupa” przy istniejących grupach
let ui = null; // {root, tiles:Map, offs:[], raf}

const groups = () => store.project.multicam || [];
const curGroup = () => creating ? null : (groups().find(g => g.id === groupSel) || groups()[0] || null);

export function renderMulticamPanel(el) {
  ensureCss();
  teardown();
  const root = h('div.mc-panel');
  el.replaceChildren(root);
  ui = { root, tiles: new Map(), offs: [], raf: 0, sig: '' };
  const rerender = () => { if (!root.isConnected) { teardown(); return; } const s = sigOf(); if (s !== ui.sig) build(); else updateLive(); };
  ui.offs.push(
    bus.on('project:changed', ({ reason }) => { if (reason !== 'live') rerender(); else updateLive(); }),
    bus.on('selection:changed', () => { if (!curGroup()) build(); }),
    bus.on('playhead:changed', () => { syncVideos(); updateLive(); }),
    bus.on('playback:state', ({ playing }) => { syncVideos(true); if (playing) loop(); }),
  );
  addEventListener('keydown', onKey);
  ui.offs.push(() => removeEventListener('keydown', onKey));
  build();
}

function teardown() {
  if (!ui) return;
  cancelAnimationFrame(ui.raf);
  ui.offs.forEach(f => f?.());
  for (const t of ui.tiles.values()) { t.video.pause(); t.video.removeAttribute('src'); t.video.load(); }
  ui = null;
}
const sigOf = () => { const g = curGroup(); return creating ? 'new' : g ? g.id + '|' + g.angles.map(a => a.id + a.name + a.mediaId).join(',') + '|' + groups().length : 'none'; };

function build() {
  if (!ui) return;
  const { root } = ui;
  for (const t of ui.tiles.values()) { t.video.pause(); t.video.removeAttribute('src'); t.video.load(); }
  ui.tiles.clear();
  ui.sig = sigOf();
  const g = curGroup();
  root.replaceChildren(g ? groupView(g) : createView());
  syncVideos(true);
  updateLive();
}

// ───────────────────────── tworzenie ─────────────────────────
function selectionSources() {
  const P = store.project, vids = [], auds = [];
  for (const id of store.selection) {
    const f = store.findClip(id); if (!f || f.clip.type !== 'media') continue;
    const m = P.media.find(x => x.id === f.clip.mediaId); if (!m) continue;
    if (f.track.kind === 'video' && m.kind === 'video' && !f.clip.mc) vids.push({ clip: f.clip, track: f.track, media: m, ti: P.tracks.indexOf(f.track) });
    else if (f.track.kind === 'audio' && !f.clip.link) auds.push({ clip: f.clip, track: f.track, media: m });
  }
  vids.sort((a, b) => a.ti - b.ti || a.clip.start - b.clip.start);
  return { vids, auds };
}

function createView() {
  const { vids, auds } = selectionSources();
  const list = h('ol.mc-sel', vids.map((v, i) => h('li', h('b', `Kamera ${i + 1}`), h('span', v.media.name), h('em', timecode(v.clip.duration, store.project.fps)))));
  const status = h('div.mc-status');
  const go = button('Utwórz multikamerę', () => create(status, go), { variant: 'primary', icon: 'multicam' });
  go.disabled = vids.length < 2;
  return h('div.mc-create',
    h('div.mc-hero', icon('multicam', 30), h('div', h('strong', 'Multikamera'), h('p', 'Podcast albo wywiad z kilku kamer: zsynchronizuj nagrania i przełączaj ujęcia na żywo, jak realizator.'))),
    h('ol.mc-steps',
      h('li', 'Połóż nagrania z każdej kamery na osi czasu (każde na swojej ścieżce albo jedno za drugim).'),
      h('li', 'Zaznacz je (Ctrl+klik). Możesz dołączyć osobne nagranie z rejestratora audio.'),
      h('li', 'Kliknij „Utwórz” – Kadr dopasuje je po dźwięku i zrobi ścieżkę programu.')),
    h('div.mc-field', h('span.mc-label', 'Synchronizacja'),
      segmented({ options: [{ value: 'audio', label: 'Po dźwięku' }, { value: 'timeline', label: 'Pozycja na osi' }], value: syncMode, onChange: v => { syncMode = v; localStorage.setItem('kadr.mc.sync', v); } })),
    h('div.mc-field', h('span.mc-label', `Zaznaczone kamery: ${vids.length}${auds.length ? ` · audio: ${auds.length}` : ''}`), vids.length ? list : h('p.mc-muted', 'Zaznacz co najmniej 2 klipy wideo.')),
    h('div.mc-row', go, groups().length ? button('Anuluj', () => { creating = false; build(); }, { variant: 'ghost' }) : null), status);
}

async function create(status, btn) {
  const { vids, auds } = selectionSources();
  if (vids.length < 2) return;
  if (vids.length > 9) return toast('Najwięcej 9 kamer w jednej grupie.', { kind: 'warn' });
  btn.disabled = true;
  // odniesienie: najdłuższe nagranie (zwykle kamera szeroka)
  const refIdx = vids.reduce((b, v, i) => v.clip.duration > vids[b].clip.duration ? i : b, 0);
  const ordered = [vids[refIdx], ...vids.filter((_, i) => i !== refIdx)];
  const sources = ordered.map(v => ({ clip: v.clip, track: v.track, lag: null }));
  const extra = auds.map(a => ({ clip: a.clip, lag: null }));
  const weak = [];
  if (syncMode === 'audio') {
    try {
      status.textContent = 'Analiza dźwięku kamer…';
      const { getPeaks } = await import('../audio/waveform.js');
      const refPk = await getPeaks(sources[0].clip.mediaId, SPS);
      if (!refPk.length) throw new Error('kamera odniesienia nie ma dźwięku');
      const all = [...sources.slice(1), ...extra];
      for (const [i, s] of all.entries()) {
        status.textContent = `Dopasowanie dźwięku ${i + 1}/${all.length}…`;
        const pk = await getPeaks(s.clip.mediaId, SPS);
        const r = pk.length ? audioLag(refPk, pk, SPS) : null;
        if (r && r.confidence >= 0.12) s.lag = r.lag; else weak.push(store.project.media.find(m => m.id === s.clip.mediaId)?.name || 'klip');
      }
    } catch (e) {
      console.warn('[multikamera]', e);
      toast('Synchronizacja po dźwięku nie wyszła (' + (e.message || e) + ') – używam pozycji na osi.', { kind: 'warn', ms: 5000 });
    }
  }
  let gid = null;
  store.update(p => {
    // klipy z projektu (po id – store.update działa na bieżącym obiekcie)
    const find = id => { for (const tr of p.tracks) { const c = tr.clips.find(x => x.id === id); if (c) return { clip: c, track: tr }; } return null; };
    const src = sources.map(s => ({ ...find(s.clip.id), lag: s.lag })).filter(s => s.clip);
    const ex = extra.map(s => ({ ...find(s.clip.id), lag: s.lag })).filter(s => s.clip);
    const g = buildGroup(p, src, { name: 'Multikamera ' + ((p.multicam?.length || 0) + 1), audioClips: ex });
    gid = g.id;
  }, 'multicam-create');
  groupSel = gid; creating = false;
  store.select([]);
  status.textContent = '';
  if (weak.length) toast(`Nie rozpoznałem wspólnego dźwięku dla: ${weak.join(', ')} – zostawiłem ich pozycję z osi. Możesz je przesunąć ręcznie.`, { kind: 'warn', ms: 7000 });
  else toast('Multikamera gotowa. Klawisze 1–9 przełączają kamery.', { kind: 'ok' });
}

// ───────────────────────── widok grupy ─────────────────────────
function groupView(g) {
  const head = h('div.mc-head',
    groups().length > 1 ? select({ options: groups().map(x => ({ value: x.id, label: x.name })), value: g.id, onChange: v => { groupSel = v; build(); } }) : h('strong.mc-title', g.name),
    h('span.mc-muted', `${g.angles.length} kamer · ${timecode(g.duration, store.project.fps)}`));
  const n = g.angles.length, cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  const grid = h('div.mc-grid', { style: { gridTemplateColumns: `repeat(${cols}, 1fr)` } });
  for (const a of g.angles) {
    const video = h('video', { muted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true });
    video.muted = true;
    const url = mediaRegistry.previewUrl(a.mediaId);
    if (url) video.src = url;
    const name = h('input.mc-name', { type: 'text', value: a.name, spellcheck: false, title: 'Nazwa kamery' });
    name.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); });
    name.addEventListener('click', e => e.stopPropagation());
    name.addEventListener('change', () => renameAngle(g.id, a.id, name.value.trim()));
    const tile = h('button.mc-tile', { type: 'button', title: `Przełącz na ${a.name} (${a.n})` },
      h('div.mc-video', video, h('div.mc-off', 'brak obrazu')),
      h('div.mc-foot', h('kbd', String(a.n)), name));
    tile.addEventListener('click', () => doSwitch(a.id));
    grid.append(tile);
    ui.tiles.set(a.id, { tile, video, angle: a });
  }
  const live = h('div.mc-hint', icon('info', 13), h('span', 'Klawisze 1–9 lub klik w kamerę. W trakcie odtwarzania – cięcie w tej chwili (na żywo); w pauzie – zmiana bieżącego ujęcia.'));

  // auto-montaż
  const wideOpts = [{ value: '', label: 'Brak (zostaje ostatnia osoba)' }, ...g.angles.map(a => ({ value: a.id, label: a.name }))];
  let wide = localStorage.getItem('kadr.mc.wide.' + g.id) || '', minShot = +(localStorage.getItem('kadr.mc.min') || 2.5);
  const autoStatus = h('div.mc-status');
  const auto = h('div.mc-auto',
    h('div.mc-sub', icon('sparkles', 13), 'Auto-montaż wg mówiącego'),
    h('p.mc-muted', 'Kadr słucha dźwięku każdej kamery i pokazuje tego, kto mówi. Działa najlepiej, gdy każda kamera nagrywa głównie „swoją” osobę.'),
    select({ label: 'Kamera szeroka (rozmowa naraz / cisza)', options: wideOpts, value: wide, onChange: v => { wide = v; localStorage.setItem('kadr.mc.wide.' + g.id, v); } }),
    slider({ label: 'Najkrótsze ujęcie', min: 0.8, max: 8, step: 0.1, value: minShot, defaultValue: 2.5, unit: ' s', onCommit: v => { minShot = v; localStorage.setItem('kadr.mc.min', v); }, onInput: v => { minShot = v; } }),
    button('Ułóż ujęcia automatycznie', async () => {
      autoStatus.textContent = 'Analiza dźwięku…';
      try {
        const { getPeaks } = await import('../audio/waveform.js');
        const levels = new Map();
        for (const a of g.angles) levels.set(a.id, await getPeaks(a.mediaId, SPS));
        const plan = speakerPlan(g, levels, { sps: SPS, minShot, wideId: wide || null });
        if (!plan) { autoStatus.textContent = ''; return toast('Kamery nie mają dźwięku – auto-montaż niemożliwy.', { kind: 'warn' }); }
        store.update(p => { const gg = p.multicam.find(x => x.id === g.id); if (gg) applyPlan(p, gg, plan); }, 'multicam-auto');
        autoStatus.textContent = '';
        toast(`Ułożono ${plan.length} ujęć. Popraw je klawiszami 1–9 albo cofnij (Ctrl+Z).`, { kind: 'ok', ms: 4000 });
      } catch (e) { autoStatus.textContent = ''; toast('Auto-montaż nie powiódł się: ' + (e.message || e), { kind: 'error' }); }
    }, { icon: 'sparkles' }), autoStatus);

  const tools = h('div.mc-tools',
    button('Zaznacz ujęcia', () => { const tr = store.project.tracks.find(t => t.id === g.trackId); store.select(tr ? tr.clips.filter(c => c.mc?.groupId === g.id).map(c => c.id) : []); }, { small: true, icon: 'pointer' }),
    button('Nowa grupa', () => { creating = true; build(); }, { small: true, icon: 'plus' }),
    button('Rozbij', async () => {
      if (!(await confirmDialog('Rozbić multikamerę?', 'Ujęcia zostaną na osi jako zwykłe klipy – stracisz tylko szybkie przełączanie kamer.', 'Rozbij'))) return;
      store.update(p => dissolveGroup(p, g.id), 'multicam-dissolve'); groupSel = null;
    }, { small: true, icon: 'split', variant: 'ghost' }));
  return h('div.mc-group', head, grid, live, auto, tools);
}

function renameAngle(gid, aid, name) {
  if (!name) return;
  store.update(p => {
    const g = p.multicam?.find(x => x.id === gid), a = g?.angles.find(x => x.id === aid); if (!a) return;
    a.name = name;
    for (const tr of p.tracks) for (const c of tr.clips) if (c.mc?.angleId === aid) c.name = name;
  }, 'multicam-rename');
}

function doSwitch(angleId) {
  const g = curGroup(); if (!g) return;
  const t = store.playhead;
  if (t < g.start || t >= g.start + g.duration) return toast('Głowica jest poza multikamerą.', { kind: 'warn' });
  let res = null;
  store.update(p => { res = switchAngle(p, g.id, angleId, t, store.playing ? 'cut' : 'replace'); }, 'multicam-switch');
  if (res && !res.covered && !res.same) toast('Ta kamera nie nagrywała w całym ujęciu – część pokaże stopklatkę.', { kind: 'warn' });
  flash(angleId);
}
function flash(angleId) {
  const t = ui?.tiles.get(angleId)?.tile; if (!t) return;
  t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
}

function onKey(e) {
  if (!ui?.root.isConnected) { teardown(); return; }
  if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (document.querySelector('#modal-root .k-backdrop, .home:not([hidden])')) return;
  const m = /^Digit([1-9])$|^Numpad([1-9])$/.exec(e.code); if (!m) return;
  const g = curGroup(); const a = g?.angles.find(x => x.n === +(m[1] || m[2]));
  if (!a) return;
  e.preventDefault(); e.stopPropagation();
  doSwitch(a.id);
}

// ───────────────────────── odtwarzanie podglądów ─────────────────────────
function syncVideos(force = false) {
  const g = curGroup(); if (!ui || !g) return;
  const gt = store.playhead - g.start;
  for (const { video, angle, tile } of ui.tiles.values()) {
    const ok = gt >= angle.from && gt < angle.to;
    tile.classList.toggle('nosig', !ok);
    if (!ok) { if (!video.paused) video.pause(); continue; }
    const target = angle.offset + gt;
    if (store.playing) {
      if (force || Math.abs(video.currentTime - target) > 0.3) video.currentTime = target;
      if (video.paused) video.play().catch(() => {});
    } else {
      if (!video.paused) video.pause();
      if (force || Math.abs(video.currentTime - target) > 0.5 / (store.project.fps || 30)) video.currentTime = target;
    }
  }
}
function loop() {
  if (!ui) return;
  cancelAnimationFrame(ui.raf);
  let last = 0;
  const tick = now => {
    if (!ui || !store.playing) return;
    if (now - last > 400) { last = now; syncVideos(); }
    ui.raf = requestAnimationFrame(tick);
  };
  ui.raf = requestAnimationFrame(tick);
}
function updateLive() {
  const g = curGroup(); if (!ui || !g) return;
  const live = programAngle(store.project, g, store.playhead);
  for (const [id, t] of ui.tiles) t.tile.classList.toggle('live', id === live);
}

let cssDone = false;
function ensureCss() {
  if (cssDone) return; cssDone = true;
  if (!document.querySelector('link[href$="css/pro.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../css/pro.css', import.meta.url).href }));
}
export { angleAt };
