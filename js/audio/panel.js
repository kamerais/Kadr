// Kadr – panel Audio w inspektorze + mierniki poziomu (moduł E).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { DEFAULT_AUDIO, sourceTimeAt, valueAt } from '../core/model.js';
import { mixer } from './mixer.js';
import { getSourcePeak } from './waveform.js';
import { denoiseProgress } from './denoise.js';
import { ensureExportCss } from '../export/style.js';

const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const fmtDb = v => (v <= -60 ? '−∞ dB' : `${v > 0 ? '+' : ''}${v.toFixed(1).replace('-', '−')} dB`);
const fmtPan = v => (Math.abs(v) < 0.005 ? 'Środek' : v < 0 ? `L ${Math.round(-v * 100)}` : `P ${Math.round(v * 100)}`);
const fmtSec = v => `${v.toFixed(2)} s`;

function getAudio(p, clipId) {
  for (const tr of p.tracks) { const c = tr.clips.find(c => c.id === clipId); if (c) { c.audio = { ...DEFAULT_AUDIO(), ...(c.audio || {}) }; c.audio.eq = { ...DEFAULT_AUDIO().eq, ...(c.audio.eq || {}) }; c.audio.denoise = { ...DEFAULT_AUDIO().denoise, ...(c.audio.denoise || {}) }; return c.audio; } }
  return null;
}

// Mutacja jednorazowa (przyciski / przełączniki) – z historią undo.
function commit(clipId, fn, reason = 'audio') { store.update(p => { const a = getAudio(p, clipId); if (a) fn(a); }, reason); }

