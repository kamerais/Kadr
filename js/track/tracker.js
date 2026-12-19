// Śledzenie ruchu: dopasowanie wzorca (znormalizowana korelacja wzajemna) klatka po klatce,
// z przewidywaniem ruchu, dokładnością podpikselową i powolną aktualizacją wzorca (obiekt może się zmieniać).
// Klatki pochodzą z dekodera dokładnego (WebCodecs przez frameSource.getExactFrame) – tak jak w eksporcie.
import { getExactFrame } from '../engine/frameSource.js';

const TPL_MAX = 48;     // największy bok wzorca w pikselach roboczych
const TPL_MIN = 10;
const LOST_NCC = 0.38;  // poniżej – klatka uznana za niepewną
const LOST_STOP = 10;   // tyle niepewnych klatek z rzędu = obiekt zgubiony

/** Szarość (Float32) z prostokąta klatki, przeskalowanego do dw×dh. Pola poza klatką = NaN. */
function grab(frame, FW, FH, sx, sy, sw, sh, dw, dh, cv) {
  if (cv.width !== dw || cv.height !== dh) { cv.width = dw; cv.height = dh; }
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, dw, dh);
  // przycięcie do klatki (drawImage poza obrazem zostawia przezroczyste piksele)
  const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(FW, sx + sw), y1 = Math.min(FH, sy + sh);
  if (x1 > x0 && y1 > y0) {
    const kx = dw / sw, ky = dh / sh;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(frame, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * kx, (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
  }
  const d = ctx.getImageData(0, 0, dw, dh).data;
  const g = new Float32Array(dw * dh);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j + 3] < 128 ? NaN : 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return g;
}

/** Wzorzec bez średniej + norma (NaN → średnia). */
function prepTemplate(raw) {
  let sum = 0, n = 0;
  for (const v of raw) if (v === v) { sum += v; n++; }
  const mean = n ? sum / n : 0;
  const z = new Float32Array(raw.length); let ss = 0;
  for (let i = 0; i < raw.length; i++) { const v = raw[i] === raw[i] ? raw[i] - mean : 0; z[i] = v; ss += v * v; }
  return { z, norm: Math.sqrt(ss) || 1, flat: ss / Math.max(1, raw.length) < 4 };
}

/** Mapa NCC wzorca (tw×th) w obszarze (W×H). Zwraca najlepsze dopasowanie z dokładnością podpikselową. */
function match(area, W, H, tpl, tw, th) {
  const ow = W - tw + 1, oh = H - th + 1;
  if (ow < 1 || oh < 1) return null;
  // całki obrazów sumy i sumy kwadratów (NaN = 0, osobny licznik ważnych pikseli)
  const IW = W + 1, S = new Float64Array(IW * (H + 1)), Q = new Float64Array(IW * (H + 1)), C = new Float64Array(IW * (H + 1));
  for (let y = 0; y < H; y++) {
    let rs = 0, rq = 0, rc = 0;
    for (let x = 0; x < W; x++) {
      const v = area[y * W + x], ok = v === v;
      if (ok) { rs += v; rq += v * v; rc++; }
      const k = (y + 1) * IW + x + 1;
      S[k] = S[k - IW] + rs; Q[k] = Q[k - IW] + rq; C[k] = C[k - IW] + rc;
    }
  }
  const box = (A, x, y) => A[(y + th) * IW + x + tw] - A[y * IW + x + tw] - A[(y + th) * IW + x] + A[y * IW + x];
  const N = tw * th, z = tpl.z;
  const map = new Float32Array(ow * oh);
  let best = -2, bx = 0, by = 0;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      if (box(C, x, y) < N * 0.6) { map[y * ow + x] = -1; continue; }
      let acc = 0;
      for (let j = 0; j < th; j++) {
        const ro = (y + j) * W + x, to = j * tw;
        for (let i = 0; i < tw; i++) { const v = area[ro + i]; if (v === v) acc += v * z[to + i]; }
      }
      const s = box(S, x, y), q = box(Q, x, y);
      const varI = q - s * s / N;
      const r = varI > 1e-6 ? acc / (Math.sqrt(varI) * tpl.norm) : 0;
      map[y * ow + x] = r;
      if (r > best) { best = r; bx = x; by = y; }
    }
  }
  // dopasowanie paraboli w osiach
  const at = (x, y) => (x < 0 || y < 0 || x >= ow || y >= oh) ? best : map[y * ow + x];
  const sub = (a, b, c) => { const d = a - 2 * b + c; return Math.abs(d) > 1e-6 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)) : 0; };
  const fx = bx + sub(at(bx - 1, by), best, at(bx + 1, by));
  const fy = by + sub(at(bx, by - 1), best, at(bx, by + 1));
  return { x: fx, y: fy, score: best };
}

