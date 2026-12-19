// Mikser ścieżek (strona Audio): pasek kanału dla każdej ścieżki z dźwiękiem – suwak głośności, wycisz, solo, miernik
// oraz pasek mastera. Głośność ścieżki: track.gainDb (-60…+12 dB), solo: track.solo.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { clipEnd } from '../core/model.js';
import { mixer, getAudioBuffer } from './mixer.js';
import { duckSettings, DUCK_DEFAULTS, ROLES, trackRole, duckEnvelope } from './ducking.js';
import { h, rafBatch } from '../ui/util.js';
import { icon } from '../ui/icons.js';

const MIN_DB = -60, MAX_DB = 12;
const dbPos = db => Math.max(0, Math.min(1, (db - MIN_DB) / (0 - MIN_DB)));
const fmtDb = db => db <= MIN_DB ? '−∞' : (db > 0 ? '+' : db < 0 ? '−' : '') + Math.abs(db).toFixed(1);

function tracksWithAudio(p) {
  return p.tracks.filter(t => t.kind === 'audio' || t.clips.some(c => c.type === 'media' && !c.audio?.detached && p.media.find(m => m.id === c.mediaId)?.kind === 'video' && p.media.find(m => m.id === c.mediaId)?.hasAudio !== false));
}

export function renderTrackMixer(el) {
  const root = h('div.tmx');
  const strips = h('div.tmx-strips');
  const masterSlot = h('div.tmx-master');
  const duckSlot = h('div.duck');
  root.append(h('div.tmx-head', icon('mixer', 15), h('strong', 'Mikser ścieżek'), h('span.tmx-hint', 'Suwak: głośność ścieżki · dwuklik: 0 dB')), h('div.tmx-body', strips, masterSlot), duckSlot);
  el.replaceChildren(root);
  const meters = new Map(); // trackId -> canvas

  function render() {
    const p = store.project;
    const list = tracksWithAudio(p);
    meters.clear();
    if (!list.length) {
      strips.replaceChildren(h('div.tmx-empty', icon('speaker', 22), h('span', 'Brak ścieżek z dźwiękiem. Dodaj nagranie lub muzykę na oś czasu.')));
    } else strips.replaceChildren(...list.map(strip));
    renderDuck(duckSlot, list);
  }

  function strip(track) {
    const db = track.gainDb ?? 0;
    const val = h('span.tmx-val', fmtDb(db) + ' dB');
    const fader = h('input.tmx-fader', { type: 'range', min: MIN_DB, max: MAX_DB, step: 0.5, value: db, 'aria-label': `Głośność ${track.name}`, title: 'Głośność ścieżki' });
    const set = v => store.live(pp => { const t = pp.tracks.find(x => x.id === track.id); if (t) t.gainDb = v; });
    fader.addEventListener('pointerdown', () => store.beginGesture());
    fader.addEventListener('input', () => { const v = +fader.value; val.textContent = fmtDb(v) + ' dB'; set(v); });
    fader.addEventListener('change', () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); });
    fader.addEventListener('dblclick', () => store.update(pp => { const t = pp.tracks.find(x => x.id === track.id); if (t) t.gainDb = 0; }, 'track-gain'));
    fader.addEventListener('keydown', e => e.stopPropagation());
    const meter = h('canvas.tmx-meter');
    meters.set(track.id, meter);
    const tog = (key, label, title) => {
      const b = h('button.tmx-btn', { type: 'button', title, class: track[key] ? 'on ' + key : key }, label);
      b.addEventListener('click', () => store.update(pp => { const t = pp.tracks.find(x => x.id === track.id); if (t) t[key] = !t[key]; }, 'track-' + key));
      return b;
    };
    const scale = h('div.tmx-scale', [12, 6, 0, -6, -12, -24, -40, -60].map(d => h('span', { style: { bottom: ((d - MIN_DB) / (MAX_DB - MIN_DB) * 100) + '%' } }, d > 0 ? '+' + d : String(d))));
    const duckOn = duckSettings(store.project).enabled;
    let roleSel = null;
    if (duckOn) {
      const role = trackRole(store.project, track), set = track.duckRole || 'auto';
      roleSel = h('select.tmx-role', { title: 'Rola ścieżki przy ściszaniu muzyki pod mową (* = ustalona automatycznie)', class: 'r-' + role, 'aria-label': `Rola ${track.name}` },
        ROLES.map(r => h('option', { value: r.value, selected: r.value === set }, r.value === 'auto' ? `${ROLES.find(x => x.value === role)?.label}*` : r.label)));
      roleSel.addEventListener('change', () => store.update(pp => { const t = pp.tracks.find(x => x.id === track.id); if (t) { if (roleSel.value === 'auto') delete t.duckRole; else t.duckRole = roleSel.value; } }, 'duck-role'));
      roleSel.addEventListener('keydown', e => e.stopPropagation());
    }
    return h('div.tmx-strip', { class: track.kind },
      h('div.tmx-name', { title: track.name }, icon(track.kind === 'audio' ? 'music' : 'film', 12), track.name),
      roleSel,
      h('div.tmx-fader-wrap', scale, h('div.tmx-fader-box', fader), meter),
      val,
      h('div.tmx-btns', tog('muted', 'M', 'Wycisz ścieżkę'), tog('solo', 'S', 'Solo – słychać tylko ścieżki z solo')));
  }

  // pasek mastera: wbudowany miernik z modułu panelu audio
  import('./panel.js').then(m => {
    if (!m?.renderMasterMeter) return;
    const box = h('div.tmx-master-meter');
    masterSlot.replaceChildren(h('div.tmx-name', icon('speaker', 12), 'Master'), box, h('span.tmx-val', 'L / P'));
    m.renderMasterMeter(box);
  }).catch(() => {});

  // mierniki ścieżek: szczyt aktywnych klipów ścieżki (+ głośność ścieżki)
  const smooth = new Map();
  let raf = 0;
  const tick = () => {
    if (!root.isConnected) { cancelAnimationFrame(raf); off(); return; }
    raf = requestAnimationFrame(tick);
    const p = store.project, t = mixer.isRunning?.() ? mixer.now() : -1;
    for (const [id, cv] of meters) {
      const tr = p.tracks.find(x => x.id === id);
      let pk = -Infinity;
      if (tr && t >= 0 && !tr.muted) for (const c of tr.clips) if (t >= c.start && t < clipEnd(c)) { const lv = mixer.getLevels(c.id); pk = Math.max(pk, lv.l, lv.r); }
      if (isFinite(pk)) pk += tr.gainDb ?? 0;
      const prev = smooth.get(id) ?? -Infinity;
      const v = !isFinite(prev) || pk > prev ? pk : Math.max(pk, prev - 0.8);
      smooth.set(id, v);
      drawMeter(cv, v);
    }
  };
  raf = requestAnimationFrame(tick);
  const upd = rafBatch(render);
  const onChange = ({ reason }) => { if (reason !== 'live' && reason !== 'gesture') upd(); };
  bus.on('project:changed', onChange);
  const onDec = () => upd();
  bus.on('audio:decoded', onDec);
  const off = () => { bus.off?.('project:changed', onChange); bus.off?.('audio:decoded', onDec); };
  render();
}

