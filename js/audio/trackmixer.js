// Mikser ścieżek (strona Audio): pasek kanału dla każdej ścieżki z dźwiękiem – panorama, suwak głośności,
// miernik stereo (szczyt + RMS + pamięć szczytu + lampka przesterowania), wycisz, solo, EQ i kompresor ścieżki –
// oraz pasek mastera. Pod paskami edytor wybranego kanału: 4-pasmowy EQ z krzywą i kompresor z miernikiem redukcji.
// Dane: track.gainDb (-60…+12 dB), track.solo, track.pan, track.eq, track.comp (zob. mixer.js → TRACK_*_DEFAULT).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { mixer, trackEq, trackComp, trackEqResponse, TRACK_EQ_DEFAULT, TRACK_COMP_DEFAULT } from './mixer.js';
import { clipEnd } from '../core/model.js';
import { getAudioBuffer } from './mixer.js';
import { duckSettings, DUCK_DEFAULTS, ROLES, trackRole, duckEnvelope } from './ducking.js';
import { h, rafBatch } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { loudnessButton } from './loudnessui.js';
import { slider, toggle, storeGesture } from '../ui/widgets.js';

const MIN_DB = -60, MAX_DB = 12;
const dbPos = db => Math.max(0, Math.min(1, (db - MIN_DB) / (0 - MIN_DB)));
const fmtDb = db => db <= MIN_DB ? '−∞' : (db > 0 ? '+' : db < 0 ? '−' : '') + Math.abs(db).toFixed(1);
const fmtHz = v => v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + ' kHz' : Math.round(v) + ' Hz';
const fmtPan = v => Math.abs(v) < 0.01 ? 'C' : (v < 0 ? 'L' : 'P') + Math.round(Math.abs(v) * 100);

let selectedTrackId = null;

function tracksWithAudio(p) {
  return p.tracks.filter(t => t.kind === 'audio' || t.clips.some(c => c.type === 'media' && !c.audio?.detached && p.media.find(m => m.id === c.mediaId)?.kind === 'video' && p.media.find(m => m.id === c.mediaId)?.hasAudio !== false));
}
const findTrack = (p, id) => p.tracks.find(x => x.id === id);
const mutTrack = (id, fn) => p => { const t = findTrack(p, id); if (t) fn(t); };

// Presety kanału (EQ + kompresor)
const PRESETS = [
  { id: 'voice', label: 'Głos', eq: { on: true, hpf: 90, low: -2, lowFreq: 180, mid: 2, midFreq: 3000, midQ: 0.9, high: 2.5, highFreq: 9000 }, comp: { on: true, threshold: -24, ratio: 3.5, attack: 0.005, release: 0.18, makeup: 4 } },
  { id: 'music-bed', label: 'Muzyka pod głos', eq: { on: true, hpf: 40, low: 0, lowFreq: 120, mid: -4, midFreq: 2200, midQ: 0.7, high: 0, highFreq: 8000 }, comp: { on: true, threshold: -18, ratio: 2, attack: 0.02, release: 0.3, makeup: 0 } },
  { id: 'loud', label: 'Głośniej i równiej', eq: { on: true, hpf: 30, low: 1, lowFreq: 110, mid: 0, midFreq: 1200, midQ: 1, high: 1.5, highFreq: 8000 }, comp: { on: true, threshold: -30, ratio: 6, attack: 0.003, release: 0.12, makeup: 8 } },
  { id: 'flat', label: 'Wyzeruj', eq: TRACK_EQ_DEFAULT(), comp: TRACK_COMP_DEFAULT() },
];

function ensureCss() {
  if (document.querySelector('link[data-kadr-mixer]')) return;
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../css/mixer.css', import.meta.url).href, 'data-kadr-mixer': '' }));
}

