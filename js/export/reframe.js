// Kadr – dopasowanie kadru przy eksporcie do innych proporcji (np. pion 9:16 z poziomego 16:9).
//  * tryby: 'auto' (auto-reframe – kadr podąża za twarzą / głównym obiektem), 'center' (stałe przycięcie z przesunięciem),
//    'contain' (cały obraz, czarne pasy), 'blur' (cały obraz na rozmytym tle).
//  * analiza auto-reframe: przebieg po klatkach w niskiej rozdzielczości → surowy cel (twarz albo mapa istotności:
//    ruch + krawędzie + odcień skóry + preferencja środka) → wykrycie cięć → wygładzenie jak operator kamery
//    (strefa martwa, maks. prędkość panoramy, łagodny start/stop, lekkie wyprzedzenie).
//  * napisy (ścieżki z role 'subtitles') nie są przycinane – rysujemy je ponownie w rozdzielczości wyjścia.
import { store } from '../core/store.js';
import { clipEnd, valueAt } from '../core/model.js';

export const SUBTITLE_ROLE = 'subtitles';
export const FIT_MODES = [
  { id: 'auto', label: 'Auto-reframe', desc: 'Kadr podąża za twarzą lub głównym obiektem' },
  { id: 'center', label: 'Wyśrodkuj', desc: 'Stałe przycięcie, przesunięcie suwakiem' },
  { id: 'contain', label: 'Pasy', desc: 'Cały obraz z czarnymi pasami' },
  { id: 'blur', label: 'Rozmyte tło', desc: 'Cały obraz na rozmytym tle' },
];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Czy proporcje wyjścia różnią się od proporcji projektu. */
export const aspectDiffers = (pw, ph, ow, oh) => Math.abs(Math.log((pw / ph) / (ow / oh))) > 0.01;
/** Domyślny tryb: poziom → pion/4:5 = auto-reframe, pion → poziom = rozmyte tło, reszta = pasy. */
export function defaultFit(pw, ph, ow, oh) {
  if (!aspectDiffers(pw, ph, ow, oh)) return 'contain';
  const src = pw / ph, out = ow / oh;
  if (out < src * 0.85) return 'auto';
  if (out > src * 1.2) return 'blur';
  return 'contain';
}

/** Prostokąt przycięcia źródła (srcW×srcH) do proporcji wyjścia, środek (cx, cy) w ułamkach źródła. */
export function cropRect(srcW, srcH, outW, outH, cx = 0.5, cy = 0.5) {
  const a = outW / outH;
  let w, h;
  if (srcW / srcH > a) { h = srcH; w = srcH * a; } else { w = srcW; h = srcW / a; }
  return { x: clamp(cx * srcW - w / 2, 0, srcW - w), y: clamp(cy * srcH - h / 2, 0, srcH - h), w, h };
}
/** Oś, wzdłuż której przesuwa się kadr ('x' gdy wyjście węższe od źródła). */
export const freeAxis = (srcW, srcH, outW, outH) => (srcW / srcH > outW / outH ? 'x' : 'y');
/** Środek kadru „Wyśrodkuj” z przesunięciem -1…1 (od lewej/góry do prawej/dołu). */
export function offsetCenter(srcW, srcH, outW, outH, offset = 0) {
  const r = cropRect(srcW, srcH, outW, outH);
  const axis = freeAxis(srcW, srcH, outW, outH);
  const free = axis === 'x' ? 1 - r.w / srcW : 1 - r.h / srcH;
  const c = 0.5 + clamp(offset, -1, 1) * free / 2;
  return axis === 'x' ? { cx: c, cy: 0.5 } : { cx: 0.5, cy: c };
}

