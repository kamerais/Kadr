// Dopasowanie koloru ujęcia do innego ujęcia jednym kliknięciem.
// Klatki obu klipów (3 próbki: 25/50/75%) renderowane są TYM SAMYM shaderem korekcji co podgląd (fx/runner.js),
// więc szukane ustawienia (ekspozycja, kontrast, balans bieli, nasycenie, światła/cienie, koła lift/gain)
// po zastosowaniu dają dokładnie to, co widać w podglądzie. Porównanie w przestrzeni Lab: rozkład jasności
// (percentyle), średni kolor całości, cieni i świateł oraz nasycenie. Optymalizacja: przeszukiwanie po współrzędnych.
import { store } from '../core/store.js';
import { mediaRegistry } from '../core/media.js';
import { DEFAULT_COLOR, clipEnd } from '../core/model.js';
import { h, timecode } from '../ui/util.js';
import { modal, toast } from '../ui/widgets.js';
import { ensureToolsCss } from './css.js';

const W = 128, H = 72, SAMPLES = [0.25, 0.5, 0.75];
let MB = null;
const mb = () => MB || (MB = import('../../vendor/mediabunny.min.mjs'));
let runnerP = null;
const getRunner = () => runnerP || (runnerP = import('../fx/runner.js').then(m => m.createFxRunner(W, H)));

// ───────── klatki źródłowe ─────────
const frameCache = new Map(); // `${mediaId}@${t}` -> canvas
async function sourceFrame(mediaId, t) {
  const key = `${mediaId}@${t.toFixed(3)}`;
  if (frameCache.has(key)) return frameCache.get(key);
  const m = store.project.media.find(x => x.id === mediaId);
  const file = mediaRegistry.file(mediaId);
  if (!m || !file) return null;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d');
  if (m.kind === 'image') {
    const bmp = await createImageBitmap(file);
    g.drawImage(bmp, 0, 0, W, H); bmp.close?.();
  } else {
    const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await mb();
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const tr = await input.getPrimaryVideoTrack();
      if (!tr || !(await tr.canDecode())) return null;
      const sink = new CanvasSink(tr, { width: W, height: H, fit: 'fill' });
      const wc = await sink.getCanvas(Math.max(0, t));
      if (!wc) return null;
      g.drawImage(wc.canvas, 0, 0, W, H);
    } finally { input.dispose?.(); }
  }
  frameCache.set(key, out);
  if (frameCache.size > 60) frameCache.delete(frameCache.keys().next().value);
  return out;
}
async function clipFrames(clip) {
  const out = [];
  for (const f of SAMPLES) {
    const t = (clip.in || 0) + clip.duration * f * (clip.speed || 1);
    const fr = await sourceFrame(clip.mediaId, t);
    if (fr) out.push(fr);
  }
  return out;
}

// ───────── statystyki Lab ─────────
const lin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const LIN = new Float32Array(256).map((_, i) => lin(i / 255));
const fLab = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