/**
 * Śledzi obiekt w źródle klipu.
 * @param {object} o
 * @param {string} o.mediaId
 * @param {{x:number,y:number,w:number,h:number}} o.box – zaznaczenie w ułamkach klatki (środek + rozmiar) w czasie o.from
 * @param {number} o.from – czas źródła startu (s)
 * @param {number} o.to – czas źródła końca (s); mniejszy od from = śledzenie wstecz
 * @param {number} o.step – krok w czasie źródła (s), zwykle 1/fps projektu × prędkość klipu
 * @param {(samples:Array, info:object)=>void} [o.onProgress]
 * @param {AbortSignal} [o.signal]
 * @returns {Promise<{samples:Array, lost:boolean, stopped:boolean}>} samples: [[s, x, y, conf]]
 */
export async function trackObject({ mediaId, box, from, to, step, onProgress, signal }) {
  const dir = to >= from ? 1 : -1;
  const n = Math.max(1, Math.floor(Math.abs(to - from) / step + 1e-6) + 1);
  const cv = new OffscreenCanvas(8, 8);
  const samples = [];
  let pos = { x: box.x, y: box.y }, vel = { x: 0, y: 0 };
  let tpl = null, tplRaw = null, tw = 0, th = 0, k = 1, FW = 0, FH = 0;
  let lostRun = 0, lost = false, stopped = false;
  const slot = 'track:' + mediaId;
  // Wstecz dekoder musiałby szukać od klatki kluczowej za każdym razem – idziemy więc paczkami do przodu.
  const times = [];
  for (let i = 0; i < n; i++) times.push(from + dir * i * step);

  const frames = frameIter(mediaId, times, dir, slot, signal);
  for (let i = 0; i < times.length; i++) {
    if (signal?.aborted) { stopped = true; break; }
    const s = times[i];
    const f = (await frames.next()).value;
    if (!f) break;
    try {
      if (!tpl) {
        FW = f.width; FH = f.height;
        const bw = Math.max(4, box.w * FW), bh = Math.max(4, box.h * FH);
        k = Math.min(1.5, TPL_MAX / Math.max(bw, bh));
        tw = Math.max(TPL_MIN, Math.round(bw * k)); th = Math.max(TPL_MIN, Math.round(bh * k));
        tplRaw = grab(f.image, FW, FH, pos.x * FW - tw / k / 2, pos.y * FH - th / k / 2, tw / k, th / k, tw, th, cv);
        tpl = prepTemplate(tplRaw);
        samples.push([s, pos.x, pos.y, 1]);
        onProgress?.(samples, { i: 1, n, s, conf: 1 });
        continue;
      }
      const pred = { x: pos.x + vel.x, y: pos.y + vel.y };
      let res = null, R = Math.max(12, Math.round(0.6 * Math.max(tw, th)));
      for (let attempt = 0; attempt < 2; attempt++) {
        const aw = tw + 2 * R, ah = th + 2 * R;
        const sx = pred.x * FW - aw / k / 2, sy = pred.y * FH - ah / k / 2;
        const area = grab(f.image, FW, FH, sx, sy, aw / k, ah / k, aw, ah, cv);
        const m = match(area, aw, ah, tpl, tw, th);
        if (m) {
          const cx = (sx + (m.x + tw / 2) / k) / FW, cy = (sy + (m.y + th / 2) / k) / FH;
          if (!res || m.score > res.score) res = { x: cx, y: cy, score: m.score, area, aw, mx: m.x, my: m.y };
        }
        if (res && res.score >= 0.6) break;
        R *= 2; // szybki ruch – szersze szukanie
      }
      const conf = res ? Math.max(0, Math.min(1, res.score)) : 0;
      if (res && conf >= LOST_NCC) {
        const nv = { x: res.x - pos.x, y: res.y - pos.y };
        vel = { x: vel.x * 0.5 + nv.x * 0.5, y: vel.y * 0.5 + nv.y * 0.5 };
        pos = { x: res.x, y: res.y };
        lostRun = 0;
        // powolna aktualizacja wzorca przy pewnym dopasowaniu (oświetlenie, obrót)
        if (conf > 0.8 && !tpl.flat) {
          const ix = Math.round(res.mx), iy = Math.round(res.my);
          for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
            const v = res.area[(iy + y) * res.aw + ix + x];
            if (v === v) tplRaw[y * tw + x] = tplRaw[y * tw + x] * 0.88 + v * 0.12;
          }
          tpl = prepTemplate(tplRaw);
        }
      } else {
        pos = pred; vel = { x: vel.x * 0.7, y: vel.y * 0.7 };
        if (++lostRun >= LOST_STOP) { lost = true; samples.splice(samples.length - (LOST_STOP - 1)); break; }
      }
      pos.x = Math.max(-0.2, Math.min(1.2, pos.x)); pos.y = Math.max(-0.2, Math.min(1.2, pos.y));
      samples.push([+s.toFixed(5), +pos.x.toFixed(5), +pos.y.toFixed(5), +conf.toFixed(2)]);
      if ((i & 3) === 0 || i === times.length - 1) onProgress?.(samples, { i: i + 1, n, s, conf });
    } finally { f.close(); }
  }
  frames.return?.();
  if (dir < 0) samples.reverse();
  return { samples, lost, stopped };
}