// ───────────────────────────── ścieżka kadru ─────────────────────────────
/** Środek kadru w czasie t (interpolacja, skok na cięciach). */
export function pathAt(path, t) {
  const T = path.times, n = T.length;
  if (!n) return { cx: 0.5, cy: 0.5 };
  if (t <= T[0]) return { cx: path.x[0], cy: path.y[0] };
  if (t >= T[n - 1]) return { cx: path.x[n - 1], cy: path.y[n - 1] };
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
  if (path.seg[lo] !== path.seg[hi]) {
    const k = t < path.cutAt[path.seg[hi]] ? lo : hi;
    return { cx: path.x[k], cy: path.y[k] };
  }
  const f = (t - T[lo]) / (T[hi] - T[lo] || 1);
  return { cx: path.x[lo] + (path.x[hi] - path.x[lo]) * f, cy: path.y[lo] + (path.y[hi] - path.y[lo]) * f };
}

// ───────────────────────────── cache analiz ─────────────────────────────
const cache = new Map(); // key -> Promise<path>
function hashStr(s) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519) ^ (h2 >>> 13); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
export function analysisKey(project, from, to, outW, outH) {
  const base = { ...project, name: '', markers: [] };
  base.tracks = project.tracks.filter(t => t.role !== SUBTITLE_ROLE);
  return [hashStr(JSON.stringify(base)), from.toFixed(3), to.toFixed(3), (outW / outH).toFixed(4)].join('|');
}
export const cachedAnalysis = key => cache.get(key)?.done || null;

/**
 * Analiza auto-reframe (z pamięcią podręczną: ten sam stan projektu + zakres + proporcje = ten sam wynik).
 * @returns {Promise<{times, x, y, seg, cutAt, axis, faces, srcW, srcH, thumbs:[{t, image}]}>}
 */
export function analyzeReframe({ from, to, outW, outH, project = store.project, signal, onProgress, renderFrame, thumbs = 6 }) {
  const key = analysisKey(project, from, to, outW, outH);
  let e = cache.get(key);
  if (e?.done) { onProgress?.(1); return e.promise; }
  if (!e) {
    const ctrl = new AbortController();
    e = { listeners: new Set(), users: 0, ctrl, done: null };
    const ee = e;
    e.promise = runAnalysis({ from, to, outW, outH, project, renderFrame, thumbs, signal: ctrl.signal, onProgress: (p, x) => ee.listeners.forEach(fn => { try { fn(p, x); } catch {} }) })
      .then(r => { ee.done = r; if (cache.size > 12) cache.delete(cache.keys().next().value); return r; })
      .catch(err => { cache.delete(key); throw err; });
    cache.set(key, e);
  }
  if (onProgress) e.listeners.add(onProgress);
  // Przerwanie przez wołającego: analizę zatrzymujemy dopiero, gdy nikt inny już na nią nie czeka.
  e.users++;
  const ent = e;
  signal?.addEventListener('abort', () => { const e = ent; e.users--; if (onProgress) e.listeners.delete(onProgress); if (e.users <= 0 && !e.done) e.ctrl.abort(); }, { once: true });
  return e.promise;
}

const abortErr = () => new DOMException('Analiza przerwana', 'AbortError');

let faceDetector, faceBroken = false;
function getFaceDetector() {
  if (faceBroken || !('FaceDetector' in globalThis)) return null;
  try { faceDetector ||= new globalThis.FaceDetector({ fastMode: true, maxDetectedFaces: 6 }); } catch { faceBroken = true; return null; }
  return faceDetector;
}
export const hasFaceDetector = () => !faceBroken && 'FaceDetector' in globalThis;

/** Granice klipów mediów na ścieżkach wideo – kandydaci na cięcia. */
function timelineCuts(project, from, to) {
  const s = new Set();
  for (const tr of project.tracks) {
    if (tr.kind !== 'video' || tr.hidden || tr.role === SUBTITLE_ROLE) continue;
    for (const c of tr.clips) for (const t of [c.start, clipEnd(c)]) if (t > from && t < to) s.add(+t.toFixed(4));
  }
  return [...s].sort((a, b) => a - b);
}

