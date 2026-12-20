// Kadr – pomiar i normalizacja głośności (ITU-R BS.1770-4 / EBU R128).
// Czyste funkcje na AudioBuffer albo tablicach Float32Array – bez Web Audio, działa też w Node (testy).
//
//  measureLoudness(channels, sampleRate) → {integrated (LUFS), truePeak (dBTP), samplePeak (dBFS), lra (LU), shortTermMax (LUFS)}
//  normalizeLoudness(channels, sampleRate, {target=-14, truePeak=-1, maxGain=24}) → {gainDb, before, after, limited}
//      (zmienia tablice w miejscu: wzmocnienie do celu + limiter true-peak z wyprzedzeniem)
//  LOUDNESS_TARGETS – cele platform; loudnessTargetForPreset(preset) → LUFS | null

/** Cele głośności (LUFS zintegrowane, szczyt true-peak dBTP). Stan na grudzień 2026. */
export const LOUDNESS_TARGETS = [
  { id: 'platform', label: 'Wg platformy', lufs: null, note: 'YouTube, TikTok, Instagram i X: −14 LUFS' },
  { id: '-14', label: '−14 LUFS (YouTube, TikTok, Instagram, Spotify)', lufs: -14 },
  { id: '-16', label: '−16 LUFS (podcasty, Apple)', lufs: -16 },
  { id: '-23', label: '−23 LUFS (telewizja, EBU R128)', lufs: -23 },
  { id: 'off', label: 'Bez normalizacji', lufs: null },
];
export const TRUE_PEAK_CEILING = -1; // dBTP – zapas na stratne kodowanie AAC/Opus po stronie platformy

/** Cel głośności dla presetu eksportu (pole `loudness` presetu, inaczej −14 dla znanych platform). */
export function loudnessTargetForPreset(preset) {
  if (!preset) return -14;
  if (Number.isFinite(preset.loudness)) return preset.loudness;
  return -14;
}

const LOG10 = Math.log10;
const toDb = v => (v > 0 ? 20 * LOG10(v) : -Infinity);

// ───────── filtr K (dwie sekcje biquad, współczynniki dla dowolnej częstotliwości próbkowania) ─────────
function kWeightingCoefs(fs) {
  // sekcja 1: półka wysokich tonów (+4 dB) – model głowy
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan(Math.PI * f0 / fs);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1 = {
    b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0,
    a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0,
  };
  // sekcja 2: filtr górnoprzepustowy RLB (~38 Hz)
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan(Math.PI * f0 / fs);
  a0 = 1 + K / Q + K * K;
  const s2 = { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [s1, s2];
}
function biquad(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = yi; y[i] = yi;
  }
  return y;
}

/** Średni kwadrat sygnału K-ważonego w blokach (długość blockS, krok stepS). Zwraca Float64Array sum kanałów. */
function blockPowers(channels, fs, blockS, stepS) {
  const [s1, s2] = kWeightingCoefs(fs);
  const n = channels[0]?.length || 0;
  const bl = Math.round(blockS * fs), st = Math.round(stepS * fs);
  if (n < bl) {
    // krótszy niż jeden blok – jeden blok z tego, co jest
    let sum = 0;
    for (const ch of channels) { const k = biquad(biquad(ch, s1), s2); for (let i = 0; i < n; i++) sum += k[i] * k[i]; }
    return n ? Float64Array.of(sum / Math.max(1, n)) : new Float64Array(0);
  }
  // suma kwadratów w krokach "st", potem bloki = suma kolejnych bl/st kroków
  const steps = Math.floor(n / st);
  const stepSum = new Float64Array(steps);
  for (const ch of channels) { // kanały stereo: waga 1,0 (BS.1770 dla L/R)
    const k = biquad(biquad(ch, s1), s2);
    for (let s = 0; s < steps; s++) {
      let acc = 0; const o = s * st;
      for (let i = 0; i < st; i++) { const v = k[o + i]; acc += v * v; }
      stepSum[s] += acc;
    }
  }
  const per = Math.round(bl / st);
  const nb = steps - per + 1;
  const out = new Float64Array(Math.max(0, nb));
  let run = 0;
  for (let s = 0; s < steps; s++) {
    run += stepSum[s];
    if (s >= per) run -= stepSum[s - per];
    if (s >= per - 1) out[s - per + 1] = run / (per * st);
  }
  return out;
}
const blockLufs = p => -0.691 + 10 * LOG10(p);

