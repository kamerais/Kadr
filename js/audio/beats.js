// Kadr – wykrywanie rytmu muzyki (czyste funkcje, bez DOM – działa też w Node do testów).
// Wynik to PROPOZYCJE: interfejs pokazuje je użytkownikowi, a znaczniki powstają dopiero po zatwierdzeniu.
// Nic tu nie tnie klipów.
//
//  detectBeats(channels | AudioBuffer, sampleRate, {from, to, minBpm, maxBpm}) →
//    {bpm, period, confidence (0..1), beats:[{t (s w źródle), strength (0..1), bar (0-3, 0 = pierwsza miara taktu)}], envelope, hop}
//  pickBeats(beats, {every:1|2|4, minStrength:0..1, offset:s}) → przefiltrowana lista
//
// Metoda: obwiednia początków dźwięków (strumień widmowy w skali logarytmicznej, pasma ważone), tempo z autokorelacji
// z łagodną preferencją 120 BPM, śledzenie uderzeń programowaniem dynamicznym (D. Ellis, 2007), takt 4/4 z energii basu.

const TARGET_SR = 22050;
const FFT_N = 1024;

function mono(channels, from, to, fs) {
  const a = Math.max(0, Math.floor(from * fs)), b = Math.min(channels[0].length, Math.ceil(to * fs));
  const n = Math.max(0, b - a), out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[a + i] / channels.length;
  return out;
}
/** Proste zmniejszenie częstotliwości próbkowania (średnia z k próbek – wystarczy do obwiedni rytmu). */
function decimate(x, k) {
  if (k <= 1) return x;
  const n = Math.floor(x.length / k), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < k; j++) s += x[i * k + j]; out[i] = s / k; }
  return out;
}

// FFT radix-2 (w miejscu) na tablicach re/im
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** Obwiednia początków (onset strength) + energia basu na ramkę. */
function onsetEnvelope(x, sr, hop) {
  const frames = Math.max(0, Math.floor((x.length - FFT_N) / hop) + 1);
  const win = new Float32Array(FFT_N);
  for (let i = 0; i < FFT_N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT_N - 1));
  // ~40 pasm logarytmicznych 30 Hz … 8 kHz
  const NB = 40, edges = [];
  for (let b = 0; b <= NB; b++) edges.push(Math.max(1, Math.round(30 * Math.pow(8000 / 30, b / NB) * FFT_N / sr)));
  const bassTop = Math.round(150 * FFT_N / sr);
  const env = new Float32Array(frames), bass = new Float32Array(frames);
  let prev = new Float32Array(NB);
  const re = new Float32Array(FFT_N), im = new Float32Array(FFT_N), cur = new Float32Array(NB);
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    for (let i = 0; i < FFT_N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let bs = 0;
    for (let k = 1; k <= bassTop; k++) bs += re[k] * re[k] + im[k] * im[k];
    bass[f] = Math.sqrt(bs);
    for (let b = 0; b < NB; b++) {
      let s = 0; const k0 = edges[b], k1 = Math.max(k0 + 1, edges[b + 1]);
      for (let k = k0; k < k1 && k < FFT_N / 2; k++) s += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      cur[b] = Math.log1p(100 * s / (k1 - k0));
    }
    let flux = 0;
    for (let b = 0; b < NB; b++) { const d = cur[b] - prev[b]; if (d > 0) flux += d; }
    env[f] = f ? flux : 0;
    const t = prev; prev = cur.slice(); cur.set(t);
  }
  // usunięcie wolnej składowej (średnia krocząca ~1 s) i normalizacja
  const w = Math.max(1, Math.round(sr / hop));
  const out = new Float32Array(frames);
  let run = 0;
  for (let i = 0; i < frames; i++) {
    run += env[i]; if (i >= w) run -= env[i - w];
    out[i] = Math.max(0, env[i] - run / Math.min(i + 1, w));
  }
  let sd = 0; for (const v of out) sd += v * v; sd = Math.sqrt(sd / Math.max(1, frames)) || 1;
  for (let i = 0; i < frames; i++) out[i] /= sd;
  return { env: out, bass };
}

/** Tempo z autokorelacji obwiedni (preferencja log-normalna wokół 120 BPM). */
function estimateTempo(env, fps, minBpm, maxBpm) {
  const minLag = Math.max(1, Math.floor(60 * fps / maxBpm)), maxLag = Math.ceil(60 * fps / minBpm);
  const n = env.length;
  const ac = new Float32Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0; for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (n - lag || 1);
  }
  let best = -1, bestLag = minLag, total = 0, cnt = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 * fps / lag;
    const pref = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 1.0, 2));
    // wzmocnienie przez harmoniczne (2× i ½× okres)
    const harm = ac[lag] + 0.5 * (ac[Math.min(maxLag + 1, lag * 2)] || 0) + 0.25 * (lag % 2 ? 0 : ac[lag / 2] || 0);
    const sc = harm * pref;
    total += Math.max(0, ac[lag]); cnt++;
    if (sc > best) { best = sc; bestLag = lag; }
  }
  // dokładniejszy okres: interpolacja paraboliczna
  const y0 = ac[bestLag - 1], y1 = ac[bestLag], y2 = ac[bestLag + 1];
  const den = y0 - 2 * y1 + y2;
  const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) : 0;
  const period = bestLag + frac;
  const mean = total / Math.max(1, cnt);
  const confidence = mean > 0 ? Math.max(0, Math.min(1, (y1 / mean - 1) / 3)) : 0;
  return { period, bpm: 60 * fps / period, confidence };
}