async function runAnalysis({ from, to, outW, outH, project, renderFrame, thumbs, signal, onProgress }) {
  if (!renderFrame) ({ renderAt: renderFrame } = await import('../engine/render.js'));
  const render = t => renderFrame(t, { exact: true, hideTrackRoles: [SUBTITLE_ROLE], project });
  const srcW = project.width, srcH = project.height;
  const axis = freeAxis(srcW, srcH, outW, outH);
  const len = Math.max(0, to - from);
  const rate = len > 600 ? 2 : len > 180 ? 3 : 4;      // próbki na sekundę
  const N = Math.max(1, Math.min(1800, Math.ceil(len * rate) + 1));
  const dt = N > 1 ? len / (N - 1) : 0;

  // Mała klatka do analizy (dłuższy bok 256 px) i większa dla detektora twarzy.
  const sc = 256 / Math.max(srcW, srcH);
  const AW = Math.max(16, Math.round(srcW * sc)), AH = Math.max(16, Math.round(srcH * sc));
  const small = new OffscreenCanvas(AW, AH), sctx = small.getContext('2d', { willReadFrequently: true });
  const fsc = 640 / Math.max(srcW, srcH);
  const faceCv = new OffscreenCanvas(Math.round(srcW * fsc), Math.round(srcH * fsc)), fctx = faceCv.getContext('2d');
  const thumbIdx = new Set();
  for (let k = 0; k < thumbs; k++) thumbIdx.add(Math.round((N - 1) * (k + 0.5) / thumbs));

  const CELL = 8, GX = Math.floor(AW / CELL), GY = Math.floor(AH / CELL);
  const lum = new Float32Array(AW * AH);
  let prevLum = null, prevHist = null;
  const raw = [];  // {t, x, y, conf, cut, face}
  const thumbsOut = [];
  let faces = false;
  const cutCands = timelineCuts(project, from, to);
  const tStart = performance.now();

  const hist = () => {
    const hgs = new Float32Array(48);
    const d = sctx.getImageData(0, 0, AW, AH).data;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      lum[p] = 0.299 * r + 0.587 * g + 0.114 * b;
      hgs[r >> 4]++; hgs[16 + (g >> 4)]++; hgs[32 + (b >> 4)]++;
    }
    return { hgs, d };
  };
  const histDiff = (a, b) => { let s = 0, tot = 0; for (let i = 0; i < a.length; i++) { s += Math.abs(a[i] - b[i]); tot += a[i] + b[i]; } return s / (tot || 1); };

  for (let i = 0; i < N; i++) {
    if (signal?.aborted) throw abortErr();
    const t = Math.min(to - 1e-4, from + i * dt);
    const frame = await render(t);
    sctx.drawImage(frame, 0, 0, AW, AH);
    const { hgs, d } = hist();
    let cut = false;
    if (prevHist && histDiff(hgs, prevHist) > 0.32) cut = true;
    // cięcie na granicy klipu też jest cięciem, gdy obraz wyraźnie się zmienia
    if (!cut && prevHist && cutCands.some(c => c > t - dt && c <= t) && histDiff(hgs, prevHist) > 0.18) cut = true;

    // ── twarze
    let target = null, conf = 0, face = false;
    const fd = getFaceDetector();
    if (fd) {
      try {
        fctx.drawImage(frame, 0, 0, faceCv.width, faceCv.height);
        const list = await fd.detect(faceCv);
        if (list?.length) {
          let sw = 0, sx = 0, sy = 0;
          const maxA = Math.max(...list.map(f => f.boundingBox.width * f.boundingBox.height));
          for (const f of list) {
            const b = f.boundingBox, a = b.width * b.height;
            if (a < maxA * 0.25) continue; // małe twarze w tle pomijamy
            sw += a; sx += (b.x + b.width / 2) * a; sy += (b.y + b.height * 0.45) * a;
          }
          if (sw > 0) { target = { x: sx / sw / faceCv.width, y: sy / sw / faceCv.height }; conf = 1; face = faces = true; }
        }
      } catch (e) { faceBroken = true; console.warn('[reframe] FaceDetector niedostępny:', e?.message || e); }
    }

    // ── mapa istotności (gdy brak twarzy)
    if (!target) {
      const motion = new Float32Array(GX * GY), edge = new Float32Array(GX * GY), skin = new Float32Array(GX * GY), sat = new Float32Array(GX * GY);
      for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
        let m = 0, e = 0, sk = 0, sa = 0;
        for (let y = gy * CELL; y < gy * CELL + CELL; y++) for (let x = gx * CELL; x < gx * CELL + CELL; x++) {
          const p = y * AW + x, L = lum[p];
          if (prevLum && !cut) m += Math.abs(L - prevLum[p]);
          if (x + 1 < AW) e += Math.abs(L - lum[p + 1]);
          if (y + 1 < AH) e += Math.abs(L - lum[p + AW]);
          const r = d[p * 4], g = d[p * 4 + 1], b = d[p * 4 + 2];
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (cb > 77 && cb < 127 && cr > 137 && cr < 173 && L > 40) sk++;
          sa += (Math.max(r, g, b) - Math.min(r, g, b));
        }
        const k = gy * GX + gx, A = CELL * CELL;
        motion[k] = m / A; edge[k] = e / A; skin[k] = sk / A; sat[k] = sa / A / 255;
      }
      // ruch kamery: odejmij medianę (cały kadr się przesuwa → nie ma wyróżnionego obiektu)
      const med = [...motion].sort((a, b) => a - b)[motion.length >> 1];
      let mMax = 0, eMax = 0, satMean = 0;
      for (let k = 0; k < motion.length; k++) { motion[k] = Math.max(0, motion[k] - med * 1.2); mMax = Math.max(mMax, motion[k]); eMax = Math.max(eMax, edge[k]); satMean += sat[k]; }
      satMean /= sat.length;
      const mW = mMax > 2.5 ? 1 / mMax : 0;
      let best = 0, sw = 0, sx = 0, sy = 0;
      const score = new Float32Array(GX * GY);
      for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
        const k = gy * GX + gx;
        const nx = (gx + 0.5) / GX - 0.5, ny = (gy + 0.5) / GY - 0.5;
        const centre = 1 - 0.55 * (nx * nx + ny * ny) * 2;
        const s = (1.3 * motion[k] * mW + 0.3 * (eMax ? edge[k] / eMax : 0) + 0.8 * skin[k] + 0.5 * Math.max(0, sat[k] - satMean)) * centre;
        score[k] = s; if (s > best) best = s;
      }
      for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
        const k = gy * GX + gx, s = score[k] / (best || 1);
        if (s < 0.45) continue;
        const w = s * s * s;
        sw += w; sx += w * (gx + 0.5) / GX; sy += w * (gy + 0.5) / GY;
      }
      if (sw > 0) { target = { x: sx / sw, y: sy / sw }; conf = clamp(best * 1.6, 0, 0.9); }
    }
    raw.push({ t, x: target?.x ?? NaN, y: target?.y ?? NaN, conf, cut, face });
    if (thumbIdx.has(i)) {
      const tw = Math.round(srcW * 480 / Math.max(srcW, srcH)), th = Math.round(srcH * 480 / Math.max(srcW, srcH));
      const tc = new OffscreenCanvas(tw, th); tc.getContext('2d').drawImage(frame, 0, 0, tw, th);
      thumbsOut.push({ t, image: tc });
    }
    prevLum = Float32Array.from(lum); prevHist = hgs;
    const el = (performance.now() - tStart) / 1000;
    onProgress?.((i + 1) / N, { eta: (N - i - 1) * el / (i + 1) });
  }

  // ── segmenty (ujęcia) i dokładne czasy cięć
  const seg = new Int32Array(N), cutAt = [from];
  for (let i = 0, s = 0; i < N; i++) {
    if (i && raw[i].cut) {
      s++;
      const a = raw[i - 1].t, b = raw[i].t;
      const c = cutCands.find(x => x > a && x <= b);
      cutAt.push(c ?? (a + b) / 2);
    }
    seg[i] = s;
  }

  const crop = cropRect(srcW, srcH, outW, outH);
  const cw = axis === 'x' ? crop.w / srcW : crop.h / srcH;
  const X = new Float32Array(N), Y = new Float32Array(N);
  for (let s = 0; s <= seg[N - 1]; s++) {
    const idx = []; for (let i = 0; i < N; i++) if (seg[i] === s) idx.push(i);
    const free = idx.map(i => axis === 'x' ? raw[i].x : raw[i].y);
    const conf = idx.map(i => raw[i].conf);
    const sm = smoothCamera(free, conf, rate, cw);
    for (let k = 0; k < idx.length; k++) {
      if (axis === 'x') { X[idx[k]] = sm[k]; Y[idx[k]] = 0.5; } else { X[idx[k]] = 0.5; Y[idx[k]] = sm[k]; }
    }
  }
  return { times: Float64Array.from(raw.map(r => r.t)), x: X, y: Y, seg, cutAt, axis, faces, srcW, srcH, outW, outH, thumbs: thumbsOut, samples: N };
}