export function renderTrackMixer(el) {
  ensureCss();
  const root = h('div.tmx');
  const strips = h('div.tmx-strips');
  const masterSlot = h('div.tmx-master');
  const detail = h('div.tmx-detail');
  const duckSlot = h('div.duck');
  root.append(
    h('div.tmx-head', icon('mixer', 15), h('strong', 'Mikser ścieżek'), h('span.tmx-hint', 'Kliknij nazwę kanału: EQ i kompresor'), loudnessButton()),
    h('div.tmx-scroll', h('div.tmx-body', strips, masterSlot), detail, duckSlot));
  el.replaceChildren(root);
  const meters = new Map(); // trackId -> {cv, gr}

  function render() {
    const p = store.project;
    const list = tracksWithAudio(p);
    meters.clear();
    if (!list.length) {
      strips.replaceChildren(h('div.tmx-empty', icon('speaker', 22), h('span', 'Brak ścieżek z dźwiękiem. Dodaj nagranie lub muzykę na oś czasu.')));
      detail.replaceChildren();
      renderDuck(duckSlot, list);
      return;
    }
    if (!list.some(t => t.id === selectedTrackId)) selectedTrackId = null;
    strips.replaceChildren(...list.map(strip));
    renderDetail();
    renderDuck(duckSlot, list);
  }

  function strip(track) {
    const db = track.gainDb ?? 0;
    const val = h('span.tmx-val', fmtDb(db) + ' dB');
    const fader = h('input.tmx-fader', { type: 'range', min: MIN_DB, max: MAX_DB, step: 0.5, value: db, 'aria-label': `Głośność ${track.name}`, title: 'Głośność ścieżki (dwuklik: 0 dB)' });
    const set = v => store.live(mutTrack(track.id, t => { t.gainDb = v; }));
    fader.addEventListener('pointerdown', () => store.beginGesture());
    fader.addEventListener('input', () => { const v = +fader.value; val.textContent = fmtDb(v) + ' dB'; set(v); });
    fader.addEventListener('change', () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); });
    fader.addEventListener('dblclick', () => store.update(mutTrack(track.id, t => { t.gainDb = 0; }), 'track-gain'));
    fader.addEventListener('keydown', e => e.stopPropagation());

    // panorama: poziomy suwak, dwuklik = środek
    const panV = h('span.tmx-pan-val', fmtPan(track.pan ?? 0));
    const pan = h('input.tmx-pan', { type: 'range', min: -1, max: 1, step: 0.01, value: track.pan ?? 0, title: 'Panorama ścieżki (dwuklik: środek)', 'aria-label': `Panorama ${track.name}` });
    pan.addEventListener('pointerdown', () => store.beginGesture());
    pan.addEventListener('input', () => { const v = +pan.value; panV.textContent = fmtPan(v); store.live(mutTrack(track.id, t => { t.pan = v; })); });
    pan.addEventListener('change', () => { store.commitGesture(); bus.emit('project:changed', { reason: 'gesture' }); });
    pan.addEventListener('dblclick', () => store.update(mutTrack(track.id, t => { t.pan = 0; }), 'track-pan'));
    pan.addEventListener('keydown', e => e.stopPropagation());

    const meter = h('canvas.tmx-meter');
    const gr = h('canvas.tmx-gr', { title: 'Redukcja kompresora' });
    meters.set(track.id, { cv: meter, gr, state: meterState() });
    const tog = (key, label, title) => {
      const b = h('button.tmx-btn', { type: 'button', title, class: track[key] ? 'on ' + key : key }, label);
      b.addEventListener('click', () => store.update(mutTrack(track.id, t => { t[key] = !t[key]; }), 'track-' + key));
      return b;
    };
    const eq = trackEq(track), comp = trackComp(track);
    const eqActive = eq.on !== false && (eq.hpf > 0 || eq.low || eq.mid || eq.high);
    const fxBtn = (label, on, title, which) => {
      const b = h('button.tmx-fx', { type: 'button', title, class: on ? 'on' : null }, label);
      b.addEventListener('click', () => { selectedTrackId = track.id; render(); detail.querySelector(`[data-sec="${which}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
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
    const name = h('button.tmx-name', { type: 'button', title: `${track.name} – kliknij, aby ustawić EQ i kompresor` }, icon(track.kind === 'audio' ? 'music' : 'film', 12), h('span', track.name));
    name.addEventListener('click', () => { selectedTrackId = selectedTrackId === track.id ? null : track.id; render(); });
    return h('div.tmx-strip', { class: [track.kind, selectedTrackId === track.id ? 'sel' : ''].join(' ') },
      name,
      roleSel,
      h('div.tmx-fxrow', fxBtn('EQ', eqActive, 'Korektor ścieżki', 'eq'), fxBtn('KMP', comp.on, 'Kompresor ścieżki', 'comp')),
      h('div.tmx-panbox', pan, panV),
      h('div.tmx-fader-wrap', scale, h('div.tmx-fader-box', fader), meter, gr),
      val,
      h('div.tmx-btns', tog('muted', 'M', 'Wycisz ścieżkę'), tog('solo', 'S', 'Solo – słychać tylko ścieżki z solo')));
  }

  // ───────── edytor kanału ─────────
  function renderDetail() {
    const track = findTrack(store.project, selectedTrackId);
    if (!track) { detail.replaceChildren(h('div.tmx-detail-empty', icon('wave', 14), 'Kliknij nazwę ścieżki powyżej, aby ustawić jej korektor (EQ) i kompresor.')); return; }
    const eq = trackEq(track), comp = trackComp(track);
    const id = track.id;
    const eqG = (key) => storeGesture((p, v) => { const t = findTrack(p, id); if (t) t.eq = { ...trackEq(t), [key]: v }; });
    const cG = (key) => storeGesture((p, v) => { const t = findTrack(p, id); if (t) t.comp = { ...trackComp(t), [key]: v }; });
    const curve = h('canvas.tmx-eqcurve');
    const presets = h('div.tmx-presets', PRESETS.map(pr => {
      const b = h('button.tmx-preset', { type: 'button', title: `Ustaw EQ i kompresor: ${pr.label}` }, pr.label);
      b.addEventListener('click', () => store.update(mutTrack(id, t => { t.eq = { ...pr.eq }; t.comp = { ...pr.comp }; }), 'track-preset'));
      return b;
    }));
    const grBig = h('canvas.tmx-grbig');
    detail.replaceChildren(
      h('div.tmx-detail-head', h('strong', `Kanał: ${track.name}`), presets),
      h('div.tmx-sec', { dataset: { sec: 'eq' } },
        h('div.tmx-sec-head', h('span', 'Korektor (EQ)'), toggle({ label: 'Włączony', value: eq.on !== false, onChange: v => store.update(mutTrack(id, t => { t.eq = { ...trackEq(t), on: v }; }), 'track-eq') })),
        curve,
        h('div.tmx-grid',
          slider({ label: 'Dolne cięcie', min: 0, max: 300, step: 5, value: eq.hpf, defaultValue: 0, format: v => v <= 0 ? 'wył.' : fmtHz(v), ...eqG('hpf') }),
          slider({ label: 'Niskie', min: -15, max: 15, step: 0.5, value: eq.low, defaultValue: 0, format: v => fmtDb(v) + ' dB', ...eqG('low') }),
          slider({ label: 'Częst. niskich', min: 40, max: 400, step: 5, value: eq.lowFreq, defaultValue: 120, format: fmtHz, ...eqG('lowFreq') }),
          slider({ label: 'Średnie', min: -15, max: 15, step: 0.5, value: eq.mid, defaultValue: 0, format: v => fmtDb(v) + ' dB', ...eqG('mid') }),
          slider({ label: 'Częst. średnich', min: 200, max: 8000, step: 10, value: eq.midFreq, defaultValue: 1200, format: fmtHz, ...eqG('midFreq') }),
          slider({ label: 'Szerokość (Q)', min: 0.3, max: 6, step: 0.1, value: eq.midQ, defaultValue: 1, format: v => v.toFixed(1), ...eqG('midQ') }),
          slider({ label: 'Wysokie', min: -15, max: 15, step: 0.5, value: eq.high, defaultValue: 0, format: v => fmtDb(v) + ' dB', ...eqG('high') }),
          slider({ label: 'Częst. wysokich', min: 2000, max: 16000, step: 100, value: eq.highFreq, defaultValue: 8000, format: fmtHz, ...eqG('highFreq') }))),
      h('div.tmx-sec', { dataset: { sec: 'comp' } },
        h('div.tmx-sec-head', h('span', 'Kompresor'), toggle({ label: 'Włączony', value: comp.on, onChange: v => store.update(mutTrack(id, t => { t.comp = { ...trackComp(t), on: v }; }), 'track-comp') })),
        h('div.tmx-comp', { class: comp.on ? null : 'off' },
          h('div.tmx-grid',
            slider({ label: 'Próg', min: -60, max: 0, step: 0.5, value: comp.threshold, defaultValue: -20, format: v => fmtDb(v) + ' dB', ...cG('threshold') }),
            slider({ label: 'Stosunek', min: 1, max: 20, step: 0.1, value: comp.ratio, defaultValue: 3, format: v => v.toFixed(1) + ':1', ...cG('ratio') }),
            slider({ label: 'Atak', min: 0.001, max: 0.2, step: 0.001, value: comp.attack, defaultValue: 0.01, format: v => Math.round(v * 1000) + ' ms', ...cG('attack') }),
            slider({ label: 'Zwolnienie', min: 0.02, max: 1, step: 0.01, value: comp.release, defaultValue: 0.2, format: v => Math.round(v * 1000) + ' ms', ...cG('release') }),
            slider({ label: 'Wzmocnienie', min: 0, max: 18, step: 0.5, value: comp.makeup, defaultValue: 0, format: v => '+' + v.toFixed(1) + ' dB', ...cG('makeup') })),
          h('div.tmx-grwrap', h('span', 'Redukcja'), grBig))));
    drawEqCurve(curve, track);
    const m = meters.get(id);
    if (m) m.grBig = grBig;
  }

  // pasek mastera: wbudowany miernik z modułu panelu audio
  import('./panel.js').then(m => {
    if (!m?.renderMasterMeter) return;
    const box = h('div.tmx-master-meter');
    masterSlot.replaceChildren(h('div.tmx-name.static', icon('speaker', 12), h('span', 'Master')), box, h('span.tmx-val', 'L / P'));
    m.renderMasterMeter(box);
  }).catch(() => {});

  // mierniki ścieżek: szyna ścieżki (po EQ/kompresorze/panoramie, przed masterem)
  let raf = 0;
  const tick = () => {
    if (!root.isConnected) { cancelAnimationFrame(raf); off(); return; }
    raf = requestAnimationFrame(tick);
    const running = mixer.isRunning?.();
    for (const [id, m] of meters) {
      const lv = running && mixer.getTrackLevels ? mixer.getTrackLevels(id) : { l: -Infinity, r: -Infinity, lRms: -Infinity, rRms: -Infinity, gr: 0 };
      drawStereoMeter(m.cv, lv, m.state);
      drawGr(m.gr, lv.gr, m.state);
      if (m.grBig?.isConnected) drawGr(m.grBig, lv.gr, m.state, true);
    }
  };
  raf = requestAnimationFrame(tick);
  const upd = rafBatch(render);
  const onChange = ({ reason }) => {
    if (reason === 'live') return;
    upd();
  };
  const onLive = () => { const c = detail.querySelector('.tmx-eqcurve'); const t = findTrack(store.project, selectedTrackId); if (c && t) drawEqCurve(c, t); };
  const liveBatch = rafBatch(onLive);
  const onAny = e => (e?.reason === 'live' ? liveBatch() : onChange(e || {}));
  bus.on('project:changed', onAny);
  const onDec = () => upd();
  bus.on('audio:decoded', onDec);
  const off = () => { bus.off?.('project:changed', onAny); bus.off?.('audio:decoded', onDec); };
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

// ───────── rysowanie ─────────
const meterState = () => ({ sm: [-Infinity, -Infinity], rms: [-Infinity, -Infinity], hold: [{ v: -Infinity, t: 0 }, { v: -Infinity, t: 0 }], clipAt: 0, gr: 0 });

function sizeCanvas(cv) {
  const dpr = devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return null;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  return { W, H, dpr };
}

function drawStereoMeter(cv, lv, st) {
  const s = sizeCanvas(cv); if (!s) return;
  const { W, H, dpr } = s, g = cv.getContext('2d'), now = performance.now();
  g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, W, H);
  const LED = Math.round(4 * dpr), top = LED + Math.round(2 * dpr), MH = H - top;
  const gap = Math.max(1, Math.round(dpr)), bw = (W - gap) / 2;
  const grad = g.createLinearGradient(0, H, 0, top);
  grad.addColorStop(0, '#3ec7b8'); grad.addColorStop(dbPos(-12), '#3ec7b8'); grad.addColorStop(dbPos(-6), '#ffc857'); grad.addColorStop(dbPos(-1), '#ff5470'); grad.addColorStop(1, '#ff5470');
  const pk = [lv.l, lv.r], rm = [lv.lRms, lv.rRms];
  for (let i = 0; i < 2; i++) {
    const v = pk[i];
    st.sm[i] = !isFinite(st.sm[i]) || v > st.sm[i] ? v : Math.max(v, st.sm[i] - 0.7);
    st.rms[i] = !isFinite(st.rms[i]) || rm[i] > st.rms[i] ? rm[i] : Math.max(rm[i], st.rms[i] - 0.5);
    if (v > st.hold[i].v || now - st.hold[i].t > 1500) st.hold[i] = { v, t: now };
    if (v > -0.1) st.clipAt = now;
    const x = i * (bw + gap);
    const ph = dbPos(st.sm[i]) * MH, rh = dbPos(st.rms[i]) * MH;
    g.globalAlpha = 0.45; g.fillStyle = grad; g.fillRect(x, H - ph, bw, ph);       // szczyt (przygaszony)
    g.globalAlpha = 1; g.fillRect(x, H - rh, bw, rh);                                // RMS (pełny)
    const hv = dbPos(st.hold[i].v);
    if (hv > 0) { g.fillStyle = st.hold[i].v > -1 ? '#ff5470' : '#eceef2'; g.fillRect(x, H - hv * MH, bw, Math.max(1, Math.round(dpr))); }
  }
  g.fillStyle = 'rgba(11,12,15,.6)';
  for (let d = -54; d < 0; d += 6) g.fillRect(0, Math.round(H - dbPos(d) * MH), W, 1);
  g.fillStyle = now - st.clipAt < 2000 ? '#ff5470' : '#2a1a1f';  // lampka przesterowania (2 s)
  g.fillRect(0, 0, W, LED);
}

function drawGr(cv, gr, st, big = false) {
  const s = sizeCanvas(cv); if (!s) return;
  const { W, H } = s, g = cv.getContext('2d');
  st.gr = gr < st.gr ? gr : st.gr + (gr - st.gr) * 0.15;   // szybkie wejście, wolne zejście
  g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, W, H);
  const f = Math.min(1, -st.gr / 20);
  g.fillStyle = '#ffc857';
  if (big) { g.fillRect(W - f * W, 0, f * W, H); g.fillStyle = 'rgba(255,255,255,.12)'; for (let d = 2; d < 20; d += 2) g.fillRect(W - d / 20 * W, 0, 1, H); g.fillStyle = '#eceef2'; g.font = `${Math.round(H * 0.62)}px ui-monospace, monospace`; g.textBaseline = 'middle'; g.fillText(st.gr < -0.05 ? st.gr.toFixed(1) + ' dB' : '0 dB', 6, H / 2); }
  else g.fillRect(0, 0, W, f * H);
}

const EQ_FREQS = (() => { const n = 160, f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = 20 * Math.pow(1000, i / (n - 1)); return f; })();
function drawEqCurve(cv, track) {
  const s = sizeCanvas(cv); if (!s) { requestAnimationFrame(() => cv.isConnected && drawEqCurve(cv, track)); return; }
  const { W, H, dpr } = s, g = cv.getContext('2d');
  g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, W, H);
  const yOf = db => H / 2 - (db / 18) * (H / 2 - 6 * dpr);
  const xOf = f => Math.log(f / 20) / Math.log(1000) * W;
  g.fillStyle = 'rgba(255,255,255,.06)';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) g.fillRect(Math.round(xOf(f)), 0, 1, H);
  for (const d of [-12, -6, 6, 12]) g.fillRect(0, Math.round(yOf(d)), W, 1);
  g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(0, Math.round(yOf(0)), W, 1);
  g.fillStyle = '#6b7180'; g.font = `${Math.round(9 * dpr)}px ui-monospace, monospace`;
  for (const [f, l] of [[100, '100'], [1000, '1k'], [10000, '10k']]) g.fillText(l, xOf(f) + 3 * dpr, H - 4 * dpr);
  const on = trackEq(track).on !== false;
  const resp = trackEqResponse(track, EQ_FREQS);
  g.beginPath();
  for (let i = 0; i < EQ_FREQS.length; i++) { const x = xOf(EQ_FREQS[i]), y = yOf(Math.max(-18, Math.min(18, resp[i]))); i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.strokeStyle = on ? '#3ec7b8' : '#6b7180'; g.lineWidth = 2 * dpr; g.stroke();
  g.lineTo(W, yOf(0)); g.lineTo(0, yOf(0)); g.closePath();
  g.fillStyle = on ? 'rgba(62,199,184,.12)' : 'rgba(107,113,128,.08)'; g.fill();
}