/**
 * Klatki w kolejności śledzenia. Wstecz: dekoder idzie tylko do przodu, więc pobieramy paczki
 * (po kolei od najwcześniejszej), zmniejszamy do ≤1280 px i oddajemy od końca.
 */
async function* frameIter(mediaId, times, dir, slot, signal) {
  if (dir > 0) {
    for (const s of times) { const f = await getExactFrame(mediaId, s, { slot }); if (!f) return; yield f; }
    return;
  }
  const CH = 24;
  for (let i = 0; i < times.length; i += CH) {
    const chunk = times.slice(i, i + CH).reverse(); // rosnąco
    const imgs = [];
    try {
      for (const s of chunk) {
        if (signal?.aborted) return;
        const f = await getExactFrame(mediaId, s, { slot });
        if (!f) break;
        try {
          const k = Math.min(1, 1280 / f.width);
          const bmp = await createImageBitmap(f.image, { resizeWidth: Math.round(f.width * k), resizeHeight: Math.round(f.height * k), resizeQuality: 'medium' });
          imgs.push({ image: bmp, width: bmp.width, height: bmp.height, close() { bmp.close(); } });
        } finally { f.close(); }
      }
      while (imgs.length) yield imgs.pop();
    } finally { for (const x of imgs) x.close(); }
    if (imgs.length < chunk.length && !imgs.length && chunk.length) { /* koniec materiału */ }
  }
}

/** Średni kolor (0..1) kwadratu wokół punktu klatki źródła – do pipety kluczowania. */
export async function sampleColor(mediaId, s, u, v, radius = 3) {
  const f = await getExactFrame(mediaId, s, { slot: 'pick:' + mediaId });
  if (!f) return null;
  try {
    const cv = new OffscreenCanvas(radius * 2 + 1, radius * 2 + 1), ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(f.image, u * f.width - radius, v * f.height - radius, cv.width, cv.height, 0, 0, cv.width, cv.height);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    return n ? [r / n / 255, g / n / 255, b / n / 255] : null;
  } finally { f.close(); }
}

/** Dominujący nasycony kolor przy brzegach klatki (zwykle tło green/blue screenu). */
export async function guessKeyColor(mediaId, s) {
  const f = await getExactFrame(mediaId, s, { slot: 'pick:' + mediaId });
  if (!f) return null;
  try {
    const W = 160, H = Math.max(8, Math.round(160 * f.height / f.width));
    const cv = new OffscreenCanvas(W, H), ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(f.image, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const bins = new Map();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const edge = x < W * 0.18 || x > W * 0.82 || y < H * 0.15; // boki i góra (dół często zajęty przez osobę)
      if (!edge) continue;
      const i = (y * W + x) * 4, r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx > 0 ? (mx - mn) / mx : 0;
      if (sat < 0.25 || mx < 0.15) continue;
      let hue = mx === r ? (g - b) / (mx - mn) : mx === g ? 2 + (b - r) / (mx - mn) : 4 + (r - g) / (mx - mn);
      hue = ((hue * 60) + 360) % 360;
      const key = Math.round(hue / 15);
      const e = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b; bins.set(key, e);
    }
    let best = null;
    for (const e of bins.values()) if (!best || e.n > best.n) best = e;
    return best && best.n > 20 ? [best.r / best.n, best.g / best.n, best.b / best.n] : null;
  } finally { f.close(); }
}