/** Wygładzenie celu w jednym ujęciu: wypełnienie braków → mediana → Gauss → „operator” (strefa martwa, limit prędkości) → Gauss. */
export function smoothCamera(vals, conf, rate, cw) {
  const n = vals.length;
  if (!n) return [];
  const half = cw / 2, lo = half, hi = 1 - half;
  // braki i niska pewność → przytrzymaj ostatnią dobrą wartość (na początku: pierwsza dobra albo środek)
  let firstGood = vals.findIndex((v, i) => isFinite(v) && conf[i] >= 0.15);
  const a = new Float32Array(n);
  let last = firstGood >= 0 ? vals[firstGood] : 0.5;
  for (let i = 0; i < n; i++) { if (isFinite(vals[i]) && conf[i] >= 0.15) last = vals[i]; a[i] = last; }
  const med = median(a, 2);
  const g = gauss(med, rate * 0.45);
  // „Operator”: trzyma kadr w strefie martwej, rusza płynnie z ograniczoną prędkością.
  // Przebieg w przód i wstecz uśredniony – opóźnienie jednego kierunku znosi się z wyprzedzeniem drugiego.
  const dt = 1 / rate, dead = cw * 0.1, vmax = cw * 1.1;
  const m = Math.min(n, Math.max(1, Math.round(rate)));
  const operator = src => {
    let start = 0; for (let i = 0; i < m; i++) start += src[i]; start /= m;
    const o = new Float32Array(n);
    let pos = clamp(start, lo, hi), vel = 0;
    for (let i = 0; i < n; i++) {
      const err = clamp(src[i], lo, hi) - pos;
      const want = Math.abs(err) > dead ? Math.sign(err) * Math.min(vmax, (Math.abs(err) - dead * 0.5) * 3) : 0;
      vel += (want - vel) * Math.min(1, dt * 6);
      pos = clamp(pos + vel * dt, lo, hi);
      o[i] = pos;
    }
    return o;
  };
  const fwd = operator(g), bwd = operator(g.slice().reverse()).reverse();
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (fwd[i] + bwd[i]) / 2;
  const fin = gauss(out, rate * 0.12);
  for (let i = 0; i < n; i++) fin[i] = clamp(fin[i], lo, hi);
  return fin;
}
function median(a, r) {
  const n = a.length, o = new Float32Array(n), w = [];
  for (let i = 0; i < n; i++) {
    w.length = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) w.push(a[k]);
    w.sort((x, y) => x - y); o[i] = w[w.length >> 1];
  }
  return o;
}
function gauss(a, sigma) {
  const n = a.length; if (sigma < 0.3 || n < 3) return Float32Array.from(a);
  const r = Math.ceil(sigma * 2.5), k = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, w = 0;
    for (let j = -r; j <= r; j++) { const p = i + j; if (p < 0 || p >= n) continue; s += a[p] * k[j + r]; w += k[j + r]; }
    o[i] = s / w;
  }
  return o;
}