/** Śledzenie uderzeń (programowanie dynamiczne). Zwraca indeksy ramek. */
function trackBeats(env, period, tightness = 100) {
  const n = env.length;
  if (!n) return [];
  const score = new Float32Array(n), back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2), hi = Math.round(period * 2);
  for (let i = 0; i < n; i++) {
    let best = 0, bi = -1;
    for (let p = i - hi; p <= i - lo; p++) {
      if (p < 0) continue;
      const d = Math.log((i - p) / period);
      const s = score[p] - tightness * d * d;
      if (bi < 0 || s > best) { best = s; bi = p; }
    }
    score[i] = env[i] + (bi >= 0 ? Math.max(0, best) : 0);
    back[i] = bi >= 0 && best > 0 ? bi : -1;
  }
  // start z najlepszego wyniku w ostatnim okresie
  let end = n - 1, bs = -Infinity;
  for (let i = Math.max(0, n - Math.ceil(period)); i < n; i++) if (score[i] > bs) { bs = score[i]; end = i; }
  const beats = [];
  for (let i = end; i >= 0; i = back[i]) { beats.push(i); if (back[i] < 0) break; }
  beats.reverse();
  // dopełnij początek (przed pierwszym wykrytym uderzeniem) siatką tempa
  let first = beats[0];
  while (first - period >= 0) { first -= period; beats.unshift(Math.round(first)); }
  return beats;
}

/**
 * @param {Float32Array[]|AudioBuffer} input
 * @param {number} [sampleRate]
 * @param {{from?:number, to?:number, minBpm?:number, maxBpm?:number}} [o] – zakres w sekundach źródła
 */
export function detectBeats(input, sampleRate, o = {}) {
  const channels = Array.isArray(input) ? input : [...Array(input.numberOfChannels)].map((_, c) => input.getChannelData(c));
  const fs = sampleRate || input.sampleRate;
  const from = Math.max(0, o.from || 0), to = Math.min(channels[0].length / fs, o.to ?? Infinity);
  const k = Math.max(1, Math.round(fs / TARGET_SR));
  const sr = fs / k;
  const x = decimate(mono(channels, from, to, fs), k);
  const hop = Math.round(sr * 0.0116); // ~11,6 ms
  const fps = sr / hop;
  const { env, bass } = onsetEnvelope(x, sr, hop);
  if (env.length < fps * 2) return { bpm: 0, period: 0, confidence: 0, beats: [], envelope: env, hop: 1 / fps };
  const { period, bpm, confidence } = estimateTempo(env, fps, o.minBpm || 60, o.maxBpm || 200);
  const idx = trackBeats(env, period);
  // siła uderzenia: maksimum obwiedni w oknie ±2 ramki, znormalizowane do 95. percentyla
  const raw = idx.map(i => { let m = 0; for (let j = Math.max(0, i - 2); j <= Math.min(env.length - 1, i + 2); j++) m = Math.max(m, env[j]); return m; });
  const sorted = [...raw].sort((a, b) => a - b), p95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
  // takt 4/4: faza z największą energią basu + siłą
  const phaseScore = [0, 0, 0, 0];
  idx.forEach((i, n) => { phaseScore[n % 4] += bass[i] || 0; });
  const ph = phaseScore.indexOf(Math.max(...phaseScore));
  const beats = idx.map((i, n) => ({
    t: from + (i * hop + FFT_N * 0.75) / sr, // flux rośnie, gdy początek dźwięku wchodzi w okno Hanna – ~¾ okna
    strength: Math.max(0, Math.min(1, raw[n] / p95)),
    bar: ((n - ph) % 4 + 4) % 4,
  })).filter(b => b.t >= from && b.t <= to);
  return { bpm, period: period / fps, confidence, beats, envelope: env, hop: 1 / fps };
}

/** Filtr propozycji: co które uderzenie, minimalna siła, przesunięcie. */
export function pickBeats(beats, { every = 1, minStrength = 0, offset = 0 } = {}) {
  return beats
    .filter((b, i) => (every === 4 ? b.bar === 0 : every === 2 ? b.bar % 2 === 0 : true))
    .filter(b => b.strength >= minStrength)
    .map(b => ({ ...b, t: b.t + offset }));
}

/** Zmiana tempa ×2 / ×½ na gotowej liście (gdy algorytm złapał pół- lub podwójne tempo). */
export function rescaleBeats(res, factor) {
  const b = res.beats;
  if (!b.length) return res;
  let beats;
  if (factor === 2) {
    beats = [];
    for (let i = 0; i < b.length; i++) {
      beats.push({ ...b[i], bar: (b[i].bar * 2) % 4 });
      if (i < b.length - 1) beats.push({ t: (b[i].t + b[i + 1].t) / 2, strength: Math.min(b[i].strength, b[i + 1].strength) * 0.6, bar: (b[i].bar * 2 + 1) % 4 });
    }
  } else {
    const kept = b.filter(x => x.bar % 2 === 0);
    const i0 = Math.max(0, kept.findIndex(x => x.bar === 0));
    beats = kept.map((x, i) => ({ ...x, bar: ((i - i0) % 4 + 4) % 4 }));
  }
  return { ...res, beats, bpm: res.bpm * factor, period: res.period / factor };
}