/** Suwak z etykietą i wartością; gest: beginGesture → live → commitGesture. */
function slider({ label, min, max, step, value, def, fmt, onSet, clipId, vertical = false }) {
  const row = h('div', vertical ? 'ka-eqband' : 'ka-row');
  const lab = h('label', 'ka-label', label);
  const val = h('span', 'ka-value', fmt(value));
  const inp = h('input', 'ka-range'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.value = value;
  if (vertical) inp.setAttribute('orient', 'vertical');
  let inGesture = false;
  const begin = () => { if (!inGesture) { inGesture = true; store.beginGesture(); } };
  const end = () => { if (inGesture) { inGesture = false; store.commitGesture(); bus.emit('project:changed', { reason: 'audio' }); } };
  const apply = v => { val.textContent = fmt(v); store.live(p => { const a = getAudio(p, clipId); if (a) onSet(a, v); }); };
  inp.addEventListener('pointerdown', begin);
  inp.addEventListener('input', () => { begin(); apply(parseFloat(inp.value)); });
  inp.addEventListener('change', end);
  inp.addEventListener('pointerup', end);
  inp.addEventListener('blur', end);
  inp.addEventListener('dblclick', () => { inp.value = def; begin(); apply(def); end(); });
  inp.title = 'Dwuklik – wartość domyślna';
  if (vertical) row.append(val, inp, lab); else row.append(lab, inp, val);
  return row;
}

// ───────────── suwak z kluczami animacji (głośność, panorama) ─────────────
const findClip = (p, id) => { for (const tr of p.tracks) { const c = tr.clips.find(c => c.id === id); if (c) return c; } return null; };
const halfFrame = () => 0.5 / (store.project.fps || 30);
const localT = c => Math.min(Math.max(store.playhead - c.start, 0), c.duration);
/** Ustawia wartość: gdy właściwość ma klucze – w kluczu pod głowicą (tworzy go), inaczej wartość stała. */
function setKeyed(p, clipId, key, v) {
  const c = findClip(p, clipId); if (!c) return;
  const path = 'audio.' + key, kf = c.keyframes?.[path];
  if (kf?.length) {
    const lt = localT(c), k = kf.find(f => Math.abs(f.t - lt) < halfFrame());
    if (k) k.v = v; else { kf.push({ t: lt, v, ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t); }
  } else { getAudio(p, clipId)[key] = v; }
}
function toggleKey(clipId, key) {
  store.update(p => {
    const c = findClip(p, clipId); if (!c) return;
    const path = 'audio.' + key, lt = localT(c);
    c.keyframes ||= {};
    const kf = c.keyframes[path] || [];
    const i = kf.findIndex(f => Math.abs(f.t - lt) < halfFrame());
    const v = valueAt(c, path, lt) ?? DEFAULT_AUDIO()[key];
    if (i >= 0) { kf.splice(i, 1); if (!kf.length) { delete c.keyframes[path]; getAudio(p, clipId)[key] = v; } }
    else { kf.push({ t: lt, v, ease: 'easeInOut' }); kf.sort((a, b) => a.t - b.t); c.keyframes[path] = kf; }
  }, 'keyframe');
}
function kfSlider({ label, key, min, max, step, def, fmt, clipId }) {
  const row = h('div', 'ka-row ka-kfrow');
  const lab = h('label', 'ka-label', label);
  const val = h('span', 'ka-value', '');
  const inp = h('input', 'ka-range'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step;
  const nav = h('span', 'ka-kf');
  const mk = (cls, txt, title, fn) => { const b = h('button', 'ka-kfbtn ' + cls, txt); b.type = 'button'; b.title = title; b.addEventListener('click', fn); nav.append(b); return b; };
  const clip = () => findClip(store.project, clipId);
  const jump = dir => { const c = clip(); if (!c) return; const kf = c.keyframes?.['audio.' + key] || [], lt = store.playhead - c.start;
    const k = dir > 0 ? kf.find(f => f.t > lt + halfFrame()) : [...kf].reverse().find(f => f.t < lt - halfFrame());
    if (k) import('../ui/transportctl.js').then(m => m.transport.seek(c.start + k.t)); };
  const prev = mk('prev', '‹', 'Poprzedni klucz', () => jump(-1));
  const dia = mk('dia', '◆', 'Dodaj/usuń klucz w głowicy (animacja ' + label.toLowerCase() + ')', () => toggleKey(clipId, key));
  const next = mk('next', '›', 'Następny klucz', () => jump(1));
  const refresh = () => {
    const c = clip(); if (!c) return;
    const kf = c.keyframes?.['audio.' + key] || [], lt = store.playhead - c.start;
    const v = valueAt(c, 'audio.' + key, localT(c)) ?? def;
    if (document.activeElement !== inp) inp.value = v;
    val.textContent = fmt(+v);
    dia.classList.toggle('on', kf.some(f => Math.abs(f.t - lt) < halfFrame()));
    dia.classList.toggle('has', kf.length > 0);
    row.classList.toggle('animated', kf.length > 0);
    dia.disabled = lt < -1e-6 || lt > c.duration + 1e-6;
    prev.disabled = !kf.some(f => f.t < lt - halfFrame());
    next.disabled = !kf.some(f => f.t > lt + halfFrame());
  };
  let inGesture = false;
  const begin = () => { if (!inGesture) { inGesture = true; store.beginGesture(); } };
  const end = () => { if (inGesture) { inGesture = false; store.commitGesture(); bus.emit('project:changed', { reason: 'audio' }); } };
  const apply = v => { val.textContent = fmt(v); store.live(p => setKeyed(p, clipId, key, v)); };
  inp.addEventListener('pointerdown', begin);
  inp.addEventListener('input', () => { begin(); apply(parseFloat(inp.value)); });
  inp.addEventListener('change', end);
  inp.addEventListener('pointerup', end);
  inp.addEventListener('blur', end);
  inp.addEventListener('dblclick', () => { inp.value = def; begin(); apply(def); end(); });
  inp.title = 'Dwuklik – wartość domyślna';
  const onPh = () => { if (!row.isConnected) { bus.off('playhead:changed', onPh); bus.off('project:changed', onPh); return; } refresh(); };
  bus.on('playhead:changed', onPh); bus.on('project:changed', onPh);
  row.append(lab, inp, val, nav);
  refresh();
  return row;
}

function toggle(label, on, onChange, extraCls = '') {
  const b = h('button', `ka-toggle ${extraCls} ${on ? 'on' : ''}`, `<span class="ka-dot"></span>${label}`);
  b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.addEventListener('click', () => onChange(!on));
  return b;
}

// ───────────────────────────── miernik ─────────────────────────────
const METER_MIN = -60;
const dbPos = db => Math.max(0, Math.min(1, (db - METER_MIN) / -METER_MIN));

/** Rysuje miernik L/R na canvasie; pętla rAF działa, dopóki canvas jest w dokumencie. */
function runMeter(canvas, { vertical, clipId } = {}) {
  const ctx2 = canvas.getContext('2d');
  const hold = [{ v: -Infinity, t: 0 }, { v: -Infinity, t: 0 }];
  const smooth = [-Infinity, -Infinity];
  const css = getComputedStyle(document.documentElement);
  const col = k => css.getPropertyValue(k).trim();
  const C = { bg: col('--bg-0') || '#0f1013', ok: col('--accent-2') || '#3ec7b8', warn: col('--warn') || '#ffc857', hot: col('--danger') || '#ff5470', tick: col('--line') || '#2c303a' };
  let raf = 0;
  const frame = () => {
    if (!canvas.isConnected) { cancelAnimationFrame(raf); return; }
    raf = requestAnimationFrame(frame);
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const lv = mixer.getLevels(clipId);
    const now = performance.now();
    const vals = [lv.l, lv.r];
    ctx2.clearRect(0, 0, W, H);
    ctx2.fillStyle = C.bg; ctx2.fillRect(0, 0, W, H);
    const gap = Math.max(1, Math.round(2 * dpr));
    for (let i = 0; i < 2; i++) {
      // balistyka: szybki atak, wolny powrót
      const v = vals[i];
      smooth[i] = !isFinite(smooth[i]) || v > smooth[i] ? v : Math.max(v, smooth[i] - 0.6);
      if (v > hold[i].v || now - hold[i].t > 1200) hold[i] = { v, t: now };
      const p = dbPos(smooth[i]), ph = dbPos(hold[i].v);
      const len = vertical ? H : W;
      const thick = vertical ? (W - gap) / 2 : (H - gap) / 2;
      const off = i * (thick + gap);
      const grad = vertical ? ctx2.createLinearGradient(0, H, 0, 0) : ctx2.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, C.ok); grad.addColorStop(dbPos(-12), C.ok); grad.addColorStop(dbPos(-6), C.warn); grad.addColorStop(dbPos(-1), C.hot); grad.addColorStop(1, C.hot);
      ctx2.fillStyle = grad;
      if (vertical) ctx2.fillRect(off, H - p * len, thick, p * len); else ctx2.fillRect(0, off, p * len, thick);
      if (ph > 0) {
        ctx2.fillStyle = hold[i].v > -1 ? C.hot : '#eceef2';
        const hp = Math.max(1, Math.round(dpr * 1.5));
        if (vertical) ctx2.fillRect(off, H - ph * len, thick, hp); else ctx2.fillRect(ph * len - hp, off, hp, thick);
      }
    }
    // podziałka co 6 dB
    ctx2.fillStyle = 'rgba(15,16,19,.55)';
    for (let db = -54; db < 0; db += 6) {
      const p = dbPos(db);
      if (vertical) ctx2.fillRect(0, Math.round(H - p * H), W, 1); else ctx2.fillRect(Math.round(p * W), 0, 1, H);
    }
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/** Mały pionowy miernik L/R mastera (np. obok transportu). Zwraca funkcję sprzątającą. */
export function renderMasterMeter(el) {
  ensureExportCss();
  el.classList.add('ka-master-meter');
  el.innerHTML = '';
  el.title = 'Poziom wyjścia (L / P), dBFS';
  const cv = h('canvas', 'ka-meter-v');
  el.append(cv);
  return runMeter(cv, { vertical: true });
}

// ───────────────────────────── panel ─────────────────────────────
/** Panel Audio dla klipu (gain, pan, fade, EQ, kompresor, wyciszenie, normalizacja, miernik). */
export function renderAudioPanel(el, clip) {
  ensureExportCss();
  el.innerHTML = '';
  const root = h('div', 'ka-panel');
  el.append(root);
  const media = clip && clip.type === 'media' ? store.project.media.find(m => m.id === clip.mediaId) : null;
  if (!clip || !media || media.kind === 'image' || media.hasAudio === false) {
    root.append(h('div', 'ka-empty', clip?.type === 'template'
      ? 'Szablony są nieme – dodaj muzykę lub lektora na ścieżce audio.'
      : 'Zaznacz klip z dźwiękiem, aby ustawić głośność, panoramę, EQ i fade.'));
    return;
  }
  const id = clip.id;
  const a = { ...DEFAULT_AUDIO(), ...(clip.audio || {}) };
  const eq = { ...DEFAULT_AUDIO().eq, ...(a.eq || {}) };

  // Nagłówek z miernikiem
  const head = h('div', 'ka-head');
  const title = h('div', 'ka-title', `<span class="ka-chip"></span>${media.name ? escapeHtml(media.name) : 'Klip'}`);
  const meter = h('canvas', 'ka-meter-h');
  head.append(title, meter);
  root.append(head);
  runMeter(meter, { clipId: id });

  // Głośność
  const secVol = section('Głośność');
  secVol.append(kfSlider({ label: 'Wzmocnienie', key: 'gainDb', min: -60, max: 12, step: 0.1, def: 0, fmt: fmtDb, clipId: id }));
  secVol.append(kfSlider({ label: 'Panorama', key: 'pan', min: -1, max: 1, step: 0.01, def: 0, fmt: fmtPan, clipId: id }));
  secVol.append(h('p', 'ka-hint', '◆ – klucz w miejscu głowicy. Gdy głośność ma klucze, suwak ustawia klucz w bieżącej klatce, a na osi czasu widać żółtą linię głośności.'));
  const actions = h('div', 'ka-actions');
  const norm = h('button', 'ka-btn', 'Normalizuj');
  norm.type = 'button'; norm.title = 'Ustaw wzmocnienie tak, by szczyt fragmentu klipu wynosił −1 dBFS';
  norm.addEventListener('click', async () => {
    norm.disabled = true; norm.textContent = 'Analiza…';
    try {
      const f = store.findClip(id)?.clip || clip;
      const peak = await getSourcePeak(f.mediaId, f.in || 0, sourceTimeAt(f, f.duration));
      if (peak <= 1e-5) { norm.textContent = 'Cisza'; setTimeout(() => { norm.textContent = 'Normalizuj'; norm.disabled = false; }, 1200); return; }
      const g = Math.max(-60, Math.min(12, -1 - 20 * Math.log10(peak)));
      commit(id, x => { x.gainDb = Math.round(g * 10) / 10; }, 'audio-normalize');
    } catch (e) { console.error(e); norm.textContent = 'Błąd'; norm.disabled = false; }
  });
  actions.append(norm, toggle('Wycisz klip', !!a.mute, v => commit(id, x => { x.mute = v; }), 'ka-mute'));
  secVol.append(actions);

  // Fade
  const maxFade = Math.max(0.1, Math.min(10, clip.duration / 2));
  const secFade = section('Narastanie i wygaszanie');
  secFade.append(slider({ label: 'Fade in', min: 0, max: maxFade, step: 0.01, value: Math.min(a.fadeIn, maxFade), def: 0, fmt: fmtSec, clipId: id, onSet: (x, v) => { x.fadeIn = v; } }));
  secFade.append(slider({ label: 'Fade out', min: 0, max: maxFade, step: 0.01, value: Math.min(a.fadeOut, maxFade), def: 0, fmt: fmtSec, clipId: id, onSet: (x, v) => { x.fadeOut = v; } }));

  // EQ
  const secEq = section('Korektor (EQ)');
  const bands = h('div', 'ka-eq');
  const eqFmt = v => `${v > 0 ? '+' : ''}${v.toFixed(1).replace('-', '−')}`;
  bands.append(
    slider({ label: 'Niskie<small>200 Hz</small>', min: -15, max: 15, step: 0.5, value: eq.low, def: 0, fmt: eqFmt, clipId: id, vertical: true, onSet: (x, v) => { x.eq = { ...x.eq, low: v }; } }),
    slider({ label: 'Średnie<small>1,5 kHz</small>', min: -15, max: 15, step: 0.5, value: eq.mid, def: 0, fmt: eqFmt, clipId: id, vertical: true, onSet: (x, v) => { x.eq = { ...x.eq, mid: v }; } }),
    slider({ label: 'Wysokie<small>6 kHz</small>', min: -15, max: 15, step: 0.5, value: eq.high, def: 0, fmt: eqFmt, clipId: id, vertical: true, onSet: (x, v) => { x.eq = { ...x.eq, high: v }; } }),
  );
  secEq.append(bands);
  const eqReset = h('button', 'ka-link', 'Wyzeruj EQ'); eqReset.type = 'button';
  eqReset.addEventListener('click', () => commit(id, x => { x.eq = { low: 0, mid: 0, high: 0 }; }));
  secEq.append(eqReset);

  // Dynamika
  const secDyn = section('Dynamika');
  secDyn.append(toggle('Kompresor głosu', !!a.compressor, v => commit(id, x => { x.compressor = v; })));
  secDyn.append(h('p', 'ka-hint', 'Wyrównuje głośność mowy (próg −26 dB, 4:1, +6 dB). Master ma zawsze limiter −1,5 dBFS.'));

  // Odszumianie (opcjonalne, domyślnie wyłączone)
  const dn = { ...DEFAULT_AUDIO().denoise, ...(a.denoise || {}) };
  const secDn = section('Odszumianie');
  const dnRow = h('div', 'ka-actions');
  dnRow.append(toggle('Odszumianie mowy', !!dn.enabled, v => commit(id, x => { x.denoise = { ...x.denoise, enabled: v }; }, 'audio-denoise')));
  const LEVELS = [{ v: 0.35, l: 'Lekkie' }, { v: 0.6, l: 'Średnie' }, { v: 0.85, l: 'Mocne' }];
  const seg = h('div', 'ka-seg');
  for (const L of LEVELS) {
    const b = h('button', 'ka-seg-btn' + (Math.abs(dn.strength - L.v) < 0.01 ? ' on' : ''), L.l);
    b.type = 'button'; b.disabled = !dn.enabled;
    b.title = `Siła odszumiania: ${L.l.toLowerCase()}`;
    b.addEventListener('click', () => commit(id, x => { x.denoise = { ...x.denoise, strength: L.v }; }, 'audio-denoise'));
    seg.append(b);
  }
  const segRow = h('div', 'ka-row');
  segRow.append(h('label', 'ka-label', 'Siła'), seg);
  const dnStatus = h('p', 'ka-hint');
  const showDn = () => {
    if (!dn.enabled) { dnStatus.textContent = 'Usuwa stały szum tła (szum, buczenie, wentylator) z nagrania mowy. Profil szumu jest wykrywany automatycznie z najcichszych fragmentów.'; return; }
    const pr = denoiseProgress(clip.mediaId, dn.strength);
    dnStatus.textContent = pr == null ? 'Odszumianie ruszy przy odtwarzaniu lub eksporcie.'
      : pr >= 1 ? 'Gotowe – słychać wersję odszumioną.' : `Liczenie… ${Math.round(pr * 100)}% (do końca gra oryginał)`;
  };
  showDn();
  const onDn = e => { if (!dnStatus.isConnected) { bus.off?.('audio:denoise', onDn); return; } if (e.mediaId === clip.mediaId) showDn(); };
  bus.on('audio:denoise', onDn);
  if (dn.enabled && denoiseProgress(clip.mediaId, dn.strength) == null) {
    import('./mixer.js').then(async m => { const buf = await m.decodeMedia(clip.mediaId); if (buf) { const d = await import('./denoise.js'); d.ensureDenoised(clip.mediaId, dn.strength, buf); showDn(); } });
  }
  secDn.append(dnRow, segRow, dnStatus);

  root.append(secVol, secFade, secEq, secDyn, secDn);

  function section(name) { const s = h('section', 'ka-sec'); s.append(h('h4', 'ka-sec-title', name)); return s; }
}

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