// ───────────────────────────── napisy w rozdzielczości wyjścia ─────────────────────────────
/** Ścieżki napisów projektu (role 'subtitles'), od dolnej do górnej. */
export function subtitleTracks(project = store.project) {
  return project.tracks.filter(tr => tr.kind === 'video' && tr.role === SUBTITLE_ROLE && !tr.hidden).reverse();
}
/**
 * Funkcja rysująca aktywne klipy ścieżek napisów na kontekście 2D (rozmiar w×h) albo null, gdy brak takich ścieżek.
 * @returns {Promise<((ctx, t, w, h) => void)|null>}
 */
export async function subtitleOverlay(project = store.project) {
  const tracks = subtitleTracks(project);
  if (!tracks.length) return null;
  const [reg, fs] = await Promise.all([import('../templates/registry.js'), import('../engine/frameSource.js').catch(() => ({}))]);
  const getImage = fs.getImageSync || (() => null);
  return (ctx, t, w, h) => {
    for (const tr of tracks) for (const c of tr.clips) {
      if (c.type !== 'template' || !(t >= c.start && t < clipEnd(c))) continue;
      const def = reg.TEMPLATES[c.templateId];
      if (!def?.draw) continue;
      const lt = t - c.start;
      const op = clamp(Number(valueAt(c, 'transform.opacity', lt) ?? 1), 0, 1);
      if (op <= 0) continue;
      ctx.save();
      ctx.globalAlpha = op;
      try { def.draw(ctx, { t: lt, duration: c.duration, w, h, params: { ...(reg.templateDefaults?.(c.templateId) || {}), ...(c.params || {}) }, getImage }); }
      catch (e) { console.warn('[reframe] napis', e); }
      ctx.restore();
    }
  };
}