function gatedLoudness(pows, relGateLU = -10) {
  let sum = 0, n = 0;
  for (const p of pows) if (p > 0 && blockLufs(p) > -70) { sum += p; n++; }
  if (!n) return -Infinity;
  const rel = blockLufs(sum / n) + relGateLU;
  sum = 0; n = 0;
  for (const p of pows) if (p > 0 && blockLufs(p) > -70 && blockLufs(p) > rel) { sum += p; n++; }
  return n ? blockLufs(sum / n) : -Infinity;
}

/** Zakres głośności (LRA, EBU Tech 3342): bloki 3 s co 1 s, bramka −20 LU, percentyle 10–95. */
function loudnessRange(channels, fs) {
  const pows = blockPowers(channels, fs, 3, 1);
  const abs = [...pows].filter(p => p > 0 && blockLufs(p) > -70);
  if (abs.length < 2) return 0;
  const mean = blockLufs(abs.reduce((a, b) => a + b, 0) / abs.length);
  const L = abs.map(blockLufs).filter(l => l > mean - 20).sort((a, b) => a - b);
  if (L.length < 2) return 0;
  const q = f => L[Math.min(L.length - 1, Math.max(0, Math.round(f * (L.length - 1))))];
  return q(0.95) - q(0.1);
}

// ───────── true peak: nadpróbkowanie 4× (filtr sinc z oknem) ─────────
const OS = 4, TAPS = 12; // 12 próbek na fazę → filtr 48-punktowy
const PHASES = (() => {
  const out = [];
  const N = OS * TAPS, mid = (N - 1) / 2;
  for (let ph = 0; ph < OS; ph++) {
    const h = new Float32Array(TAPS);
    for (let k = 0; k < TAPS; k++) {
      const n = k * OS + ph;
      const x = (n - mid) / OS;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * n / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * n / (N - 1)); // Blackman
      h[k] = sinc * w;
    }
    const s = h.reduce((a, b) => a + b, 0) || 1;
    for (let k = 0; k < TAPS; k++) h[k] /= s;
    out.push(h);
  }
  return out;
})();
/** Szczyt między próbkami i, i+1 (największa z 4 interpolowanych wartości i samej próbki). */
function interPeaks(x) {
  const n = x.length, out = new Float32Array(n), half = TAPS / 2;
  for (let i = 0; i < n; i++) {
    let pk = Math.abs(x[i]);
    if (i >= half && i < n - half) {
      for (let ph = 1; ph < OS; ph++) {
        const h = PHASES[ph]; let acc = 0;
        for (let k = 0; k < TAPS; k++) acc += h[k] * x[i - half + 1 + k];
        const a = Math.abs(acc); if (a > pk) pk = a;
      }
    }
    out[i] = pk;
  }
  return out;
}
function truePeakOf(channels) {
  let tp = 0, sp = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > sp) sp = a; }
    // pełne nadpróbkowanie tylko wokół głośnych fragmentów (szybciej dla długich plików)
    const thr = sp * 0.5;
    const half = TAPS / 2;
    for (let i = half; i < ch.length - half; i++) {
      const a = Math.abs(ch[i]); if (a > tp) tp = a;
      if (a < thr && Math.abs(ch[i + 1]) < thr) continue;
      for (let ph = 1; ph < OS; ph++) {
        const h = PHASES[ph]; let acc = 0;
        for (let k = 0; k < TAPS; k++) acc += h[k] * ch[i - half + 1 + k];
        const v = Math.abs(acc); if (v > tp) tp = v;
      }
    }
  }
  return { truePeak: toDb(Math.max(tp, sp)), samplePeak: toDb(sp) };
}

const chans = x => (Array.isArray(x) ? x : [...Array(x.numberOfChannels)].map((_, c) => x.getChannelData(c)));