// ───────── ściszanie muzyki pod mową (opcjonalne, domyślnie wyłączone) ─────────
function renderDuck(el, list) {
  const p = store.project, s = duckSettings(p);
  const setDuck = (fn, reason = 'ducking') => store.update(pp => { pp.ducking = { ...duckSettings(pp) }; fn(pp.ducking); }, reason);
  const sw = h('button.duck-switch', { type: 'button', role: 'switch', 'aria-checked': String(s.enabled), class: s.enabled ? 'on' : null, title: 'Automatycznie ściszaj ścieżki z muzyką, gdy ktoś mówi' }, h('span.duck-knob'));
  sw.addEventListener('click', () => setDuck(d => { d.enabled = !d.enabled; }));
  const head = h('div.duck-head', icon('speaker', 13), h('strong', 'Ściszanie muzyki pod mową'), h('span.duck-opt', 'opcjonalne'), sw);
  if (!s.enabled) {
    el.replaceChildren(head, h('p.duck-help', 'Wyłączone. Po włączeniu muzyka sama cichnie, gdy na ścieżce z mową ktoś mówi, i wraca po wypowiedzi – tak samo w podglądzie i w eksporcie.'));
    return;
  }
  const roles = list.map(t => trackRole(p, t));
  const nV = roles.filter(r => r === 'voice').length, nM = roles.filter(r => r === 'music').length;
  const row = (label, key, min, max, step, fmt, def) => {
    const val = h('span.duck-val', fmt(s[key]));
    const inp = h('input.duck-range', { type: 'range', min, max, step, value: s[key], title: 'Dwuklik – wartość domyślna' });
    inp.addEventListener('pointerdown', () => store.beginGesture());
    inp.addEventListener('input', () => { val.textContent = fmt(+inp.value); store.live(pp => { pp.ducking = { ...duckSettings(pp), [key]: +inp.value }; }); });
    inp.addEventListener('change', () => { store.commitGesture(); bus.emit('project:changed', { reason: 'ducking' }); });
    inp.addEventListener('dblclick', () => setDuck(d => { d[key] = def; }));
    inp.addEventListener('keydown', e => e.stopPropagation());
    return h('div.duck-row', h('label', label), inp, val);
  };
  const D = DUCK_DEFAULTS();
  const sens = v => `${Math.round((-20 - v) / 40 * 100)}%`; // próg -20…-60 dB → czułość 0…100%
  const status = nV && nM ? `Mowa: ${nV} ${nV === 1 ? 'ścieżka' : 'ścieżki'} · muzyka: ${nM}. Role zmienisz nad suwakami ścieżek.`
    : !nV ? 'Brak ścieżki z mową – ustaw rolę „Mowa” nad suwakiem ścieżki.' : 'Brak ścieżki z muzyką – ustaw rolę „Muzyka” nad suwakiem ścieżki.';
  // podgląd krzywej ściszenia (czas projektu)
  const cv = h('canvas.duck-curve', { title: 'Krzywa ściszenia muzyki w całym projekcie' });
  el.replaceChildren(head,
    row('Ściszenie', 'amountDb', -30, -3, 0.5, v => `${v.toFixed(1).replace('-', '−')} dB`, D.amountDb),
    row('Czułość', 'threshold', -60, -20, 1, sens, D.threshold),
    row('Zejście', 'attack', 0.02, 1, 0.01, v => `${v.toFixed(2)} s`, D.attack),
    row('Powrót', 'release', 0.1, 3, 0.05, v => `${v.toFixed(2)} s`, D.release),
    cv, h('p.duck-help', { class: nV && nM ? null : 'warn' }, status));
  requestAnimationFrame(() => drawCurve(cv, p));
}