// ───────────────────────────── dopasowanie klatki ─────────────────────────────
/**
 * Tworzy funkcję dopasowującą klatkę projektu do rozmiaru wyjścia.
 * @param {{mode:'auto'|'center'|'contain'|'blur', outW, outH, srcW?, srcH?, offset?, path?, overlay?}} o
 * @returns {(src: CanvasImageSource, t: number) => OffscreenCanvas|CanvasImageSource}
 */
export function createFitter({ mode = 'contain', outW, outH, offset = 0, path = null, overlay = null, canvas = null }) {
  const out = canvas || new OffscreenCanvas(outW, outH);
  const ctx = out.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  let bg = null, bgCtx = null;
  return (src, t) => {
    const sw = src.width ?? src.videoWidth, sh = src.height ?? src.videoHeight;
    const same = sw === outW && sh === outH;
    if (same && !overlay) return src;
    ctx.globalAlpha = 1; ctx.filter = 'none';
    if (same) ctx.drawImage(src, 0, 0);
    else if ((mode === 'auto' || mode === 'center') && aspectDiffers(sw, sh, outW, outH)) {
      let c = offsetCenter(sw, sh, outW, outH, offset);
      if (mode === 'auto' && path) {
        const p = pathAt(path, t);
        const ax = freeAxis(sw, sh, outW, outH);
        const r = cropRect(sw, sh, outW, outH);
        const bias = offset * (ax === 'x' ? 1 - r.w / sw : 1 - r.h / sh) / 4; // ręczna poprawka do auto
        c = ax === 'x' ? { cx: p.cx + bias, cy: 0.5 } : { cx: 0.5, cy: p.cy + bias };
      }
      const r = cropRect(sw, sh, outW, outH, c.cx, c.cy);
      ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
    } else {
      const s = Math.min(outW / sw, outH / sh), dw = sw * s, dh = sh * s;
      if (mode === 'blur' && aspectDiffers(sw, sh, outW, outH)) {
        // tło: mocno pomniejszona, rozmyta kopia w trybie „cover” (tanio: rozmycie na małym płótnie)
        const bw = Math.max(8, Math.round(outW / 14)), bh = Math.max(8, Math.round(outH / 14));
        if (!bg || bg.width !== bw || bg.height !== bh) { bg = new OffscreenCanvas(bw, bh); bgCtx = bg.getContext('2d'); }
        const cs = Math.max(bw / sw, bh / sh);
        bgCtx.filter = 'blur(2px) saturate(1.15)';
        bgCtx.drawImage(src, (bw - sw * cs) / 2, (bh - sh * cs) / 2, sw * cs, sh * cs);
        bgCtx.filter = 'none';
        ctx.drawImage(bg, 0, 0, outW, outH);
        ctx.fillStyle = 'rgba(0,0,0,.32)'; ctx.fillRect(0, 0, outW, outH);
      } else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, outW, outH); }
      ctx.drawImage(src, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
    }
    if (overlay) overlay(ctx, t, outW, outH);
    return out;
  };
}