/** Pomiar głośności. channels: Float32Array[] albo AudioBuffer. */
export function measureLoudness(channels, sampleRate) {
  const ch = chans(channels);
  const fs = sampleRate || channels.sampleRate;
  const pows = blockPowers(ch, fs, 0.4, 0.1);
  const st = blockPowers(ch, fs, 3, 0.1);
  let shortTermMax = -Infinity;
  for (const p of st) if (p > 0) shortTermMax = Math.max(shortTermMax, blockLufs(p));
  return { integrated: gatedLoudness(pows), lra: loudnessRange(ch, fs), shortTermMax, ...truePeakOf(ch) };
}

/**
 * Limiter szczytów (true-peak) z wyprzedzeniem: wzmocnienie nigdy nie przekracza wymaganego w żadnej próbce,
 * narasta liniowo przez czas wyprzedzenia (bez trzasków), wraca z czasem zwolnienia. Kanały sprzężone (bez przesuwania obrazu stereo).
 */
export function limitTruePeak(channels, fs, ceilingDb = TRUE_PEAK_CEILING, { lookaheadMs = 1.5, releaseMs = 80 } = {}) {
  const ch = chans(channels);
  const n = ch[0].length, ceil = Math.pow(10, ceilingDb / 20);
  const req = new Float32Array(n).fill(1);
  let any = false;
  for (const c of ch) {
    const pk = interPeaks(c);
    for (let i = 0; i < n; i++) if (pk[i] > ceil) { const g = ceil / pk[i]; if (g < req[i]) { req[i] = g; any = true; } }
  }
  if (!any) return { limited: false, maxReductionDb: 0 };
  const L = Math.max(1, Math.round(lookaheadMs / 1000 * fs));
  // minimum w oknie [i-L, i+L] (kolejka monotoniczna)
  const mn = new Float32Array(n);
  const dq = new Int32Array(n + 2 * L + 1); let head = 0, tail = 0;
  for (let j = 0, i = -L; i < n; j++, i++) {
    if (j < n) { while (tail > head && req[dq[tail - 1]] >= req[j]) tail--; dq[tail++] = j; }
    if (i >= 0) { while (dq[head] < i - L) head++; mn[i] = req[dq[head]]; }
  }
  // średnia krocząca [i-L, i] z mn – każdy składnik ≤ req[i], więc średnia też
  const g = new Float32Array(n);
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += mn[i];
    if (i > L) run -= mn[i - L - 1];
    g[i] = run / Math.min(i + 1, L + 1);
  }
  // zwolnienie: wzrost ograniczony, spadek natychmiast (ale już wygładzony)
  const rel = 1 - Math.exp(-1 / (releaseMs / 1000 * fs));
  let cur = 1, minG = 1;
  for (let i = 0; i < n; i++) {
    const t = g[i];
    cur = t < cur ? t : cur + (t - cur) * rel;
    if (cur > req[i]) cur = req[i];
    g[i] = cur; if (cur < minG) minG = cur;
  }
  for (const c of ch) for (let i = 0; i < n; i++) c[i] *= g[i];
  return { limited: true, maxReductionDb: -toDb(minG) };
}

/**
 * Normalizuje głośność do celu (LUFS) + limiter true-peak. Zmienia dane w miejscu.
 * @returns {{gainDb, before, after, limited, maxReductionDb, capped}}
 */
export function normalizeLoudness(channels, sampleRate, { target = -14, truePeak = TRUE_PEAK_CEILING, maxGain = 24 } = {}) {
  const ch = chans(channels);
  const fs = sampleRate || channels.sampleRate;
  const before = measureLoudness(ch, fs);
  if (!Number.isFinite(before.integrated)) return { gainDb: 0, before, after: before, limited: false, maxReductionDb: 0, capped: false, silent: true };
  let gainDb = target - before.integrated;
  const capped = gainDb > maxGain;
  if (capped) gainDb = maxGain;
  const g = Math.pow(10, gainDb / 20);
  for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= g;
  const lim = limitTruePeak(ch, fs, truePeak - 0.15); // mały zapas: pomiar TP w odtwarzaczach bywa o ~0,1 dB wyższy
  const after = measureLoudness(ch, fs);
  return { gainDb, before, after, capped, ...lim };
}

export const fmtLufs = v => (Number.isFinite(v) ? v.toFixed(1).replace('.', ',').replace('-', '−') : '−∞');
