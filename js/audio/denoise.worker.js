// Kadr – odszumianie mowy (Web Worker). Bramkowanie widmowe: STFT 1024 / przeskok 256 (okno sqrt-Hann),
// profil szumu z najcichszych ramek, wzmocnienie typu Wiener z podłogą, wygładzenie w czasie i częstotliwości.
const N = 1024, HOP = 256, BINS = N / 2 + 1;

function fftTables(n) {
  const rev = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  return { rev, cos, sin };
}
const T = fftTables(N);
function fft(re, im, inv) {
  const { rev, cos, sin } = T;
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) for (let j = 0; j < half; j++) {
      const wr = cos[j * step], wi = inv ? sin[j * step] : -sin[j * step];
      const a = i + j, b = a + half;
      const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}
const win = new Float64Array(N);
for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));

function process(x, strength, report) {
  const frames = Math.max(1, Math.ceil((x.length + N) / HOP));
  const re = new Float64Array(N), im = new Float64Array(N);
  const mag = new Float32Array(frames * BINS);
  const energy = new Float64Array(frames);
  const at = f => f * HOP - N; // początek ramki (z zapasem na wejście)
  // 1) widmo amplitud wszystkich ramek
  for (let f = 0; f < frames; f++) {
    const s = at(f);
    for (let i = 0; i < N; i++) { const k = s + i; re[i] = k >= 0 && k < x.length ? x[k] * win[i] : 0; im[i] = 0; }
    fft(re, im, false);
    let e = 0;
    for (let b = 0; b < BINS; b++) { const m = Math.hypot(re[b], im[b]); mag[f * BINS + b] = m; e += m * m; }
    energy[f] = e;
    if ((f & 1023) === 0) report(0.4 * f / frames);
  }
  // 2) profil szumu: średnia moc widmowa 20% najcichszych (niezerowych) ramek
  const idx = [...energy.keys()].filter(f => energy[f] > 1e-12).sort((a, b) => energy[a] - energy[b]);
  const take = idx.slice(0, Math.max(1, Math.round(idx.length * 0.2)));
  const noise = new Float64Array(BINS);
  for (const f of take) for (let b = 0; b < BINS; b++) { const m = mag[f * BINS + b]; noise[b] += m * m / take.length; }
  // 3) wzmocnienia + synteza
  const over = 1 + 3 * strength;                     // nadodejmowanie szumu
  const floor = Math.pow(10, -(6 + 24 * strength) / 20); // maks. tłumienie
  const out = new Float32Array(x.length);
  const gPrev = new Float64Array(BINS).fill(1), g = new Float64Array(BINS), gs = new Float64Array(BINS);
  for (let f = 0; f < frames; f++) {
    const s = at(f);
    for (let i = 0; i < N; i++) { const k = s + i; re[i] = k >= 0 && k < x.length ? x[k] * win[i] : 0; im[i] = 0; }
    fft(re, im, false);
    for (let b = 0; b < BINS; b++) {
      const m = mag[f * BINS + b], nn = noise[b] * over, p = m * m;
      g[b] = Math.max(floor, p > 1e-20 ? Math.max(0, (p - nn) / p) : 0);
    }
    for (let b = 0; b < BINS; b++) gs[b] = (g[Math.max(0, b - 1)] + 2 * g[b] + g[Math.min(BINS - 1, b + 1)]) / 4;
    for (let b = 0; b < BINS; b++) {
      // szybkie otwarcie, wolniejsze zamykanie (mniej „muzycznego szumu”)
      const v = gs[b] > gPrev[b] ? gs[b] : gPrev[b] * 0.6 + gs[b] * 0.4;
      gPrev[b] = v;
      re[b] *= v; im[b] *= v;
      if (b > 0 && b < N / 2) { re[N - b] = re[b]; im[N - b] = -im[b]; }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < out.length) out[k] += re[i] / N * win[i] / 2; }
    if ((f & 1023) === 0) report(0.4 + 0.6 * f / frames);
  }
  return out;
}

self.onmessage = e => {
  const { id, channels, strength } = e.data;
  try {
    const n = channels.length;
    const out = channels.map((ch, c) => process(ch, strength, p => self.postMessage({ id, progress: (c + p) / n })));
    self.postMessage({ id, done: true, channels: out }, out.map(c => c.buffer));
  } catch (err) { self.postMessage({ id, error: String(err?.message || err) }); }
};