// ───────────────────────────── miniatury (podgląd w oknie eksportu) ─────────────────────────────
const thumbCache = new Map();
/** Kilka surowych klatek z zakresu (bez napisów) – do podglądu trybów innych niż auto. */
export function sampleThumbs({ from, to, n = 6, project = store.project, renderFrame, signal }) {
  const k0 = analysisKey(project, from, to, 1, 1), prefix = k0.slice(0, k0.lastIndexOf('|') + 1), key = k0 + '|' + n;
  for (const [k, e] of cache) if (k.startsWith(prefix) && e.done?.thumbs.length === n) return Promise.resolve(e.done.thumbs);
  if (thumbCache.has(key)) return thumbCache.get(key);
  const p = (async () => {
    if (!renderFrame) ({ renderAt: renderFrame } = await import('../engine/render.js'));
    const out = [];
    for (let k = 0; k < n; k++) {
      if (signal?.aborted) throw abortErr();
      const t = from + (to - from) * (k + 0.5) / n;
      const f = await renderFrame(t, { exact: true, hideTrackRoles: [SUBTITLE_ROLE], project });
      const sw = f.width, sh = f.height, s = 480 / Math.max(sw, sh);
      const c = new OffscreenCanvas(Math.round(sw * s), Math.round(sh * s)); c.getContext('2d').drawImage(f, 0, 0, c.width, c.height);
      out.push({ t, image: c });
    }
    return out;
  })();
  thumbCache.set(key, p);
  p.catch(() => thumbCache.delete(key));
  if (thumbCache.size > 8) thumbCache.delete(thumbCache.keys().next().value);
  return p;
}

/** Strefy interfejsu platformy (ułamki kadru) – rysowane na miniaturze. */
export function drawSafeZones(ctx, w, h, safe) {
  if (!safe) return;
  ctx.save();
  const zones = [
    [0, 0, w, h * safe.top], [0, h * (1 - safe.bottom), w, h * safe.bottom],
    [w * (1 - safe.right), h * safe.top, w * safe.right, h * (1 - safe.top - safe.bottom)],
    [0, h * safe.top, w * safe.left, h * (1 - safe.top - safe.bottom)],
  ];
  ctx.fillStyle = 'rgba(255,122,69,.22)';
  for (const z of zones) ctx.fillRect(...z);
  // ukośne kreskowanie
  ctx.beginPath();
  for (const [x, y, zw, zh] of zones) {
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, zw, zh); ctx.clip();
    ctx.strokeStyle = 'rgba(255,122,69,.55)'; ctx.lineWidth = 1;
    for (let d = -h; d < w + h; d += 7) { ctx.moveTo(x + d, y); ctx.lineTo(x + d - zh, y + zh); }
    ctx.stroke(); ctx.restore();
  }
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
  ctx.strokeRect(w * safe.left + .5, h * safe.top + .5, w * (1 - safe.left - safe.right) - 1, h * (1 - safe.top - safe.bottom) - 1);
  ctx.restore();
}