function statsOf(pixelArrays) {
  let n = 0;
  for (const d of pixelArrays) n += d.length / 4;
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  let k = 0;
  for (const d of pixelArrays) for (let i = 0; i < d.length; i += 4, k++) {
    const r = LIN[d[i]], g = LIN[d[i + 1]], b = LIN[d[i + 2]];
    const x = fLab((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = fLab(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = fLab((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    L[k] = 116 * y - 16; A[k] = 500 * (x - y); B[k] = 200 * (y - z);
  }
  const sorted = Float32Array.from(L).sort();
  const pct = q => sorted[Math.min(n - 1, Math.floor(q * (n - 1)))];
  const P = [0.05, 0.25, 0.5, 0.75, 0.95].map(pct);
  const lo = P[1], hi = P[3];
  let sa = 0, sb = 0, sc = 0, sha = 0, shb = 0, shn = 0, hia = 0, hib = 0, hin = 0;
  for (let i = 0; i < n; i++) {
    sa += A[i]; sb += B[i]; sc += Math.hypot(A[i], B[i]);
    if (L[i] <= lo) { sha += A[i]; shb += B[i]; shn++; } else if (L[i] >= hi) { hia += A[i]; hib += B[i]; hin++; }
  }
  return { P, a: sa / n, b: sb / n, c: sc / n, sa: sha / (shn || 1), sb: shb / (shn || 1), ha: hia / (hin || 1), hb: hib / (hin || 1) };
}
function distance(s, r) {
  let e = 0;
  const wL = [0.6, 1, 1.2, 1, 0.6];
  for (let i = 0; i < 5; i++) e += wL[i] * ((s.P[i] - r.P[i]) / 8) ** 2;
  e += ((s.a - r.a) / 4) ** 2 + ((s.b - r.b) / 4) ** 2 + ((s.c - r.c) / 4) ** 2;
  e += 0.5 * (((s.sa - r.sa) / 5) ** 2 + ((s.sb - r.sb) / 5) ** 2 + ((s.ha - r.ha) / 5) ** 2 + ((s.hb - r.hb) / 5) ** 2);
  return e;
}

// ───────── render przez shader korekcji ─────────
const pixBuf = new Uint8Array(W * H * 4);
function renderStats(runner, frames, color, effects) {
  const arrs = [];
  frames.forEach((fr, i) => {
    runner.setSource('cm' + i, fr);
    runner.renderClip('cm' + i, { color, effects }, { time: 0 });
    const gl = runner.gl;
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixBuf);
    arrs.push(pixBuf.slice());
  });
  return statsOf(arrs);
}
function renderTo(runner, frame, color, effects, canvas) {
  runner.setSource('cmv', frame);
  runner.renderClip('cmv', { color, effects }, { time: 0 });
  canvas.width = W; canvas.height = H;
  canvas.getContext('2d').drawImage(runner.canvas, 0, 0);
}

// Parametry szukane: [klucz, min, max, krok początkowy]; lift/gain jako przesunięcia kanałów R,G,B.
const PARAMS = [
  ['exposure', -3, 3, 0.4], ['contrast', -1, 1, 0.25], ['temperature', -1, 1, 0.3], ['tint', -1, 1, 0.3],
  ['saturation', -1, 1, 0.3], ['shadows', -1, 1, 0.3], ['highlights', -1, 1, 0.3],
  ['gain.0', -1, 1, 0.15], ['gain.1', -1, 1, 0.15], ['gain.2', -1, 1, 0.15],
  ['lift.0', -1, 1, 0.12], ['lift.1', -1, 1, 0.12], ['lift.2', -1, 1, 0.12],
];
const getP = (c, k) => { const [a, i] = k.split('.'); return i == null ? c[a] ?? 0 : (c[a] || [0, 0, 0])[+i]; };
const setP = (c, k, v) => { const [a, i] = k.split('.'); if (i == null) c[a] = v; else { c[a] = [...(c[a] || [0, 0, 0])]; c[a][+i] = v; } };

/**
 * Szuka korekcji koloru klipu target, by wyglądał jak ref (z jego korekcją i efektami).
 * @returns {Promise<{color, before:number, after:number, refFrames, frames}>}
 */
export async function matchColor(target, ref, { signal, onProgress } = {}) {
  const runner = await getRunner();
  const [frames, refFrames] = await Promise.all([clipFrames(target), clipFrames(ref)]);
  if (!frames.length || !refFrames.length) throw new Error('Nie udało się odczytać klatek (brak pliku albo nieobsługiwany kodek).');
  const refStats = renderStats(runner, refFrames, ref.color, ref.effects || []);
  const effects = target.effects || [];
  const start = { ...DEFAULT_COLOR(), ...JSON.parse(JSON.stringify(target.color || {})) };
  const cost = c => {
    let e = distance(renderStats(runner, frames, c, effects), refStats);
    for (const [k] of PARAMS) e += 0.02 * (getP(c, k) - getP(start, k)) ** 2; // lekko trzymaj się punktu startu
    return e;
  };
  const before = distance(renderStats(runner, frames, start, effects), refStats);
  // Punkt startowy: lepszy z (obecna korekcja, neutralna)
  let cur = start, best = cost(start);
  const neutral = { ...DEFAULT_COLOR(), vignette: start.vignette, lut: start.lut };
  const cn = cost(neutral); if (cn < best) { cur = neutral; best = cn; }
  const steps = PARAMS.map(p => p[3]);
  let evals = 0, rounds = 0;
  const MAX_EVALS = 700;
  while (evals < MAX_EVALS && rounds < 9) {
    if (signal?.aborted) throw Object.assign(new Error('Przerwano'), { name: 'AbortError' });
    let improved = false;
    for (let j = 0; j < PARAMS.length; j++) {
      const [k, lo, hi] = PARAMS[j];
      for (const dir of [1, -1]) {
        const v = Math.max(lo, Math.min(hi, getP(cur, k) + dir * steps[j]));
        if (v === getP(cur, k)) continue;
        const cand = { ...cur }; setP(cand, k, v);
        const e = cost(cand); evals++;
        if (e < best - 1e-6) {
          best = e; cur = cand; improved = true;
          // przyspieszenie w tym samym kierunku
          const v2 = Math.max(lo, Math.min(hi, v + dir * steps[j]));
          const c2 = { ...cur }; setP(c2, k, v2); const e2 = cost(c2); evals++;
          if (e2 < best - 1e-6) { best = e2; cur = c2; }
          break;
        }
      }
    }
    if (!improved) { for (let j = 0; j < steps.length; j++) steps[j] /= 2; rounds++; }
    onProgress?.(Math.min(0.99, Math.max(rounds / 9, evals / MAX_EVALS)));
    if (evals % 40 < 14) await new Promise(r => setTimeout(r, 0)); // nie blokuj interfejsu
  }
  const round = v => Math.round(v * 1000) / 1000;
  for (const [k] of PARAMS) setP(cur, k, round(getP(cur, k)));
  const after = distance(renderStats(runner, frames, cur, effects), refStats);
  onProgress?.(1);
  return { color: cur, before, after, frames, refFrames };
}

// ───────── interfejs ─────────
const isVideoClip = (p, c) => c?.type === 'media' && ['video', 'image'].includes(p.media.find(m => m.id === c.mediaId)?.kind);
function candidates(p, excludeIds) {
  const out = [];
  for (const tr of p.tracks) if (tr.kind === 'video') for (const c of tr.clips) if (isVideoClip(p, c) && !excludeIds.includes(c.id) && mediaRegistry.file(c.mediaId)) out.push({ track: tr, clip: c });
  return out.sort((a, b) => a.clip.start - b.clip.start);
}
let lastRefId = null;

/** Okno dopasowania: cele = zaznaczone klipy wideo (lub klip pod głowicą), wzorzec wybierany kliknięciem. */
export async function openColorMatch(targetIds = null) {
  ensureToolsCss();
  const p = store.project, fps = p.fps || 30;
  let ids = (targetIds || store.selection).filter(id => { const f = store.findClip(id); return f && f.track.kind === 'video' && isVideoClip(p, f.clip); });
  if (!ids.length) {
    const t = store.playhead;
    for (const tr of p.tracks) if (tr.kind === 'video' && !tr.hidden) { const c = tr.clips.find(c => isVideoClip(p, c) && t >= c.start && t < clipEnd(c)); if (c) { ids = [c.id]; break; } }
  }
  if (!ids.length) { toast('Zaznacz klip wideo, którego kolor chcesz dopasować.', { kind: 'warn' }); return; }
  const cands = candidates(p, ids);
  if (!cands.length) { toast('Na osi nie ma innego klipu wideo, do którego można dopasować kolor.', { kind: 'warn' }); return; }
  const target = store.findClip(ids[0]).clip;
  const nameOf = c => c.name || p.media.find(m => m.id === c.mediaId)?.name || 'Klip';

  const cvRef = h('canvas'), cvBefore = h('canvas'), cvAfter = h('canvas');
  const refName = h('b', '—'), status = h('p.kt-status', 'Kliknij ujęcie-wzorzec poniżej – dopasowanie liczy się od razu.');
  const bar = h('div.kt-bar'), progress = h('div.kt-progress', { hidden: true }, bar);
  const refs = h('div.kc-refs');
  const body = h('div.kc-dlg',
    h('div.kc-pair',
      h('div.kc-side', h('span', 'Wzorzec'), cvRef, refName),
      h('div.kc-side', h('span', ids.length > 1 ? `Przed (${ids.length} klipy)` : 'Przed'), cvBefore, h('b', nameOf(target))),
      h('div.kc-side', h('span', 'Po dopasowaniu'), cvAfter, h('b', 'Podgląd wyniku'))),
    status, progress,
    h('div.kc-label', 'Wybierz ujęcie-wzorzec'), refs);
  cvRef.width = cvBefore.width = cvAfter.width = W; cvRef.height = cvBefore.height = cvAfter.height = H;

  const st = { ref: null, results: new Map(), ac: null };
  const dlg = modal({
    title: 'Dopasuj kolor', body, width: 620, onClose: () => st.ac?.abort(),
    actions: [
      { label: 'Anuluj', variant: 'ghost' },
      { label: ids.length > 1 ? `Zastosuj do ${ids.length} klipów` : 'Zastosuj', variant: 'primary', icon: 'check', onClick: () => {
        if (st.results.size !== ids.length) { toast('Najpierw wybierz wzorzec i poczekaj na wynik.', { kind: 'warn' }); return false; }
        store.update(pp => { for (const tr of pp.tracks) for (const c of tr.clips) if (st.results.has(c.id)) c.color = JSON.parse(JSON.stringify(st.results.get(c.id))); }, 'color-match');
        toast(`Dopasowano kolor ${ids.length > 1 ? ids.length + ' klipów' : 'klipu'} do „${nameOf(st.ref)}”. Cofnij: Ctrl+Z`, { kind: 'ok', ms: 3400 });
      } },
    ],
  });
  const applyBtn = dlg.el.querySelector('.k-modal-foot .k-btn-primary');
  if (applyBtn) applyBtn.disabled = true;

  // klatka "przed" (z obecną korekcją)
  getRunner().then(async r => { const f = (await clipFrames(target))[1]; if (f) renderTo(r, f, target.color, target.effects || [], cvBefore); }).catch(() => {});

  const cards = cands.map(({ clip }) => {
    const cv = h('canvas', { width: W, height: H });
    const card = h('button.kc-ref', { type: 'button', title: 'Użyj jako wzorca' }, cv, h('span', nameOf(clip)), h('small', timecode(clip.start, fps)));
    card.addEventListener('click', () => pick(clip, card));
    getRunner().then(async r => { const f = (await clipFrames(clip))[1]; if (f) renderTo(r, f, clip.color, clip.effects || [], cv); }).catch(() => {});
    refs.append(card);
    return { clip, card };
  });

  async function pick(ref, card) {
    st.ac?.abort();
    const ac = st.ac = new AbortController();
    st.ref = ref; lastRefId = ref.id; st.results.clear();
    cards.forEach(c => c.card.classList.toggle('on', c.card === card));
    refName.textContent = nameOf(ref);
    if (applyBtn) applyBtn.disabled = true;
    progress.hidden = false; bar.style.width = '0%';
    status.textContent = 'Dopasowuję…';
    try {
      const r = await getRunner();
      const rf = (await clipFrames(ref))[1]; if (rf) renderTo(r, rf, ref.color, ref.effects || [], cvRef);
      let k = 0, gain = 0;
      for (const id of ids) {
        const tc = store.findClip(id)?.clip; if (!tc) continue;
        const res = await matchColor(tc, ref, { signal: ac.signal, onProgress: f => { bar.style.width = ((k + f) / ids.length * 100).toFixed(1) + '%'; } });
        if (ac !== st.ac) return;
        st.results.set(id, res.color);
        if (id === ids[0]) renderTo(r, res.frames[Math.min(1, res.frames.length - 1)], res.color, tc.effects || [], cvAfter);
        gain += res.before > 0 ? 1 - res.after / res.before : 0;
        k++;
      }
      progress.hidden = true;
      const pctGain = Math.round(Math.max(0, gain / Math.max(1, k)) * 100);
      status.textContent = `Gotowe – różnica koloru mniejsza o ${pctGain}%. Zastosuj albo wybierz inny wzorzec.`;
      if (applyBtn) applyBtn.disabled = false;
    } catch (e) {
      if (e.name === 'AbortError') return;
      console.warn('[colormatch]', e);
      progress.hidden = true;
      status.textContent = 'Nie udało się dopasować: ' + (e.message || e);
    }
  }
  // domyślny wzorzec: ostatnio użyty albo nic (użytkownik klika)
  const last = cards.find(c => c.clip.id === lastRefId);
  if (last) pick(last.clip, last.card);
  if (!cards.length) refs.append(h('div.kc-empty', 'Brak innych klipów wideo.'));
}
