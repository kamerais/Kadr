// Inspektor: sekcje „Prędkość” (stała prędkość, rampy prędkości na keyframe'ach 'speed') i „Stabilizacja”.
// Montowane przez inspector.js: renderTimeSections(el, clip, {stabilize}).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { valueAt, speedAt, hasSpeedRamp, sourceTimeAt, clipEnd, MIN_SPEED } from '../core/model.js';
import { h, fmtNum, rafBatch } from './util.js';
import { icon } from './icons.js';
import { slider, section, button, iconButton, segmented, toast } from './widgets.js';
import { transport } from './transportctl.js';
import * as E from './edit.js';
import { getExactFrame } from '../engine/frameSource.js';
import { corrections } from '../engine/stabilize.js';

const EPS = 1e-6;
const MAX_UI_SPEED = 8;
const halfFrame = () => 0.5 / (store.project.fps || 30);
const getClip = (p, id) => E.trackOf(p, id)?.clips.find(c => c.id === id);
const localT = clip => Math.min(Math.max(store.playhead - clip.start, 0), clip.duration);
const inClip = clip => store.playhead >= clip.start - 1e-6 && store.playhead <= clipEnd(clip) + 1e-6;
const fmtSpeed = v => fmtNum(v, v < 1 ? 2 : 1) + '×';
let mode = localStorage.getItem('kadr.speed.mode') || 'ripple'; // 'ripple' – zmień długość, 'keep' – zachowaj długość

// ───────────────────────────── mutacje prędkości ─────────────────────────────
/** Klip + połączone (obraz ↔ dźwięk) – prędkość zawsze wspólna. */
const group = (p, id) => { const c = getClip(p, id); return c ? [c, ...E.linkedOf(p, c)] : []; };

/** Zdjęcie stanu przed gestem: długości i początki klipów na ścieżkach grupy. */
function snapshot(p, id) {
  const cs = group(p, id);
  const tracks = new Set(cs.map(c => E.trackOf(p, c.id)));
  const starts = new Map();
  for (const tr of tracks) for (const c of tr.clips) starts.set(c.id, c.start);
  return { ids: cs.map(c => c.id), end: clipEnd(cs[0]), speed: cs[0].speed || 1, duration: cs[0].duration, starts, tracks: [...tracks].map(t => t.id) };
}
/** Ustawia stałą prędkość (z migawki `o`) – w trybie ripple zmienia długość i przesuwa dalsze klipy. */
function applyConstant(p, o, v) {
  v = Math.min(MAX_UI_SPEED * 2, Math.max(MIN_SPEED, v));
  for (const [cid, st] of o.starts) { const c = E.trackOf(p, cid)?.clips.find(c => c.id === cid); if (c) c.start = st; }
  let dur = mode === 'ripple' ? o.duration * o.speed / v : o.duration;
  for (const id of o.ids) {
    const c = getClip(p, id); if (!c) continue;
    if (c.keyframes) delete c.keyframes.speed;
    c.speed = +v.toFixed(4); c.duration = o.duration;
    const max = E.maxSourceDur(p, c);
    dur = Math.max(1 / (p.fps || 30), Math.min(dur, max));
  }
  for (const id of o.ids) { const c = getClip(p, id); if (c) clampTransition(c, dur); }
  const delta = dur - o.duration;
  if (mode === 'ripple' && Math.abs(delta) > EPS) {
    for (const tid of o.tracks) {
      const tr = p.tracks.find(t => t.id === tid); if (!tr) continue;
      for (const c of tr.clips) if (!o.ids.includes(c.id) && o.starts.get(c.id) >= o.end - EPS) c.start = Math.max(0, o.starts.get(c.id) + delta);
    }
  } else if (delta < -EPS) { /* zachowaj długość, ale źródła zabrakło – klip się skraca */ }
  for (const id of o.ids) { const c = getClip(p, id); if (c) c.duration = dur; }
  for (const tid of o.tracks) { const tr = p.tracks.find(t => t.id === tid); if (tr) E.sortTrack(tr); }
}
const clampTransition = (c, dur) => { if (c.transitionIn) c.transitionIn.duration = Math.min(c.transitionIn.duration, dur); };