function drawCurve(cv, p) {
  const dpr = devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, W, H);
  const env = duckEnvelope(p, getAudioBuffer);
  const s = duckSettings(p);
  if (!env) { g.fillStyle = 'rgba(167,173,186,.6)'; g.font = `${11 * dpr}px sans-serif`; g.fillText('czekam na dźwięk mowy…', 8 * dpr, H / 2 + 4 * dpr); return; }
  const dur = env.db.length * env.step, lo = Math.min(-3, s.amountDb);
  // poziom muzyki: góra = pełna głośność, dołki = ściszenie pod mową
  const yAt = x => { const i = Math.min(env.db.length - 1, Math.floor(x / W * env.db.length)); return 3 * dpr + env.db[i] / lo * (H - 6 * dpr); };
  g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x < W; x++) g.lineTo(x, yAt(x));
  g.lineTo(W, H); g.closePath();
  g.fillStyle = 'rgba(255,200,87,.16)'; g.fill();
  g.beginPath(); for (let x = 0; x < W; x++) x ? g.lineTo(x, yAt(x)) : g.moveTo(x, yAt(x));
  g.strokeStyle = '#ffc857'; g.lineWidth = 1.5 * dpr; g.stroke();
  g.fillStyle = 'rgba(167,173,186,.7)'; g.font = `${9.5 * dpr}px sans-serif`; g.textAlign = 'right';
  g.fillText(`${Math.round(dur)} s`, W - 4 * dpr, H - 4 * dpr);
}

function drawMeter(cv, db) {
  const dpr = devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, W, H);
  const p = isFinite(db) ? dbPos(db) : 0;
  const grad = g.createLinearGradient(0, H, 0, 0);
  grad.addColorStop(0, '#3ec7b8'); grad.addColorStop(dbPos(-12), '#3ec7b8'); grad.addColorStop(dbPos(-6), '#ffc857'); grad.addColorStop(dbPos(-1), '#ff5470'); grad.addColorStop(1, '#ff5470');
  g.fillStyle = grad; g.fillRect(0, H - p * H, W, p * H);
  g.fillStyle = 'rgba(11,12,15,.6)';
  for (let d = -54; d < 0; d += 6) g.fillRect(0, Math.round(H - dbPos(d) * H), W, 1);
}
