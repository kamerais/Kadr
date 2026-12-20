// Stabilizacja obrazu – część silnika: korekta (przesunięcie + obrót + przybliżenie) w danej klatce klipu.
// Analiza (js/ui/speed.js) zapisuje w klipie surową trajektorię ruchu kamery:
//   clip.stabilize = {enabled, strength 0..1, zoom:'auto'|number, data:{mediaId, t0, fps, n, tx[], ty[], ta[]}}
//   tx/ty – skumulowane przesunięcie treści w ułamkach szer./wys. źródła (y w dół), ta – obrót w radianach.
// Wygładzanie liczymy tutaj (siła działa na żywo, bez ponownej analizy).
import { sourceTimeAt } from '../core/model.js';

const MAX_SHIFT = 0.15, MAX_ROT = 0.06; // ułamek kadru, radiany
const clamp = (v, m) => Math.max(-m, Math.min(m, v));
const cache = new Map(); // klucz → {cx, cy, ca, zoom}

/** Sigma wygładzania (w klatkach) dla siły 0..1. */
export const sigmaFor = (strength, fps) => Math.max(1, fps * (0.12 + Math.pow(Math.max(0, Math.min(1, strength)), 1.5) * 2.4));

function gaussSmooth(arr, sigma) {
  const n = arr.length, r = Math.ceil(sigma * 3), w = new Float64Array(2 * r + 1);
  for (let k = -r; k <= r; k++) w[k + r] = Math.exp(-(k * k) / (2 * sigma * sigma));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, ws = 0;
    for (let k = -r; k <= r; k++) {
      // odbicie punktowe na krawędziach (2·a[0] − a[−j]) – zachowuje trend, więc ruch kamery (panorama)
      // nie daje fałszywej korekty na początku/końcu klipu
      let j = i + k, v;
      if (j < 0) v = 2 * arr[0] - arr[Math.min(n - 1, -j)];
      else if (j >= n) v = 2 * arr[n - 1] - arr[Math.max(0, 2 * (n - 1) - j)];
      else v = arr[j];
      s += v * w[k + r]; ws += w[k + r];
    }
    out[i] = s / ws;
  }
  return out;
}

/** Korekty dla wszystkich klatek analizy przy danej sile (z cache). */
export function corrections(st) {
  const d = st?.data;
  if (!d?.n) return null;
  const strength = st.strength ?? 0.6;
  const key = `${d.mediaId}|${d.t0}|${d.n}|${d.fps}|${strength}|${d.tx[d.n >> 1]}|${d.ty[d.n - 1]}|${d.ta?.[d.n >> 1] ?? 0}|${d.ta?.[d.n - 1] ?? 0}`;
  let c = cache.get(key);
  if (c) return c;
  const sig = sigmaFor(strength, d.fps);
  const sx = gaussSmooth(d.tx, sig), sy = gaussSmooth(d.ty, sig), sa = gaussSmooth(d.ta || new Array(d.n).fill(0), sig);
  const cx = new Float32Array(d.n), cy = new Float32Array(d.n), ca = new Float32Array(d.n);
  let need = 0;
  for (let i = 0; i < d.n; i++) {
    // ograniczenie korekty (błędy analizy nie mogą „wyrzucić” obrazu z kadru)
    cx[i] = clamp(sx[i] - d.tx[i], MAX_SHIFT); cy[i] = clamp(sy[i] - d.ty[i], MAX_SHIFT); ca[i] = clamp(sa[i] - (d.ta?.[i] || 0), MAX_ROT);
    // przybliżenie potrzebne, by nie było widać krawędzi: 2·przesunięcie + obrót narożnika
    need = Math.max(need, 2 * Math.abs(cx[i]) + Math.abs(ca[i]) * 2, 2 * Math.abs(cy[i]) + Math.abs(ca[i]) * 2);
  }
  c = { cx, cy, ca, autoZoom: Math.min(1.6, 1 + need * 1.04) };
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  cache.set(key, c);
  return c;
}

/** Korekta w czasie lokalnym klipu albo null. {dx, dy (ułamki źródła), da (rad), zoom}. */
export function stabilizationAt(clip, localT) {
  const st = clip?.stabilize;
  if (!st?.enabled || !st.data?.n || st.data.mediaId !== clip.mediaId) return null;
  const c = corrections(st);
  if (!c) return null;
  const d = st.data, x = (sourceTimeAt(clip, Math.max(0, localT)) - d.t0) * d.fps;
  const i = Math.max(0, Math.min(d.n - 1, Math.floor(x))), j = Math.min(d.n - 1, i + 1), f = Math.max(0, Math.min(1, x - i));
  const lerp = a => a[i] + (a[j] - a[i]) * f;
  const zoom = st.zoom === 'auto' || st.zoom == null ? c.autoZoom : Math.max(1, +st.zoom || 1);
  return { dx: lerp(c.cx), dy: lerp(c.cy), da: lerp(c.ca), zoom };
}