/** Klipy, w których źródła nie starcza do końca (rampa) – skróć do dostępnego materiału. */
function fitToSource(p, ids) {
  for (const id of ids) {
    const c = getClip(p, id); if (!c) continue;
    const max = E.maxSourceDur(p, c);
    if (c.duration > max + EPS) c.duration = Math.max(1 / (p.fps || 30), max);
  }
}
/** Ustawia keyframe'y prędkości w całej grupie. */
function setRamp(p, id, keys) {
  const cs = group(p, id);
  for (const c of cs) {
    c.keyframes ||= {};
    if (keys?.length) c.keyframes.speed = keys.map(k => ({ t: +k.t.toFixed(5), v: +Math.max(MIN_SPEED, k.v).toFixed(4), ease: k.ease || 'easeInOut' }));
    else delete c.keyframes.speed;
  }
  fitToSource(p, cs.map(c => c.id));
}

// Gotowe rampy: punkty jako (ułamek długości, mnożnik prędkości bazowej).
const RAMPS = [
  { id: 'slow-mid', label: 'Zwolnij w środku', pts: [[0, 1], [0.32, 0.3], [0.68, 0.3], [1, 1]] },
  { id: 'fast-mid', label: 'Przyspiesz w środku', pts: [[0, 1], [0.3, 3], [0.7, 3], [1, 1]] },
  { id: 'accel', label: 'Rozpędzenie', pts: [[0, 0.5], [1, 2.5]] },
  { id: 'decel', label: 'Hamowanie', pts: [[0, 2.5], [1, 0.5]] },
];
function applyPreset(id, preset, around) {
  store.update(p => {
    const c = getClip(p, id); if (!c) return;
    const base = c.speed || 1, d = c.duration;
    let keys;
    if (around) {
      // Zwolnienie wokół głowicy: płynne zejście do 25% i powrót (±0,6 s)
      const lt = localT(c), r = Math.min(0.6, d / 3);
      keys = [[lt - 2 * r, 1], [lt - r * 0.35, 0.25], [lt + r * 0.35, 0.25], [lt + 2 * r, 1]].filter(([t]) => t > EPS && t < d - EPS).map(([t, m]) => ({ t, v: base * m }));
      if (!keys.length) keys = [{ t: lt, v: base * 0.25 }];
    } else keys = preset.pts.map(([f, m]) => ({ t: f * d, v: base * m }));
    setRamp(p, id, keys);
  }, 'speed-ramp');
}
function toggleKey(id) {
  store.update(p => {
    const c = getClip(p, id); if (!c) return;
    const lt = localT(c), kf = [...(c.keyframes?.speed || [])];
    const i = kf.findIndex(f => Math.abs(f.t - lt) < halfFrame());
    if (i >= 0) { const v = speedAt(c, lt); kf.splice(i, 1); if (!kf.length) for (const g of group(p, id)) g.speed = +v.toFixed(4); }
    else { kf.push({ t: lt, v: speedAt(c, lt), ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t); }
    setRamp(p, id, kf);
  }, 'speed-key');
}
function clearRamp(id) {
  store.update(p => {
    const c = getClip(p, id); if (!c) return;
    const v = speedAt(c, localT(c));
    for (const g of group(p, id)) g.speed = +v.toFixed(4);
    setRamp(p, id, null);
  }, 'speed-ramp');
}
/** Suwak przy aktywnej rampie: edytuje (lub tworzy) klucz w bieżącej klatce. */
function setKeyLive(p, id, v) {
  const c = getClip(p, id); if (!c) return;
  const lt = localT(c), kf = (c.keyframes?.speed || []).map(f => ({ ...f }));
  const k = kf.find(f => Math.abs(f.t - lt) < halfFrame());
  if (k) k.v = v; else { kf.push({ t: lt, v, ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t); }
  setRamp(p, id, kf);
}

// ───────────────────────────── UI ─────────────────────────────
export function renderTimeSections(el, clip, { stabilize = true } = {}) {
  const p = store.project, id = clip.id, track = E.trackOf(p, id), locked = !!track?.locked;
  const media = E.mediaOf(p, clip);
  if (clip.type !== 'media' || !media || media.kind === 'image') { el.replaceChildren(); return; }
  const nodes = [speedSection(clip, locked)];
  if (stabilize && media.kind === 'video') nodes.push(stabSection(clip, locked));
  el.replaceChildren(...nodes);
}

function speedSection(clip, locked) {
  const id = clip.id, ramp = hasSpeedRamp(clip);
  const sec = section('Prędkość', {
    actions: [iconButton('reset', () => store.update(p => {
      const o = snapshot(p, id); applyConstant(p, o, 1); setRamp(p, id, null);
    }, 'speed'), { title: 'Przywróć 100% (bez rampy)', size: 14 })],
  });
  let gesture = null;
  const prev = iconButton('chevL', () => jump(-1), { title: 'Poprzedni klucz prędkości', size: 12, cls: 'kf-nav' });
  const diamond = iconButton('diamond', () => toggleKey(id), { title: 'Dodaj/usuń klucz rampy prędkości w głowicy', size: 13, cls: 'kf-btn' });
  const next = iconButton('chevR', () => jump(1), { title: 'Następny klucz prędkości', size: 12, cls: 'kf-nav' });
  const jump = dir => {
    const c = getClip(store.project, id); if (!c) return;
    const kf = c.keyframes?.speed || [], lt = store.playhead - c.start;
    const cand = dir > 0 ? kf.find(f => f.t > lt + halfFrame()) : [...kf].reverse().find(f => f.t < lt - halfFrame());
    if (cand) transport.seek(c.start + cand.t);
  };
  const sl = slider({
    label: ramp ? 'Prędkość w głowicy' : 'Prędkość', min: 0.1, max: MAX_UI_SPEED, step: 0.05, format: fmtSpeed,
    value: speedAt(clip, localT(clip)), defaultValue: 1,
    onStart: () => { store.beginGesture(); gesture = snapshot(store.project, id); },
    onInput: v => store.live(p => { if (hasSpeedRamp(getClip(p, id))) setKeyLive(p, id, v); else applyConstant(p, gesture || snapshot(p, id), v); }),
    onCommit: () => { store.commitGesture(); gesture = null; bus.emit('project:changed', { reason: 'gesture' }); },
    extra: h('span.kf-ctrl', prev, diamond, next),
  });
  if (locked) sl.input.disabled = true;
  sec.append(sl);

  if (!ramp) {
    const presets = h('div.spd-presets', [0.25, 0.5, 1, 2, 4].map(v => {
      const b = button(fmtSpeed(v), () => store.update(p => applyConstant(p, snapshot(p, id), v), 'speed'), { small: true });
      if (Math.abs((clip.speed || 1) - v) < 1e-3) b.classList.add('on');
      b.disabled = locked; return b;
    }));
    const seg = segmented({
      value: mode, onChange: v => { mode = v; localStorage.setItem('kadr.speed.mode', v); },
      options: [
        { value: 'ripple', label: 'Zmień długość', title: 'Ten sam fragment materiału – klip się wydłuża/skraca, dalsze klipy na ścieżce przesuwają się' },
        { value: 'keep', label: 'Zachowaj długość', title: 'Klip zostaje tej samej długości na osi – zmienia się, ile materiału obejmuje' },
      ],
    });
    sec.append(presets, h('div.spd-mode', seg));
  }

  // Rampy
  const rampBox = h('div.spd-ramps', h('div.spd-sub', icon('wave', 13), h('span', 'Rampy prędkości')));
  const grid = h('div.spd-ramp-grid', RAMPS.map(r => {
    const b = button(r.label, () => applyPreset(id, r, false), { small: true, title: 'Płynna zmiana prędkości na całej długości klipu' });
    b.prepend(rampIcon(r.pts)); b.disabled = locked; return b;
  }));
  const around = button('Zwolnij przy głowicy', () => applyPreset(id, null, true), { small: true, icon: 'clock', title: 'Płynne zwolnienie do 25% wokół głowicy (±0,6 s)' });
  around.disabled = locked;
  grid.append(around);
  rampBox.append(grid);
  if (ramp) {
    rampBox.append(rampGraph(clip), h('div.k-row', button('Usuń rampę', () => clearRamp(id), { small: true, icon: 'trash', title: 'Zostaw stałą prędkość z bieżącej klatki' })));
  }
  const srcLen = Math.max(0, sourceTimeAt(clip, clip.duration) - (clip.in || 0));
  const info = h('p.insp-hint.spd-info', icon('info', 12),
    `Materiał ${fmtNum(srcLen, 2)} s → na osi ${fmtNum(clip.duration, 2)} s.` + (E.linkedOf(store.project, clip).length ? ' Połączony dźwięk zmienia prędkość razem z obrazem.' : '')
    + (ramp ? ' Klucze rampy dodajesz w miejscu głowicy (◆), suwak edytuje klucz w bieżącej klatce.' : ''));
  sec.append(rampBox, info);

  const refresh = rafBatch(() => {
    if (!sec.isConnected) { bus.off('playhead:changed', refresh); bus.off('project:changed', onLive); return; }
    const c = getClip(store.project, id); if (!c) return;
    const kf = c.keyframes?.speed || [], lt = store.playhead - c.start;
    sl.setValue(speedAt(c, localT(c)));
    diamond.classList.toggle('on', kf.some(f => Math.abs(f.t - lt) < halfFrame()));
    diamond.classList.toggle('has', kf.length > 0);
    diamond.disabled = locked || !inClip(c);
    prev.disabled = !kf.some(f => f.t < lt - halfFrame());
    next.disabled = !kf.some(f => f.t > lt + halfFrame());
    sl.classList.toggle('animated', kf.length > 0);
    sec.querySelector('.spd-graph')?.redraw?.(c);
  });
  const onLive = ({ reason }) => { if (reason === 'live') refresh(); };
  bus.on('playhead:changed', refresh);
  bus.on('project:changed', onLive);
  refresh();
  return sec;
}

function rampIcon(pts) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 14'); svg.setAttribute('class', 'spd-ramp-ic');
  const mx = Math.max(...pts.map(q => q[1])), mn = Math.min(...pts.map(q => q[1]));
  const y = v => 12 - (mx === mn ? 0.5 : (v - mn) / (mx - mn)) * 10;
  const path = document.createElementNS(ns, 'path');
  let d = `M1 ${y(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]]; const xa = 1 + a[0] * 22, xb = 1 + b[0] * 22, xm = (xa + xb) / 2; d += ` C${xm} ${y(a[1])} ${xm} ${y(b[1])} ${xb} ${y(b[1])}`; }
  path.setAttribute('d', d); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.6');
  svg.append(path);
  return svg;
}

/** Wykres prędkości klipu (krzywa rampy + głowica). Klik = przejście do miejsca. */
function rampGraph(clip) {
  const cv = h('canvas.spd-graph', { title: 'Krzywa prędkości – kliknij, aby przejść w to miejsce' });
  let cur = clip;
  cv.redraw = c => { cur = c || cur; draw(); };
  const draw = () => {
    const c = cur, dpr = devicePixelRatio || 1, W = Math.max(60, cv.clientWidth * dpr || 280), H = 64 * dpr;
    if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H;
    const g = cv.getContext('2d'); g.clearRect(0, 0, W, H);
    const n = 120, vals = Array.from({ length: n + 1 }, (_, i) => speedAt(c, c.duration * i / n));
    const mx = Math.max(1.2, ...vals) * 1.1;
    const y = v => H - 4 * dpr - (Math.log(v / 0.1) / Math.log(mx / 0.1)) * (H - 10 * dpr);
    g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = dpr; g.setLineDash([3 * dpr, 3 * dpr]);
    g.beginPath(); g.moveTo(0, y(1)); g.lineTo(W, y(1)); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(167,173,186,.7)'; g.font = `${9 * dpr}px sans-serif`; g.fillText('1×', 3 * dpr, y(1) - 3 * dpr);
    g.strokeStyle = getComputedStyle(cv).getPropertyValue('--warn') || '#ffb44d'; g.lineWidth = 2 * dpr; g.beginPath();
    vals.forEach((v, i) => { const x = i / n * W; i ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); }); g.stroke();
    g.fillStyle = '#fff';
    for (const f of c.keyframes?.speed || []) { const x = f.t / c.duration * W, yy = y(f.v); g.beginPath(); g.moveTo(x, yy - 4 * dpr); g.lineTo(x + 4 * dpr, yy); g.lineTo(x, yy + 4 * dpr); g.lineTo(x - 4 * dpr, yy); g.fill(); }
    const lt = store.playhead - c.start;
    if (lt >= 0 && lt <= c.duration) { g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(lt / c.duration * W, 0, dpr, H); }
  };
  cv.addEventListener('click', e => { const r = cv.getBoundingClientRect(); transport.seek(cur.start + (e.clientX - r.left) / r.width * cur.duration); });
  requestAnimationFrame(draw);
  return cv;
}

// ───────────────────────────── stabilizacja ─────────────────────────────
const jobs = new Map();       // clipId -> {progress, abort}
const results = new Map();    // mediaId|t0|t1|fps -> data

function stabSection(clip, locked) {
  const id = clip.id, st = clip.stabilize || null, data = st?.data;
  const sec = section('Stabilizacja');
  const job = jobs.get(id);
  const bar = h('div.stab-bar', h('div.stab-fill'));
  const status = h('p.stab-status');
  const setProgress = (f, text) => { bar.hidden = f == null; bar.firstChild.style.width = Math.round((f || 0) * 100) + '%'; if (text != null) status.textContent = text; };

  const analyzeBtn = button(job ? 'Przerwij' : data ? 'Analizuj ponownie' : 'Analizuj ruch', () => {
    const j = jobs.get(id);
    if (j) { j.abort.abort(); return; }
    runAnalysis(id);
  }, { small: true, icon: job ? 'close' : 'scope', variant: data || job ? 'default' : 'primary' });
  analyzeBtn.disabled = locked;

  const enabled = h('label.stab-toggle', h('input', { type: 'checkbox', checked: !!st?.enabled, disabled: !data || locked }), h('span', 'Stabilizuj obraz'));
  enabled.firstChild.addEventListener('change', e => store.update(p => { for (const c of group(p, id)) if (c.stabilize && E.trackOf(p, c.id)?.kind === 'video') c.stabilize.enabled = e.target.checked; }, 'stabilize'));

  const strength = slider({
    label: 'Wygładzenie', min: 0, max: 1, step: 0.01, value: st?.strength ?? 0.6, defaultValue: 0.6, format: v => Math.round(v * 100) + '%',
    onStart: () => store.beginGesture(),
    onInput: v => store.live(p => { const c = getClip(p, id); if (c?.stabilize) c.stabilize.strength = v; }),
    onCommit: () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); },
  });
  const zoomAuto = st?.zoom == null || st.zoom === 'auto';
  const zoomSeg = segmented({
    value: zoomAuto ? 'auto' : 'manual',
    options: [{ value: 'auto', label: 'Auto', title: 'Przybliż tylko tyle, by nie było widać krawędzi' }, { value: 'manual', label: 'Ręcznie' }],
    onChange: v => store.update(p => { const c = getClip(p, id); if (c?.stabilize) c.stabilize.zoom = v === 'auto' ? 'auto' : +(corrections(c.stabilize)?.autoZoom || 1.1).toFixed(3); }, 'stabilize'),
  });
  const zoom = slider({
    label: 'Przybliżenie', min: 1, max: 1.6, step: 0.01, value: zoomAuto ? (data ? corrections(st)?.autoZoom || 1 : 1) : +st.zoom, defaultValue: 1.1,
    format: v => Math.round(v * 100) + '%',
    onStart: () => store.beginGesture(),
    onInput: v => store.live(p => { const c = getClip(p, id); if (c?.stabilize) c.stabilize.zoom = v; }),
    onCommit: () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); },
  });
  for (const s of [strength, zoom]) s.input.disabled = !data || locked;
  if (zoomAuto) zoom.input.disabled = true;

  sec.append(h('div.k-row.stab-head', enabled, analyzeBtn), bar, status);
  if (data) sec.append(strength, h('div.stab-zoom', h('span.k-label', 'Kadrowanie'), zoomSeg), zoom);
  sec.append(h('p.insp-hint', icon('info', 12), 'Analiza śledzi drgania kamery (przesunięcie i obrót) i wygładza je. Obraz jest lekko przybliżany, żeby ukryć krawędzie – większe wygładzenie = większe przybliżenie.'));

  if (job) { setProgress(job.progress, 'Analiza ruchu… ' + Math.round(job.progress * 100) + '%'); job.onProgress = f => { if (bar.isConnected) setProgress(f, 'Analiza ruchu… ' + Math.round(f * 100) + '%'); }; }
  else {
    setProgress(null);
    if (data) {
      const c = corrections(st), mx = c ? Math.max(...c.cx.map(Math.abs), ...c.cy.map(Math.abs)) : 0;
      const t1 = data.t0 + data.n / data.fps, need = sourceTimeAt(clip, clip.duration);
      status.textContent = `Przeanalizowano ${data.n} klatek · korekta do ${fmtNum(mx * 100, 1)}% kadru` +
        (clip.in < data.t0 - 0.05 || need > t1 + 0.1 ? ' · klip wykracza poza analizę – analizuj ponownie' : '');
    } else status.textContent = 'Najpierw przeanalizuj ruch w klipie.';
  }
  return sec;
}

async function runAnalysis(id) {
  const p = store.project, clip = getClip(p, id); if (!clip) return;
  const m = E.mediaOf(p, clip); if (!m) return;
  const fpsP = p.fps || 30;
  const t0 = Math.max(0, clip.in || 0);
  const t1 = Math.min(m.duration || Infinity, sourceTimeAt(clip, clip.duration));
  let fps = fpsP;
  if ((t1 - t0) * fps > 9000) fps = 9000 / (t1 - t0); // bardzo długie klipy – rzadsze próbkowanie
  const key = [m.id, t0.toFixed(3), t1.toFixed(3), fps.toFixed(3)].join('|');
  const job = { progress: 0, abort: new AbortController(), onProgress: null };
  jobs.set(id, job);
  bus.emit('project:changed', { reason: 'stabilize-job' }); // przerysuj inspektor (przycisk „Przerwij”)
  try {
    let data = results.get(key);
    if (!data) {
      data = await analyzeMotion(m.id, t0, t1, fps, f => { job.progress = f; job.onProgress?.(f); }, job.abort.signal);
      results.set(key, data);
    }
    store.update(pp => {
      for (const c of group(pp, id)) {
        if (E.trackOf(pp, c.id)?.kind !== 'video') continue;
        c.stabilize = { enabled: true, strength: c.stabilize?.strength ?? 0.6, zoom: c.stabilize?.zoom ?? 'auto', data };
      }
    }, 'stabilize');
    toast('Stabilizacja gotowa', { kind: 'ok' });
  } catch (e) {
    if (e?.name !== 'AbortError') { console.warn('[stabilizacja]', e); toast('Nie udało się przeanalizować ruchu: ' + (e?.message || e), { kind: 'error', ms: 4000 }); }
  } finally {
    jobs.delete(id);
    bus.emit('project:changed', { reason: 'stabilize-job' });
  }
}

// ── analiza ruchu: dopasowanie bloków na szarych klatkach w niskiej rozdzielczości ──
const AW = 256;
/** Analizuje [t0, t1) źródła. Zwraca {mediaId, t0, fps, n, tx[], ty[], ta[]} (skumulowany ruch treści). */
export async function analyzeMotion(mediaId, t0, t1, fps, onProgress, signal) {
  const n = Math.max(2, Math.round((t1 - t0) * fps));
  let AH = 0, cv = null, g = null, prev = null;
  const tx = [0], ty = [0], ta = [0];
  let lastYield = performance.now();
  for (let k = 0; k < n; k++) {
    if (signal?.aborted) throw new DOMException('przerwano', 'AbortError');
    const f = await getExactFrame(mediaId, t0 + (k + 0.25) / fps, { slot: 'stab' });
    if (!f) throw new Error('brak klatki ' + k);
    try {
      if (!cv) { AH = Math.max(32, Math.round(AW * f.height / f.width / 2) * 2); cv = new OffscreenCanvas(AW, AH); g = cv.getContext('2d', { willReadFrequently: true }); }
      g.drawImage(f.image, 0, 0, AW, AH);
    } finally { f.close?.(); }
    const d = g.getImageData(0, 0, AW, AH).data, cur = new Float32Array(AW * AH);
    for (let i = 0, j = 0; j < cur.length; i += 4, j++) cur[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    if (prev) {
      const v = estimate(prev, cur, AW, AH);
      tx.push(tx[k - 1] + v.x / AW); ty.push(ty[k - 1] + v.y / AH); ta.push(ta[k - 1] + v.a);
    }
    prev = cur;
    onProgress?.((k + 1) / n);
    if (performance.now() - lastYield > 30) { await new Promise(r => setTimeout(r, 0)); lastYield = performance.now(); }
  }
  const r = a => a.map(v => Math.round(v * 1e5) / 1e5);
  return { mediaId, t0: +t0.toFixed(4), fps: +fps.toFixed(4), n: tx.length, tx: r(tx), ty: r(ty), ta: r(ta) };
}

function half(src, w, h) {
  const w2 = w >> 1, h2 = h >> 1, out = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    const i = 2 * y * w + 2 * x;
    out[y * w2 + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) * 0.25;
  }
  return out;
}
/** Średni błąd bezwzględny dla przesunięcia (dx,dy): cur(x) vs prev(x - d), w prostokącie [x0,x1)×[y0,y1). */
function sad(prev, cur, w, dx, dy, x0, y0, x1, y1, stride) {
  let s = 0, n = 0;
  for (let y = y0; y < y1; y += stride) {
    const rc = y * w, rp = (y - dy) * w - dx;
    for (let x = x0; x < x1; x += stride) { s += Math.abs(cur[rc + x] - prev[rp + x]); n++; }
  }
  return s / n;
}
/** Najlepsze przesunięcie w oknie ±r wokół (cx,cy) + dokładność podpikselowa (parabola). */
function search(prev, cur, w, h, cx, cy, r, rect, stride) {
  const [x0, y0, x1, y1] = rect;
  let best = Infinity, bx = cx, by = cy;
  const m = new Map();
  for (let dy = cy - r; dy <= cy + r; dy++) for (let dx = cx - r; dx <= cx + r; dx++) {
    if (x0 - dx < 0 || x1 - dx > w || y0 - dy < 0 || y1 - dy > h) continue;
    const s = sad(prev, cur, w, dx, dy, x0, y0, x1, y1, stride);
    m.set(dx + ',' + dy, s);
    if (s < best) { best = s; bx = dx; by = dy; }
  }
  const sub = (a, b, c) => { const den = a - 2 * b + c; return den > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0; };
  const at = (x, y) => m.get(x + ',' + y);
  const l = at(bx - 1, by), rr = at(bx + 1, by), u = at(bx, by - 1), dd = at(bx, by + 1);
  return { x: bx + (l != null && rr != null ? sub(l, best, rr) : 0), y: by + (u != null && dd != null ? sub(u, best, dd) : 0), ix: bx, iy: by, err: best };
}
function estimate(prev, cur, w, h) {
  // 1) pół rozdzielczości: szukanie globalne ±14 px (≈ ±11% szerokości kadru)
  const w2 = w >> 1, h2 = h >> 1, p2 = half(prev, w, h), c2 = half(cur, w, h), R = 14;
  const g = search(p2, c2, w2, h2, 0, 0, R, [R, R, w2 - R, h2 - R], 2);
  // 2) pełna rozdzielczość: dopracowanie ±2
  const M = 2 * R + 4;
  const f = search(prev, cur, w, h, g.ix * 2, g.iy * 2, 2, [M, M, w - M, h - M], 1);
  // 3) obrót: bloki 5×3, odchyłki od ruchu globalnego → kąt (małe kąty, mediana-odporne)
  const B = 14, pts = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) {
    const cx = Math.round(M + B + (w - 2 * M - 2 * B) * i / 4), cy = Math.round(M + B + (h - 2 * M - 2 * B) * j / 2);
    const rect = [cx - B, cy - B, cx + B, cy + B];
    // tekstura bloku (bez tekstury dopasowanie jest niepewne)
    let mean = 0, vv = 0, cnt = 0;
    for (let y = rect[1]; y < rect[3]; y += 2) for (let x = rect[0]; x < rect[2]; x += 2) { const v = cur[y * w + x]; mean += v; vv += v * v; cnt++; }
    mean /= cnt; if (vv / cnt - mean * mean < 60) continue;
    const b = search(prev, cur, w, h, f.ix, f.iy, 3, rect, 1);
    pts.push({ px: cx - w / 2, py: cy - h / 2, rx: b.x - f.x, ry: b.y - f.y });
  }
  let a = 0;
  if (pts.length >= 6) {
    const angs = pts.filter(q => Math.hypot(q.px, q.py) > w * 0.15).map(q => (q.px * q.ry - q.py * q.rx) / (q.px * q.px + q.py * q.py));
    if (angs.length >= 5) {
      angs.sort((x, y) => x - y); a = angs[angs.length >> 1];
      // tylko spójny obrót: ≥80% bloków o tym samym znaku i wyraźnie > szumu (inaczej to ruch w kadrze, nie kamery)
      const same = angs.filter(v => Math.sign(v) === Math.sign(a) && Math.abs(v) > 0.0015).length / angs.length;
      if (same < 0.8 || Math.abs(a) < 0.001) a = 0;
    }
    if (Math.abs(a) > 0.03) a = 0; // nierealny obrót między klatkami – odrzuć
  }
  return { x: f.x, y: f.y, a };
}
