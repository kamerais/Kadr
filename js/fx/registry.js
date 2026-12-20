// Kadr – moduł C: rejestr shaderów koloru, efektów, przejść i looków.
// Konwencja (docs/KONTRAKTY.md): GLSL ES 3.00, `in vec2 v_uv; out vec4 outColor;`, tekstury w premultiplied alpha,
// v_uv (0,0) = lewy dolny róg, tekstura wgrana "prosto" (v_uv.y = 1 to góra kadru).
// Efekty: `uniform sampler2D u_src; uniform vec2 u_res; uniform float u_time;` + `uniform float u_<key>` na każdy parametr.
// Przejścia: `uniform sampler2D u_from, u_to; uniform float u_progress; uniform vec2 u_res; uniform float u_time;`.
// Parametry w pikselach są podane dla kadru 1080p i skalowane przez u_res.y/1080 (wygląd niezależny od rozdzielczości).
// Współrzędne obszarów (x, y, w, h) w parametrach: ułamek kadru, y liczone OD GÓRY (jak na ekranie).

import { DEFAULT_COLOR } from '../core/model.js';

// Wierzchołki pełnoekranowego trójkąta/kwadratu: a_pos w -1..1 → v_uv 0..1 (pomocniczo dla silnika i podglądów).
export const FX_VERTEX = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;

// ---------------------------------------------------------------- wspólne GLSL
const LIB = `
const float PI = 3.14159265359;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float pxs() { return u_res.y / 1080.0; }
float aspect() { return u_res.x / max(u_res.y, 1.0); }
vec4 unpremul(vec4 c) { return c.a > 1e-5 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 premul(vec4 c) { return vec4(c.rgb * c.a, c.a); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec3 toLinear(vec3 c) { c = max(c, 0.0); return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 hsv2rgb(vec3 c) { vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
`;
// Funkcje próbkujące u_src (efekty).
const SRC_LIB = `
// Rozmycie dyskiem Vogela (spirala złotego kąta), wagi gaussowskie, losowy obrót na piksel (bez pasów).
vec4 blurDisk(vec2 uv, float rPx) {
  if (rPx < 0.5) return texture(u_src, uv);
  vec2 r = vec2(rPx) / u_res;
  float rot = hash12(gl_FragCoord.xy) * 6.2831853;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = 0; i < 72; i++) {
    float fi = float(i) + 0.5;
    float rr = sqrt(fi / 72.0);
    float th = fi * 2.39996323 + rot;
    float w = exp(-2.2 * rr * rr);
    acc += texture(u_src, uv + vec2(cos(th), sin(th)) * rr * r) * w; ws += w;
  }
  return acc / ws;
}
vec4 texOrClear(vec2 uv) {
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return texture(u_src, uv);
}
`;
// Maska obszaru (prostokąt / elipsa) – wymaga parametrów shape, x, y, w, h, angle, feather, invert.
const REGION_LIB = `
float regionMask(vec2 uv) {
  float asp = aspect();
  vec2 p = vec2(uv.x, 1.0 - uv.y) - vec2(u_x, u_y);
  p.x *= asp;
  float a = radians(u_angle);
  p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p; // obrót zgodnie z ruchem wskazówek zegara (jak CSS i transform.rotation)
  vec2 hs = max(vec2(u_w * asp, u_h) * 0.5, vec2(1e-4));
  float d;
  if (u_shape > 0.5) { d = (length(p / hs) - 1.0) * min(hs.x, hs.y); }
  else { vec2 q = abs(p) - hs; d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
  float f = max(u_feather, 0.0005);
  float m = 1.0 - smoothstep(-f, f, d);
  return u_invert > 0.5 ? 1.0 - m : m;
}
`;

const HEAD = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform vec2 u_res;
uniform float u_time;
`;
const THEAD = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_from;
uniform sampler2D u_to;
uniform float u_progress;
uniform vec2 u_res;
uniform float u_time;
`;

// ---------------------------------------------------------------- korekcja kolorów
// Zakresy pól clip.color (UI i AI powinny ich trzymać):
export const COLOR_PARAMS = [
  { key: 'exposure', label: 'Ekspozycja', min: -3, max: 3, step: 0.01, default: 0, unit: 'EV' },
  { key: 'contrast', label: 'Kontrast', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'highlights', label: 'Światła', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'shadows', label: 'Cienie', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'temperature', label: 'Temperatura', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'tint', label: 'Odcień', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'saturation', label: 'Nasycenie', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'vibrance', label: 'Jaskrawość', min: -1, max: 1, step: 0.01, default: 0 },
  { key: 'vignette', label: 'Winieta', min: -1, max: 1, step: 0.01, default: 0 },
];
// lift/gamma/gain: [r,g,b], każdy -1..1 (średnia = "master", odchyłka = kolor koła).

export const COLOR_SHADER = HEAD + `
uniform float u_exposure;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_vibrance;
uniform float u_temperature;
uniform float u_tint;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_vignette;
uniform vec3 u_lift;
uniform vec3 u_gamma;
uniform vec3 u_gain;
uniform float u_lutEnabled;   // 0 = wył., 0..1 = siła LUT (ustawia kompozytor, gdy tekstura LUT jest gotowa)
uniform float u_lutSize;      // N (np. 33); LUT jako pasek 2D: szer. N*N, wys. N, plaster = niebieski
uniform sampler2D u_lut;
` + LIB + `
vec3 applyLut(vec3 c) {
  float n = max(u_lutSize, 2.0);
  float b = c.b * (n - 1.0); float b0 = floor(b); float b1 = min(b0 + 1.0, n - 1.0);
  float y = (c.g * (n - 1.0) + 0.5) / n;
  vec2 uv0 = vec2((b0 * n + c.r * (n - 1.0) + 0.5) / (n * n), y);
  vec2 uv1 = vec2((b1 * n + c.r * (n - 1.0) + 0.5) / (n * n), y);
  return mix(texture(u_lut, uv0).rgb, texture(u_lut, uv1).rgb, b - b0);
}
void main() {
  vec4 src = texture(u_src, v_uv);
  if (src.a <= 1e-5) { outColor = vec4(0.0); return; }
  vec3 c = toLinear(src.rgb / src.a);

  // 1) ekspozycja (przysłony) i balans bieli – w świetle liniowym
  c *= exp2(u_exposure);
  vec3 wb = u_temperature > 0.0 ? vec3(1.0 + 0.45 * u_temperature, 1.0 + 0.06 * u_temperature, 1.0 - 0.45 * u_temperature)
                                 : vec3(1.0 + 0.40 * u_temperature, 1.0 + 0.02 * u_temperature, 1.0 - 0.60 * u_temperature);
  wb *= vec3(1.0 + 0.16 * u_tint, 1.0 - 0.26 * u_tint, 1.0 + 0.16 * u_tint);
  c *= wb / dot(wb, LUMA);

  // 2) przestrzeń percepcyjna (gamma 2.2) – kontrast, światła/cienie, koła kolorów
  vec3 p = pow(max(c, 0.0), vec3(1.0 / 2.2));
  const float pivot = 0.46; // ~ szarość 18%
  float k = 1.0 + u_contrast * (u_contrast > 0.0 ? 0.9 : 0.7);
  p = (p - pivot) * k + pivot;

  float y = dot(max(p, 0.0), LUMA);
  float ws = 1.0 - smoothstep(0.0, 0.6, y); ws *= ws;
  float wh = smoothstep(0.35, 1.0, y); wh *= wh;
  vec3 keepHue = mix(vec3(1.0), clamp(max(p, 0.0) / max(y, 0.02), 0.0, 3.0), 0.6);
  p += keepHue * (u_shadows * 0.28 * ws + u_highlights * 0.30 * wh);

  vec3 lift = u_lift * 0.32;
  vec3 gain = 1.0 + u_gain * 0.6;
  vec3 gam = exp2(-u_gamma * 0.9);
  p = p * gain + lift * (1.0 - clamp(p, 0.0, 1.0));
  p = pow(max(p, 0.0), gam);

  c = pow(max(p, 0.0), vec3(2.2));

  // 3) nasycenie i jaskrawość (chroni już nasycone kolory)
  float Y = dot(c, LUMA);
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float sat = (mx - mn) / max(mx, 1e-4);
  float vib = u_vibrance * (u_vibrance > 0.0 ? (1.0 - sat) : 1.0);
  c = max(mix(vec3(Y), c, max(0.0, 1.0 + u_saturation + vib)), 0.0);

  // 4) winieta (dodatnia przyciemnia, ujemna rozjaśnia brzegi)
  vec2 q = v_uv - 0.5; q.x *= aspect();
  float d = length(q) / length(vec2(0.5 * aspect(), 0.5));
  float v = smoothstep(0.38, 1.05, d);
  c *= max(0.0, 1.0 - u_vignette * v * 0.85);

  vec3 o = toSrgb(c);
  if (u_lutEnabled > 0.0) o = mix(o, applyLut(clamp(o, 0.0, 1.0)), clamp(u_lutEnabled, 0.0, 1.0));
  o = clamp(o, 0.0, 1.0);
  outColor = vec4(o * src.a, src.a);
}`;

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const vec3 = (v) => (Array.isArray(v) && v.length >= 3 ? [num(v[0], 0), num(v[1], 0), num(v[2], 0)] : [0, 0, 0]);

/** clip.color → {u_name: number | number[3]}. Pola brakujące = wartości domyślne. */
export function colorUniforms(color = {}) {
  const d = DEFAULT_COLOR();
  const c = { ...d, ...(color || {}) };
  const u = {};
  for (const p of COLOR_PARAMS) u['u_' + p.key] = num(c[p.key], p.default);
  u.u_lift = vec3(c.lift); u.u_gamma = vec3(c.gamma); u.u_gain = vec3(c.gain);
  // LUT: siła z c.lut; kompozytor zeruje ją, gdy danych LUT-a (jeszcze) nie ma i podaje u_lutSize + teksturę u_lut.
  u.u_lutEnabled = c.lut && c.lut.id && c.lut.enabled !== false ? Math.min(1, Math.max(0, num(c.lut.strength, 1))) : 0;
  u.u_lutSize = 33;
  return u;
}
/** true, gdy korekcja nic nie zmienia (silnik może pominąć przebieg). */
export function isColorDefault(color) {
  if (!color) return true;
  for (const p of COLOR_PARAMS) if (Math.abs(num(color[p.key], 0)) > 1e-4) return false;
  for (const k of ['lift', 'gamma', 'gain']) if (vec3(color[k]).some(x => Math.abs(x) > 1e-4)) return false;
  return !(color.lut && color.lut.id && color.lut.enabled !== false && num(color.lut.strength, 1) > 1e-4);
}

// ---------------------------------------------------------------- efekty
const P = (key, label, min, max, step, def, extra) => ({ key, label, min, max, step, default: def, ...extra });
const colorP = (prefix, label, rgb) => [
  P(prefix + 'R', label + ' – R', 0, 1, 0.01, rgb[0], { ui: 'color', group: prefix, groupLabel: label }),
  P(prefix + 'G', label + ' – G', 0, 1, 0.01, rgb[1], { ui: 'color', group: prefix, groupLabel: label }),
  P(prefix + 'B', label + ' – B', 0, 1, 0.01, rgb[2], { ui: 'color', group: prefix, groupLabel: label }),
];
const REGION_PARAMS = (d) => [
  P('shape', 'Kształt', 0, 1, 1, d.shape ?? 1, { options: ['Prostokąt', 'Elipsa'] }),
  P('x', 'Środek X', 0, 1, 0.001, d.x ?? 0.5),
  P('y', 'Środek Y', 0, 1, 0.001, d.y ?? 0.5),
  P('w', 'Szerokość', 0.01, 1.5, 0.001, d.w ?? 0.3),
  P('h', 'Wysokość', 0.01, 1.5, 0.001, d.h ?? 0.5),
  P('angle', 'Obrót', -180, 180, 1, 0, { unit: '°' }),
  P('feather', 'Wtapianie', 0, 0.3, 0.001, d.feather ?? 0.04),
  P('invert', 'Odwróć', 0, 1, 1, 0, { options: ['Nie', 'Tak'] }),
];

function fx(type, label, category, params, body, extra = {}) {
  const uniforms = params.map(p => `uniform float u_${p.key};`).join('\n');
  const frag = HEAD + uniforms + '\n' + LIB + SRC_LIB + (extra.region ? REGION_LIB : '') + body;
  return { type, label, category, params, frag, ...(extra.ui ? { ui: extra.ui } : {}), ...(extra.animated ? { animated: true } : {}), ...(extra.region ? { region: true } : {}), ...(extra.desc ? { desc: extra.desc } : {}) };
}

const EFFECT_LIST = [
  fx('rozmycie', 'Rozmycie', 'filtr', [P('radius', 'Promień', 0, 80, 0.5, 12, { unit: 'px' })], `
void main() { outColor = blurDisk(v_uv, u_radius * pxs()); }`, { desc: 'Miękkie rozmycie gaussowskie całego obrazu.' }),

  fx('wyostrzenie', 'Wyostrzenie', 'filtr', [
    P('amount', 'Siła', 0, 3, 0.01, 0.8), P('radius', 'Promień', 0.5, 4, 0.1, 1.2, { unit: 'px' }),
  ], `
void main() {
  vec2 t = vec2(u_radius * pxs()) / u_res;
  vec4 c = texture(u_src, v_uv);
  vec4 b = (texture(u_src, v_uv + vec2(t.x, 0.0)) + texture(u_src, v_uv - vec2(t.x, 0.0)) +
            texture(u_src, v_uv + vec2(0.0, t.y)) + texture(u_src, v_uv - vec2(0.0, t.y))) * 0.15 +
           (texture(u_src, v_uv + t) + texture(u_src, v_uv - t) +
            texture(u_src, v_uv + vec2(t.x, -t.y)) + texture(u_src, v_uv + vec2(-t.x, t.y))) * 0.1;
  vec3 s = c.rgb + (c.rgb - b.rgb) * u_amount;
  outColor = vec4(clamp(s, 0.0, c.a), c.a);
}`, { desc: 'Maska wyostrzająca – podbija drobne detale.' }),

  fx('ziarno', 'Ziarno filmowe', 'retro', [
    P('amount', 'Siła', 0, 1, 0.01, 0.35), P('size', 'Wielkość', 0.5, 4, 0.05, 1.4, { unit: 'px' }), P('chroma', 'Kolor ziarna', 0, 1, 0.01, 0.15),
  ], `
void main() {
  vec4 s = unpremul(texture(u_src, v_uv));
  float fr = floor(u_time * 24.0);
  vec2 seed = vec2(fract(fr * 0.6180339), fract(fr * 0.7548776)) * 517.0;
  vec2 p = gl_FragCoord.xy / max(u_size * pxs(), 0.35) + seed;
  float n = (vnoise(p) + vnoise(p * 1.93 + 11.7)) - 1.0;
  vec3 nc = vec3(vnoise(p + 37.1), vnoise(p + 71.3), vnoise(p + 13.9)) * 2.0 - 1.0;
  vec3 g = mix(vec3(n), nc, u_chroma);
  float y = dot(s.rgb, LUMA);
  float w = 0.35 + 2.6 * y * (1.0 - y);
  s.rgb = clamp(s.rgb + g * u_amount * 0.32 * w, 0.0, 1.0);
  outColor = premul(s);
}`, { animated: true, desc: 'Analogowe, żywe ziarno – najmocniejsze w półtonach.' }),

  fx('winieta', 'Winieta artystyczna', 'efekt', [
    P('amount', 'Siła', 0, 1, 0.01, 0.6), P('radius', 'Zasięg', 0.2, 2, 0.01, 0.85),
    P('softness', 'Miękkość', 0.05, 1.5, 0.01, 0.75), P('roundness', 'Okrągłość', 0, 1, 0.01, 0.5),
  ], `
void main() {
  vec4 s = texture(u_src, v_uv);
  vec2 q = (v_uv - 0.5) * 2.0;
  q.x *= mix(1.0, aspect(), u_roundness);
  float d = length(q);
  float v = smoothstep(u_radius, u_radius + u_softness, d);
  outColor = vec4(s.rgb * (1.0 - u_amount * v), s.a);
}`, { desc: 'Przyciemnienie brzegów kadru o regulowanym kształcie.' }),

  fx('aberracja', 'Aberracja chromatyczna', 'retro', [P('amount', 'Przesunięcie', 0, 30, 0.1, 6, { unit: 'px' })], `
void main() {
  vec2 d = (v_uv - 0.5) * vec2(aspect(), 1.0);
  vec2 o = d * 2.0 * u_amount * pxs() / u_res;
  vec3 acc = vec3(0.0); vec3 wsum = vec3(0.0); float a = 0.0;
  for (int i = 0; i < 9; i++) {
    float t = float(i) / 8.0;
    vec4 s = texture(u_src, v_uv + mix(o, -o, t));
    vec3 w = vec3(max(0.0, 1.0 - 2.0 * t), 1.0 - abs(2.0 * t - 1.0), max(0.0, 2.0 * t - 1.0));
    acc += s.rgb * w; wsum += w; a = max(a, s.a);
  }
  outColor = vec4(min(acc / wsum, vec3(a)), a);
}`, { desc: 'Rozszczepienie kanałów RGB ku brzegom kadru, jak w tanim obiektywie.' }),

  fx('poswiata', 'Poświata', 'efekt', [
    P('threshold', 'Próg', 0, 1, 0.01, 0.6), P('intensity', 'Siła', 0, 3, 0.01, 1),
    P('radius', 'Promień', 4, 80, 0.5, 26, { unit: 'px' }), P('warmth', 'Ciepło', -1, 1, 0.01, 0.2),
  ], `
void main() {
  vec4 base = texture(u_src, v_uv);
  vec2 r = vec2(u_radius * pxs()) / u_res;
  float rot = hash12(gl_FragCoord.xy) * 6.2831853;
  vec3 acc = vec3(0.0); float ws = 0.0;
  for (int i = 0; i < 64; i++) {
    float fi = float(i) + 0.5;
    float rr = sqrt(fi / 64.0);
    float th = fi * 2.39996323 + rot;
    vec3 c = texture(u_src, v_uv + vec2(cos(th), sin(th)) * rr * r).rgb;
    float b = smoothstep(u_threshold, min(u_threshold + 0.3, 1.001), dot(c, LUMA));
    float w = exp(-3.0 * rr * rr) + 0.15;
    acc += c * b * w; ws += w;
  }
  vec3 g = acc / ws * u_intensity * 1.8;
  g *= vec3(1.0 + 0.3 * u_warmth, 1.0 + 0.05 * u_warmth, 1.0 - 0.3 * u_warmth);
  g = max(g, 0.0);
  float ga = clamp(max(g.r, max(g.g, g.b)), 0.0, 1.0);
  float a = base.a + ga * (1.0 - base.a);
  vec3 rgb = base.rgb + g - base.rgb * clamp(g, 0.0, 1.0);
  outColor = vec4(min(rgb, vec3(a)), a);
}`, { desc: 'Miękkie światło rozlewające się wokół jasnych miejsc (bloom).' }),

  fx('pikselizacja', 'Pikselizacja', 'stylizacja', [P('size', 'Wielkość piksela', 2, 120, 1, 16, { unit: 'px' })], `
void main() {
  vec2 cell = vec2(max(u_size * pxs(), 1.0)) / u_res;
  vec2 c = (floor(v_uv / cell) + 0.5) * cell;
  vec2 q = cell * 0.25;
  outColor = (texture(u_src, c + vec2(-q.x, -q.y)) + texture(u_src, c + vec2(q.x, -q.y)) +
              texture(u_src, c + vec2(-q.x, q.y)) + texture(u_src, c + vec2(q.x, q.y))) * 0.25;
}`, { desc: 'Mozaika z dużych pikseli.' }),

  fx('czarno-bialy', 'Czarno-biały z filtrem', 'filtr', [
    P('hue', 'Barwa filtra', 0, 360, 1, 30, { unit: '°' }), P('strength', 'Siła filtra', 0, 1, 0.01, 0.5),
    P('contrast', 'Kontrast', -1, 1, 0.01, 0.15), P('amount', 'Krycie', 0, 1, 0.01, 1),
  ], `
void main() {
  vec4 s = unpremul(texture(u_src, v_uv));
  vec3 fc = hsv2rgb(vec3(u_hue / 360.0, 1.0, 1.0));
  vec3 w = LUMA * mix(vec3(1.0), fc * 1.6 + 0.08, u_strength);
  w /= max(dot(w, vec3(1.0)), 1e-4);
  float y = dot(s.rgb, w);
  y = clamp((y - 0.5) * (1.0 + u_contrast) + 0.5, 0.0, 1.0);
  s.rgb = mix(s.rgb, vec3(y), u_amount);
  outColor = premul(s);
}`, { desc: 'Monochrom z kolorowym filtrem jak na obiektywie (np. pomarańczowy przyciemnia niebo).' }),

  fx('sepia', 'Sepia', 'filtr', [P('amount', 'Siła', 0, 1, 0.01, 0.85), P('fade', 'Wyblaknięcie', 0, 1, 0.01, 0.15)], `
void main() {
  vec4 s = unpremul(texture(u_src, v_uv));
  vec3 c = s.rgb;
  vec3 sep = vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)), dot(c, vec3(0.272, 0.534, 0.131)));
  sep = mix(sep, vec3(0.42, 0.36, 0.28) + sep * 0.55, u_fade);
  s.rgb = clamp(mix(c, sep, u_amount), 0.0, 1.0);
  outColor = premul(s);
}`, { desc: 'Ciepły, brązowy ton starej fotografii.' }),

  fx('duotone', 'Duotone', 'stylizacja', [
    ...colorP('sh', 'Kolor cieni', [0.10, 0.09, 0.32]), ...colorP('hi', 'Kolor świateł', [1.0, 0.72, 0.42]),
    P('contrast', 'Kontrast', -1, 1, 0.01, 0.1), P('amount', 'Krycie', 0, 1, 0.01, 1),
  ], `
void main() {
  vec4 s = unpremul(texture(u_src, v_uv));
  float y = dot(s.rgb, LUMA);
  y = clamp((y - 0.5) * (1.0 + u_contrast) + 0.5, 0.0, 1.0);
  vec3 a = toLinear(vec3(u_shR, u_shG, u_shB)), b = toLinear(vec3(u_hiR, u_hiG, u_hiB));
  vec3 d = toSrgb(mix(a, b, smoothstep(0.0, 1.0, y)));
  s.rgb = mix(s.rgb, d, u_amount);
  outColor = premul(s);
}`, { desc: 'Obraz z dwóch kolorów: osobno dla cieni i świateł.' }),

  fx('posteryzacja', 'Posteryzacja', 'stylizacja', [P('levels', 'Poziomy', 2, 16, 1, 5)], `
void main() {
  vec4 s = unpremul(texture(u_src, v_uv));
  float n = max(u_levels - 1.0, 1.0);
  s.rgb = floor(s.rgb * n + 0.5) / n;
  outColor = premul(s);
}`, { desc: 'Spłaszcza kolory do kilku poziomów, jak plakat.' }),

  fx('vhs', 'Kaseta VHS', 'retro', [
    P('amount', 'Siła', 0, 1, 0.01, 0.7), P('noise', 'Szum', 0, 1, 0.01, 0.4), P('speed', 'Tempo', 0, 3, 0.01, 1),
  ], `
vec3 rgb2yiq(vec3 c) { return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312))); }
vec3 yiq2rgb(vec3 c) { return vec3(c.x + 0.956 * c.y + 0.621 * c.z, c.x - 0.272 * c.y - 0.647 * c.z, c.x - 1.106 * c.y + 1.703 * c.z); }
void main() {
  float t = u_time * u_speed;
  float fr = floor(t * 30.0);
  vec2 uv = v_uv;
  float yTop = 1.0 - uv.y;
  float line = floor(yTop * u_res.y / max(2.0 * pxs(), 1.0));
  float jit = (hash12(vec2(line, fr)) - 0.5) * 0.0025 * u_amount;
  float bandY = fract(t * 0.11 + 0.3);
  float band = 1.0 - smoothstep(0.0, 0.045, abs(yTop - bandY));
  jit += band * (hash12(vec2(line * 0.37, fr + 3.0)) - 0.3) * 0.035 * u_amount;
  jit += sin(yTop * 23.0 + t * 2.7) * 0.0012 * u_amount;
  float bottom = smoothstep(0.93, 1.0, yTop);
  jit += bottom * (hash12(vec2(line, fr * 1.3)) - 0.5) * 0.04 * u_amount;
  uv.x += jit;
  vec4 c0 = texture(u_src, uv);
  vec3 yiq = rgb2yiq(unpremul(c0).rgb);
  vec2 iq = vec2(0.0);
  float px = 3.5 * pxs() / u_res.x;
  for (int i = -4; i <= 4; i++) iq += rgb2yiq(unpremul(texture(u_src, uv + vec2(float(i) * px - 0.004 * u_amount, 0.0))).rgb).yz;
  yiq.yz = mix(yiq.yz, iq / 9.0, u_amount) * (1.0 + 0.15 * u_amount);
  vec3 col = yiq2rgb(yiq);
  float scan = 0.5 + 0.5 * sin(gl_FragCoord.y * PI / max(1.5 * pxs(), 1.0));
  col *= 1.0 - 0.14 * u_amount * scan;
  float n = hash12(gl_FragCoord.xy + vec2(fr * 13.1, fr * 7.7)) - 0.5;
  col += n * 0.22 * u_noise + band * u_noise * 0.25 * hash12(vec2(gl_FragCoord.x * 0.02, line + fr));
  col = mix(col, col * 0.9 + vec3(0.05, 0.04, 0.06), u_amount);
  float a = max(c0.a, band * u_noise * 0.3);
  outColor = vec4(clamp(col, 0.0, 1.0) * a, a);
}`, { animated: true, desc: 'Drgające linie, rozmyty kolor, szum i pasek śledzenia.' }),

  fx('glitch', 'Glitch cyfrowy', 'retro', [
    P('amount', 'Siła', 0, 1, 0.01, 0.6), P('blocks', 'Bloki', 2, 40, 1, 14), P('speed', 'Tempo', 0, 3, 0.01, 1),
  ], `
void main() {
  float t = floor(u_time * 12.0 * u_speed);
  float burst = step(0.35, hash12(vec2(t * 0.71, 4.2))) * 0.7 + 0.3;
  float amt = u_amount * burst;
  vec2 uv = v_uv;
  vec2 blk = floor(vec2(uv.x * u_blocks * 0.6, (1.0 - uv.y) * u_blocks));
  float r = hash12(blk + vec2(t * 1.37, t * 0.53));
  float isOn = step(1.0 - 0.3 * amt, r);
  float sl = floor((1.0 - uv.y) * u_blocks * 2.3);
  float rs = hash12(vec2(sl, t * 3.1));
  float shift = (rs - 0.5) * 0.14 * amt * step(1.0 - 0.45 * amt, hash12(vec2(sl * 1.7, t + 9.0)));
  uv.x += shift + isOn * (hash12(blk + 7.0) - 0.5) * 0.12 * amt;
  uv = clamp(uv, 0.0, 1.0);
  float split = (0.004 + 0.02 * isOn + abs(shift) * 0.4) * amt;
  vec4 R = texture(u_src, uv + vec2(split, 0.0)), G = texture(u_src, uv), B = texture(u_src, uv - vec2(split, 0.0));
  float a = max(G.a, max(R.a, B.a));
  vec3 col = vec3(R.r, G.g, B.b);
  if (isOn > 0.5) {
    float m = hash12(blk + 3.3 + t);
    if (m > 0.75) col = a - col;
    else if (m > 0.5) col = floor(col * 3.0 / max(a, 1e-3) + 0.5) / 3.0 * a;
  }
  outColor = vec4(clamp(col, 0.0, a), a);
}`, { animated: true, desc: 'Przesunięte pasy, rozjechane kanały, uszkodzone bloki.' }),

  fx('soczewka', 'Rybie oko / soczewka', 'efekt', [
    P('strength', 'Wypukłość', -1, 1, 0.01, 0.5), P('zoom', 'Powiększenie', 0.5, 2, 0.01, 1),
  ], `
void main() {
  vec2 q = (v_uv - 0.5) * vec2(aspect(), 1.0) * 2.0;
  float r2 = dot(q, q) / dot(vec2(aspect(), 1.0), vec2(aspect(), 1.0)); // 0 w środku, 1 w rogu
  float k = u_strength * 0.5;
  vec2 s = q * (1.0 + k * r2) / (1.0 + max(k, 0.0)) / u_zoom;
  vec2 uv = s / (vec2(aspect(), 1.0) * 2.0) + 0.5;
  outColor = texOrClear(uv);
}`, { desc: 'Beczkowe (dodatnie) lub poduszkowe (ujemne) wygięcie obrazu.' }),

  fx('zoom-blur', 'Rozmycie promieniste (zoom)', 'efekt', [
    P('amount', 'Siła', 0, 1, 0.01, 0.35), P('centerX', 'Środek X', 0, 1, 0.001, 0.5), P('centerY', 'Środek Y', 0, 1, 0.001, 0.5),
  ], `
void main() {
  vec2 c = vec2(u_centerX, 1.0 - u_centerY);
  vec2 d = v_uv - c;
  float j = hash12(gl_FragCoord.xy);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 40; i++) {
    float s = 1.0 - u_amount * 0.4 * (float(i) + j) / 40.0;
    acc += texture(u_src, c + d * s);
  }
  outColor = acc / 40.0;
}`, { desc: 'Smugi uciekające od punktu – wrażenie nagłego zbliżenia.' }),

  fx('cien', 'Cień', 'efekt', [
    P('offsetX', 'Przesunięcie X', -80, 80, 0.5, 10, { unit: 'px' }), P('offsetY', 'Przesunięcie Y', -80, 80, 0.5, 14, { unit: 'px' }),
    P('blur', 'Rozmycie', 0, 60, 0.5, 16, { unit: 'px' }), P('opacity', 'Krycie', 0, 1, 0.01, 0.6),
  ], `
void main() {
  vec4 s = texture(u_src, v_uv);
  vec2 off = vec2(u_offsetX, -u_offsetY) * pxs() / u_res;
  vec2 r = vec2(max(u_blur * pxs(), 0.0)) / u_res;
  float rot = hash12(gl_FragCoord.xy) * 6.2831853;
  float a = 0.0; float ws = 0.0;
  for (int i = 0; i < 40; i++) {
    float fi = float(i) + 0.5; float rr = sqrt(fi / 40.0); float th = fi * 2.39996323 + rot;
    float w = exp(-2.0 * rr * rr);
    a += texOrClear(v_uv - off + vec2(cos(th), sin(th)) * rr * r).a * w; ws += w;
  }
  a = a / ws * u_opacity;
  outColor = s + vec4(0.0, 0.0, 0.0, a) * (1.0 - s.a);
}`, { desc: 'Miękki cień pod przezroczystą treścią (napisy, logo, PNG).' }),

  fx('kontur', 'Kontur', 'efekt', [
    P('width', 'Grubość', 1, 24, 0.5, 4, { unit: 'px' }), ...colorP('col', 'Kolor', [1, 1, 1]), P('opacity', 'Krycie', 0, 1, 0.01, 1),
  ], `
void main() {
  vec4 s = texture(u_src, v_uv);
  vec2 r = vec2(u_width * pxs()) / u_res;
  float m = 0.0;
  for (int i = 0; i < 24; i++) {
    float th = float(i) * 6.2831853 / 24.0;
    vec2 d = vec2(cos(th), sin(th)) * r;
    m = max(m, max(texOrClear(v_uv + d).a, texOrClear(v_uv + d * 0.5).a));
  }
  m *= u_opacity;
  outColor = s + vec4(vec3(u_colR, u_colG, u_colB) * m, m) * (1.0 - s.a);
}`, { desc: 'Obrys wokół przezroczystej treści.' }),

  fx('kluczowanie', 'Kluczowanie koloru (green screen)', 'efekt', [
    ...colorP('key', 'Kolor klucza', [0.1, 0.85, 0.2]),
    P('similarity', 'Podobieństwo', 0, 1, 0.001, 0.4), P('smoothness', 'Wygładzenie', 0.001, 0.5, 0.001, 0.08),
    P('spill', 'Usuwanie przebarwień', 0.001, 1, 0.001, 0.1),
    P('choke', 'Zawężenie krawędzi', 0, 8, 0.1, 0, { unit: 'px' }),
    P('view', 'Podgląd', 0, 1, 1, 0, { options: ['Wynik', 'Maska'] }),
  ], `
vec2 cbcr(vec3 c) { return vec2(dot(c, vec3(-0.1146, -0.3854, 0.5)), dot(c, vec3(0.5, -0.4542, -0.0458))); }
float kdist(vec2 uv, vec2 key) { return distance(cbcr(unpremul(texture(u_src, uv)).rgb), key); }
float kmask(float dist) { return pow(clamp((dist - u_similarity) / u_smoothness, 0.0, 1.0), 1.5); }
void main() {
  vec4 s = unpremul(texture(u_src, v_uv));
  vec2 key = cbcr(vec3(u_keyR, u_keyG, u_keyB));
  vec2 t = 1.0 / u_res;
  float dist = distance(cbcr(s.rgb), key) * 0.6;
  dist += kdist(v_uv + vec2(t.x, 0.0), key) * 0.1;
  dist += kdist(v_uv - vec2(t.x, 0.0), key) * 0.1;
  dist += kdist(v_uv + vec2(0.0, t.y), key) * 0.1;
  dist += kdist(v_uv - vec2(0.0, t.y), key) * 0.1;
  float mask = kmask(dist);
  // zawężenie: najmniejsza maska w otoczeniu (zjada zielony rąbek wokół włosów i ramion)
  if (u_choke > 0.01) {
    vec2 r = vec2(u_choke * pxs()) * t;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982;
      mask = min(mask, kmask(kdist(v_uv + vec2(cos(a), sin(a)) * r, key)));
    }
  }
  float spill = pow(clamp((dist - u_similarity) / u_spill, 0.0, 1.0), 1.5);
  float y = dot(s.rgb, LUMA);
  s.rgb = mix(vec3(y), s.rgb, spill);
  if (u_view > 0.5) { outColor = vec4(vec3(mask * s.a), 1.0); return; }
  s.a *= mask;
  outColor = premul(s);
}`, { ui: 'key', desc: 'Usuwa tło w wybranym kolorze (zielone/niebieskie tło). Pipeta pobiera kolor z kadru.' }),

  fx('maska', 'Maska kształtu', 'efekt', REGION_PARAMS({ w: 0.5, h: 0.7, feather: 0.05 }), `
void main() { outColor = texture(u_src, v_uv) * regionMask(v_uv); }`, { region: true, desc: 'Zostawia tylko prostokąt/elipsę z miękką krawędzią (lub odwrotnie).' }),

  fx('maska-rysowana', 'Maska rysowana', 'efekt', [
    P('feather', 'Wtapianie', 0, 0.2, 0.001, 0.02),
    P('expand', 'Rozszerzenie', -0.1, 0.1, 0.001, 0, { unit: '' }),
    P('smooth', 'Krawędź', 0, 1, 1, 1, { options: ['Proste odcinki', 'Gładka'] }),
    P('invert', 'Odwróć', 0, 1, 1, 0, { options: ['Nie', 'Tak'] }),
  ], `
uniform vec2 u_pts[64];
uniform float u_n;
float sdPoly(vec2 p) {
  int n = int(u_n);
  float d = 1e9, sg = 1.0;
  vec2 vj = u_pts[n - 1];
  for (int i = 0; i < 64; i++) {
    if (i >= n) break;
    vec2 vi = u_pts[i];
    vec2 e = vj - vi, w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-9), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) sg = -sg;
    vj = vi;
  }
  return sg * sqrt(d);
}
void main() {
  vec4 s = texture(u_src, v_uv);
  if (u_n < 2.5) { outColor = s; return; }
  vec2 p = vec2(v_uv.x * aspect(), 1.0 - v_uv.y);
  float d = sdPoly(p) - u_expand;
  float f = max(u_feather, 0.0008);
  float m = 1.0 - smoothstep(-f, f, d);
  if (u_invert > 0.5) m = 1.0 - m;
  outColor = s * m;
}`, { ui: 'polymask', desc: 'Dowolny kształt narysowany punktami na podglądzie – wycina osobę, okno, przedmiot. Może jechać za śledzonym obiektem.' }),

  fx('rozmycie-obszaru', 'Rozmycie obszaru', 'efekt', [
    ...REGION_PARAMS({ w: 0.22, h: 0.45, feather: 0.04 }),
    P('radius', 'Siła rozmycia', 2, 100, 0.5, 34, { unit: 'px' }),
    P('mode', 'Tryb', 0, 1, 1, 0, { options: ['Rozmycie', 'Pikselizacja'] }),
  ], `
void main() {
  vec4 s = texture(u_src, v_uv);
  float m = regionMask(v_uv);
  if (m <= 0.001) { outColor = s; return; }
  vec4 b;
  if (u_mode > 0.5) {
    vec2 cell = vec2(max(u_radius * 0.8 * pxs(), 2.0)) / u_res;
    b = texture(u_src, (floor(v_uv / cell) + 0.5) * cell);
  } else {
    b = blurDisk(v_uv, u_radius * pxs());
  }
  outColor = mix(s, b, m);
}`, { region: true, desc: 'Rozmywa lub pikselizuje tylko wybrany obszar – np. twarz, osobę, tablicę rejestracyjną.' }),

  // ── Retro (0.4): taśma 8 mm, monitor CRT, drgające RGB, przeciek światła, artefakty kompresji ──
  fx('tasma-8mm', 'Taśma filmowa 8 mm', 'retro', [
    P('amount', 'Siła', 0, 1, 0.01, 0.75), P('dust', 'Kurz', 0, 1, 0.01, 0.5), P('scratches', 'Rysy', 0, 1, 0.01, 0.5), P('weave', 'Drganie klatki', 0, 1, 0.01, 0.5),
  ], `
void main() {
  float fr = floor(u_time * 18.0);
  vec2 wv = vec2(vnoise(vec2(fr * 0.37, 1.3)) - 0.5, vnoise(vec2(fr * 0.29, 7.1)) - 0.5) * 0.008 * u_weave;
  vec4 c = unpremul(texOrClear(v_uv + wv));
  vec3 col = c.rgb;
  float y = dot(col, LUMA);
  col = mix(col, vec3(y), 0.25 * u_amount);
  col = mix(col, col * vec3(1.02, 0.94, 0.8) * 0.88 + vec3(0.09, 0.07, 0.04), u_amount);
  col *= 1.0 + (hash12(vec2(fr, 3.7)) - 0.5) * 0.14 * u_amount;
  vec2 p = gl_FragCoord.xy / (7.0 * pxs());
  vec2 cell = floor(p), f = fract(p) - 0.5;
  float d = hash12(cell + fr * 17.31);
  float speck = step(1.0 - 0.004 * u_dust, d) * (1.0 - smoothstep(0.12, 0.42, length(f)));
  float lite = step(1.0 - 0.0015 * u_dust, hash12(cell * 1.7 + fr * 5.9)) * (1.0 - smoothstep(0.05, 0.3, length(f)));
  col = mix(col, vec3(0.04), speck * 0.85);
  col = mix(col, vec3(0.95, 0.93, 0.88), lite * 0.7);
  float sx = hash12(vec2(fr, 9.1)) * 0.9 + 0.05 + sin(u_time * 3.0) * 0.004;
  float on = step(0.45, hash12(vec2(fr, 2.2)));
  float dist = abs(v_uv.x - sx) * u_res.x / max(pxs(), 0.5);
  float scr = on * (1.0 - smoothstep(0.4, 1.5, dist)) * (0.6 + 0.4 * vnoise(vec2(v_uv.y * 40.0, fr)));
  col = mix(col, vec3(0.9, 0.88, 0.82), scr * 0.6 * u_scratches);
  vec2 q = (v_uv - 0.5) * 2.0;
  float vig = 1.0 - smoothstep(0.6, 1.4, length(q));
  col *= mix(1.0, vig, 0.75 * u_amount);
  outColor = vec4(clamp(col, 0.0, 1.0) * c.a, c.a);
}`, { animated: true, desc: 'Domowy film z kamery 8 mm: wyblakłe kolory, migotanie, kurz, rysy i drgająca klatka.' }),

  fx('crt', 'Monitor CRT', 'retro', [
    P('curve', 'Wypukłość ekranu', 0, 1, 0.01, 0.5), P('scan', 'Linie', 0, 1, 0.01, 0.6), P('mask', 'Maska RGB', 0, 1, 0.01, 0.5), P('glow', 'Poświata', 0, 1, 0.01, 0.4),
  ], `
void main() {
  vec2 q = v_uv * 2.0 - 1.0;
  q *= 1.0 + u_curve * 0.16 * vec2(q.y * q.y, q.x * q.x);
  vec2 uv = q * 0.5 + 0.5;
  float a0 = texture(u_src, v_uv).a;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0, 0.0, 0.0, a0); return; }
  float px = 1.4 * pxs() / u_res.x;
  vec4 c = texture(u_src, uv);
  vec3 col = unpremul(c).rgb;
  col.r = unpremul(texture(u_src, uv + vec2(px, 0.0))).r;
  col.b = unpremul(texture(u_src, uv - vec2(px, 0.0))).b;
  if (u_glow > 0.001) col += unpremul(blurDisk(uv, 7.0 * pxs())).rgb * 0.3 * u_glow;
  float lineH = max(3.0 * pxs(), 1.5);
  float s = 0.5 + 0.5 * cos(uv.y * u_res.y / lineH * 2.0 * PI);
  col *= 1.0 - u_scan * 0.42 * s;
  float m = mod(floor(gl_FragCoord.x / max(pxs(), 1.0)), 3.0);
  vec3 mask = vec3(m < 0.5 ? 1.0 : 0.72, (m >= 0.5 && m < 1.5) ? 1.0 : 0.72, m >= 1.5 ? 1.0 : 0.72);
  col *= mix(vec3(1.0), mask, u_mask);
  col *= 1.0 + 0.22 * u_scan + 0.15 * u_mask;
  vec2 e = smoothstep(vec2(0.0), vec2(0.025), uv) * smoothstep(vec2(0.0), vec2(0.025), 1.0 - uv);
  col *= e.x * e.y;
  col *= 1.0 + (hash12(vec2(floor(u_time * 30.0), 1.0)) - 0.5) * 0.035;
  float a = max(c.a, a0);
  outColor = vec4(clamp(col, 0.0, 1.0) * a, a);
}`, { animated: true, desc: 'Stary telewizor lub monitor: wypukły ekran, linie skanowania, maska RGB i poświata.' }),

  fx('rgb-drgania', 'Drgające RGB', 'retro', [
    P('amount', 'Przesunięcie', 0, 40, 0.1, 8, { unit: 'px' }), P('jitter', 'Drgania', 0, 1, 0.01, 0.5), P('radial', 'Od środka', 0, 1, 0.01, 0.3), P('speed', 'Tempo', 0, 3, 0.01, 1),
  ], `
void main() {
  float fr = floor(u_time * 24.0 * u_speed);
  vec2 jit = (vec2(hash12(vec2(fr, 1.0)), hash12(vec2(fr, 2.0))) - 0.5) * 2.0 * u_jitter;
  vec2 dir = mix(vec2(1.0, 0.0), (v_uv - 0.5) * 2.0 * vec2(aspect(), 1.0), u_radial);
  vec2 off = (dir + jit) * u_amount * pxs() / u_res;
  vec4 R = texture(u_src, v_uv + off), G = texture(u_src, v_uv), B = texture(u_src, v_uv - off);
  float a = max(G.a, max(R.a, B.a));
  outColor = vec4(min(vec3(R.r, G.g, B.b), vec3(a)), a);
}`, { animated: true, desc: 'Rozjeżdżające się kanały kolorów, które drgają w rytm klatek – mocniejsza wersja aberracji.' }),

  fx('przeciek-swiatla', 'Przeciek światła', 'retro', [
    P('amount', 'Siła', 0, 1, 0.01, 0.6), P('speed', 'Tempo', 0, 3, 0.01, 1), P('hue', 'Barwa', 0, 360, 1, 22, { unit: '°' }),
  ], `
void main() {
  vec4 c = texture(u_src, v_uv);
  float t = u_time * u_speed * 0.25;
  vec2 p = vec2(v_uv.x * aspect(), v_uv.y);
  float n = vnoise(p * 1.3 + vec2(t, t * 0.6)) * 0.6 + vnoise(p * 2.7 - vec2(t * 1.3, 0.2)) * 0.4;
  float side = smoothstep(0.6, 0.0, v_uv.x + (n - 0.5) * 0.6);
  float side2 = smoothstep(0.45, 1.05, v_uv.x - (n - 0.5) * 0.5);
  float k = (side * (0.65 + 0.35 * sin(t * 2.1)) + side2 * (0.5 + 0.5 * sin(t * 1.3 + 2.0))) * n * u_amount * 1.7;
  vec3 leak = hsv2rgb(vec3(fract(u_hue / 360.0 + (n - 0.5) * 0.12), 0.78, 1.0));
  vec3 col = unpremul(c).rgb;
  col = 1.0 - (1.0 - col) * (1.0 - clamp(leak * k, 0.0, 1.0));
  outColor = premul(vec4(clamp(col, 0.0, 1.0), c.a));
}`, { animated: true, desc: 'Ciepłe, płynące smugi światła z boku kadru – jak prześwietlona klisza.' }),

  fx('kompresja', 'Artefakty kompresji', 'retro', [
    P('amount', 'Siła', 0, 1, 0.01, 0.6), P('block', 'Blok', 4, 48, 1, 16, { unit: 'px' }), P('corrupt', 'Uszkodzone bloki', 0, 1, 0.01, 0.3),
  ], `
void main() {
  float bs = max(u_block * pxs(), 2.0);
  vec2 cell = floor(gl_FragCoord.xy / bs);
  vec4 avg = texture(u_src, (cell + 0.5) * bs / u_res);
  vec4 s = texture(u_src, v_uv);
  vec3 av = unpremul(avg).rgb, c = unpremul(s).rgb;
  float y = dot(c, LUMA);
  float q = mix(24.0, 5.0, u_amount);
  y = floor(y * q + 0.5) / q;
  vec3 blocky = vec3(y) + (av - dot(av, LUMA));
  float t = floor(u_time * 8.0);
  float bad = step(1.0 - 0.12 * u_corrupt, hash12(cell + t * 3.7));
  vec2 smearUv = vec2(v_uv.x, (cell.y + 0.5) * bs / u_res.y);
  vec3 smear = unpremul(texture(u_src, smearUv + vec2(0.0, (hash12(cell + t) - 0.5) * 0.05))).rgb;
  vec3 col = mix(c, blocky, u_amount);
  col = mix(col, smear, bad);
  outColor = premul(vec4(clamp(col, 0.0, 1.0), s.a));
}`, { animated: true, desc: 'Obraz jak z bardzo mocno skompresowanego pliku: bloki, schodki kolorów i rozmazane fragmenty.' }),

  fx('lustro', 'Lustro', 'efekt', [P('mode', 'Tryb', 0, 3, 1, 0, { options: ['Poziomo', 'Pionowo', 'Symetria L', 'Symetria P'] })], `
void main() {
  vec2 uv = v_uv;
  if (u_mode < 0.5) uv.x = 1.0 - uv.x;
  else if (u_mode < 1.5) uv.y = 1.0 - uv.y;
  else if (u_mode < 2.5) uv.x = uv.x > 0.5 ? 1.0 - uv.x : uv.x;
  else uv.x = uv.x < 0.5 ? 1.0 - uv.x : uv.x;
  outColor = texture(u_src, uv);
}`, { desc: 'Odbicie lustrzane lub symetria kadru.' }),
];

export const EFFECTS = Object.fromEntries(EFFECT_LIST.map(e => [e.type, e]));
// Maska rysowana: punkty (effect.points: [[x, y]] – ułamek kadru klipu, y od góry) → wygładzony wielokąt w uniformie.
EFFECTS['maska-rysowana'].uniforms = (fx, { shift, w, h } = {}) => maskPolygonUniforms(fx, shift, w && h ? w / h : 16 / 9);
const MAX_PTS = 64;
/** Punkty maski po wygładzeniu (Catmull-Rom, zamknięta), w ułamkach kadru – wspólne dla shadera i edytora. */
export function maskOutline(points, smooth = true) {
  const n = points?.length || 0;
  if (n < 3 || !smooth) return (points || []).slice(0, MAX_PTS);
  const per = Math.max(1, Math.floor(MAX_PTS / n)), out = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n], p1 = points[i], p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out.slice(0, MAX_PTS);
}
function maskPolygonUniforms(fx, shift, asp) {
  const pts = maskOutline(fx.points || [], (fx.params?.smooth ?? 1) > 0.5);
  const arr = new Float32Array(MAX_PTS * 2);
  const sx = shift?.x || 0, sy = shift?.y || 0;
  pts.forEach((p, i) => { arr[i * 2] = (p[0] + sx) * asp; arr[i * 2 + 1] = p[1] + sy; });
  return { u_pts: arr, u_n: pts.length };
}
export const EFFECT_CATEGORIES = { filtr: 'Filtry', efekt: 'Efekty', stylizacja: 'Stylizacje', retro: 'Retro' };

/** Domyślne parametry efektu (do clip.effects[].params). */
export function defaultEffectParams(type) {
  const e = EFFECTS[type]; if (!e) return {};
  return Object.fromEntries(e.params.map(p => [p.key, p.default]));
}
/** Uniformy efektu: {u_key: value} z uzupełnieniem domyślnych. */
export function effectUniforms(effect) {
  const def = EFFECTS[effect?.type]; if (!def) return {};
  const u = {};
  for (const p of def.params) u['u_' + p.key] = num(effect.params?.[p.key], p.default);
  return u;
}

// ---------------------------------------------------------------- przejścia
function tr(type, label, body, desc) { return { type, label, frag: THEAD + LIB + TLIB + body, desc }; }
const TLIB = `
float ease(float x) { return x * x * (3.0 - 2.0 * x); }
float easeIO(float x) { return x < 0.5 ? 4.0 * x * x * x : 1.0 - pow(-2.0 * x + 2.0, 3.0) / 2.0; }
vec4 fromC(vec2 uv) { return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec4(0.0) : texture(u_from, uv); }
vec4 toC(vec2 uv) { return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec4(0.0) : texture(u_to, uv); }
vec4 blurT(sampler2D tex, vec2 uv, float rPx) {
  if (rPx < 0.5) return texture(tex, uv);
  vec2 r = vec2(rPx) / u_res; float rot = hash12(gl_FragCoord.xy) * 6.2831853;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = 0; i < 40; i++) {
    float fi = float(i) + 0.5; float rr = sqrt(fi / 40.0); float th = fi * 2.39996323 + rot;
    float w = exp(-2.2 * rr * rr); acc += texture(tex, uv + vec2(cos(th), sin(th)) * rr * r) * w; ws += w;
  }
  return acc / ws;
}
`;
// Wycieranie z miękką krawędzią: coord 0..1 wzdłuż kierunku.
const wipe = (coord) => `
void main() {
  float p = u_progress; float w = 0.04;
  float x = ${coord};
  float e = p * (1.0 + 2.0 * w) - w;
  float m = smoothstep(e - w, e + w, x);
  outColor = mix(texture(u_to, v_uv), texture(u_from, v_uv), m);
}`;
const push = (axis) => `
vec4 strip(float o) {
  vec2 uv = v_uv; uv.${axis} += o;
  if (uv.${axis} < 1.0) return fromC(uv);
  uv.${axis} -= 1.0; return toC(uv);
}
void main() {
  float e = easeIO(u_progress);
  float vel = sin(PI * u_progress);
  float j = hash12(gl_FragCoord.xy);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 12; i++) acc += strip(e + (float(i) + j - 6.0) / 12.0 * vel * 0.05);
  outColor = acc / 12.0;
}`;

const TRANSITION_LIST = [
  tr('przenikanie', 'Przenikanie', `
void main() { outColor = mix(texture(u_from, v_uv), texture(u_to, v_uv), ease(u_progress)); }`, 'Płynne przejście jednego obrazu w drugi.'),
  tr('przez-czern', 'Przez czerń', `
void main() {
  vec4 k = vec4(0.0, 0.0, 0.0, 1.0); float p = u_progress;
  outColor = p < 0.5 ? mix(texture(u_from, v_uv), k, ease(p * 2.0)) : mix(k, texture(u_to, v_uv), ease(p * 2.0 - 1.0));
}`, 'Ściemnienie do czerni i rozjaśnienie.'),
  tr('przez-biel', 'Przez biel', `
void main() {
  vec4 k = vec4(1.0); float p = u_progress;
  outColor = p < 0.5 ? mix(texture(u_from, v_uv), k, ease(p * 2.0)) : mix(k, texture(u_to, v_uv), ease(p * 2.0 - 1.0));
}`, 'Rozbłysk do bieli.'),
  tr('wycieranie', 'Wycieranie w prawo', wipe('v_uv.x'), 'Krawędź przesuwa się od lewej do prawej.'),
  tr('wycieranie-pion', 'Wycieranie w dół', wipe('1.0 - v_uv.y'), 'Krawędź przesuwa się z góry na dół.'),
  tr('wycieranie-ukos', 'Wycieranie po skosie', wipe('(v_uv.x * aspect() + (1.0 - v_uv.y)) / (aspect() + 1.0)'), 'Ukośna krawędź od lewego górnego rogu.'),
  tr('przesuniecie', 'Wypchnięcie w lewo', push('x'), 'Nowy obraz wypycha stary w lewo, z rozmyciem ruchu.'),
  tr('przesuniecie-dol', 'Wypchnięcie w dół', push('y'), 'Nowy obraz wjeżdża od góry i spycha stary w dół.'),
  tr('zoom', 'Zoom z przenikaniem', `
vec4 zs(sampler2D tex, vec2 uv, float s, float blur) {
  vec2 d = (uv - 0.5) / s;
  vec4 acc = vec4(0.0); float j = hash12(gl_FragCoord.xy);
  for (int i = 0; i < 16; i++) acc += texture(tex, 0.5 + d * (1.0 - blur * (float(i) + j) / 16.0));
  return acc / 16.0;
}
void main() {
  float p = u_progress; float b = sin(PI * p) * 0.18;
  vec4 a = zs(u_from, v_uv, 1.0 + easeIO(p) * 1.4, b);
  vec4 c = zs(u_to, v_uv, 1.6 - 0.6 * easeIO(p), b);
  outColor = mix(a, c, smoothstep(0.35, 0.65, p));
}`, 'Najazd na stary obraz i odjazd z nowego, z rozmyciem promienistym.'),
  tr('rozmycie', 'Rozmyte przenikanie', `
void main() {
  float p = u_progress; float r = sin(PI * p) * 38.0 * u_res.y / 1080.0;
  outColor = mix(blurT(u_from, v_uv, r), blurT(u_to, v_uv, r), smoothstep(0.25, 0.75, p));
}`, 'Obraz rozmywa się, zmienia i wyostrza.'),
  tr('okrag', 'Okrąg (przesłona)', `
void main() {
  vec2 q = (v_uv - 0.5) * vec2(aspect(), 1.0);
  float maxR = length(vec2(aspect(), 1.0)) * 0.5 + 0.02;
  float r = easeIO(u_progress) * maxR;
  float m = smoothstep(r - 0.012, r + 0.012, length(q));
  outColor = mix(texture(u_to, v_uv), texture(u_from, v_uv), m);
}`, 'Nowy obraz otwiera się kołem od środka.'),
  tr('paski', 'Paski', `
void main() {
  float n = 9.0; float x = v_uv.x * n; float i = floor(x);
  float delay = i / n * 0.5;
  float p = clamp((u_progress - delay) / 0.5, 0.0, 1.0);
  float e = easeIO(p);
  float y = 1.0 - v_uv.y;
  float m = step(e, y);
  if (m > 0.5) { outColor = texture(u_from, v_uv); return; }
  vec4 t = toC(vec2(v_uv.x, v_uv.y - (1.0 - e)));
  float shade = 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.05, e - y)) * (1.0 - p);
  outColor = vec4(t.rgb * shade, t.a);
}`, 'Pionowe pasy kolejno opadają z nowym obrazem.'),
  tr('glitch', 'Glitch', `
void main() {
  float p = u_progress; float amt = pow(sin(PI * p), 2.0);
  float t = floor(p * 40.0);
  vec2 blk = floor(vec2(v_uv.x * 10.0, (1.0 - v_uv.y) * 18.0));
  float r = hash12(blk + 0.37);
  float sl = floor((1.0 - v_uv.y) * 40.0);
  vec2 uv = v_uv;
  uv.x += (hash12(vec2(sl, t)) - 0.5) * 0.12 * amt * step(0.6, hash12(vec2(sl * 1.3, t + 2.0)));
  uv = clamp(uv, 0.0, 1.0);
  bool useTo = r < p * 1.2 - 0.1 + (hash12(blk + t) - 0.5) * 0.25 * amt;
  float split = 0.025 * amt;
  vec4 R, G, B;
  if (useTo) { R = texture(u_to, uv + vec2(split, 0.0)); G = texture(u_to, uv); B = texture(u_to, uv - vec2(split, 0.0)); }
  else { R = texture(u_from, uv + vec2(split, 0.0)); G = texture(u_from, uv); B = texture(u_from, uv - vec2(split, 0.0)); }
  float a = max(G.a, max(R.a, B.a));
  outColor = vec4(min(vec3(R.r, G.g, B.b), vec3(a)), a);
}`, 'Cyfrowe zakłócenie z blokami i rozjechanymi kanałami.'),
  tr('obrot', 'Obrót karty', `
vec4 card(sampler2D tex, float a, vec2 q) {
  float asp = aspect(); float d = 3.2;
  float X = q.x * asp, Y = q.y;
  float den = d * cos(a) - X * sin(a);
  if (den <= 0.0) return vec4(0.0, 0.0, 0.0, 1.0);
  float u = X * d / den;
  float v = Y * (d + u * sin(a)) / d;
  if (abs(u) > asp || abs(v) > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);
  vec4 c = texture(tex, vec2(u / asp * 0.5 + 0.5, v * 0.5 + 0.5));
  float shade = 0.55 + 0.45 * cos(a);
  return vec4(c.rgb * shade, 1.0) * c.a + vec4(0.0, 0.0, 0.0, 1.0) * (1.0 - c.a);
}
void main() {
  float p = easeIO(u_progress);
  vec2 q = (v_uv - 0.5) * 2.0 * (1.0 + 0.35 * sin(PI * u_progress));
  outColor = p < 0.5 ? card(u_from, p * PI, q) : card(u_to, (p - 1.0) * PI, q);
}`, 'Kadr obraca się jak karta w przestrzeni.'),
  tr('blysk', 'Błysk światła', `
void main() {
  float p = u_progress;
  vec4 c = mix(texture(u_from, v_uv), texture(u_to, v_uv), smoothstep(0.42, 0.58, p));
  float f = exp(-pow((p - 0.5) / 0.16, 2.0));
  vec2 q = (v_uv - vec2(0.2 + 0.6 * p, 0.6)) * vec2(aspect(), 1.0);
  float leak = f * (0.55 + 0.45 * exp(-dot(q, q) * 2.0));
  vec3 warm = vec3(1.0, 0.82, 0.6);
  vec3 rgb = c.rgb + warm * leak * 1.3 - c.rgb * warm * leak * 0.6;
  float a = c.a + leak * (1.0 - c.a);
  outColor = vec4(clamp(rgb, 0.0, a), a);
}`, 'Ciepły rozbłysk prześwietlenia jak na taśmie filmowej.'),
  tr('piksele', 'Pikselizacja', `
void main() {
  float p = u_progress;
  float s = max(1.0, pow(sin(PI * p), 1.5) * 70.0 * u_res.y / 1080.0);
  vec2 cell = vec2(s) / u_res;
  vec2 uv = s > 1.0 ? (floor(v_uv / cell) + 0.5) * cell : v_uv;
  outColor = mix(texture(u_from, uv), texture(u_to, uv), smoothstep(0.4, 0.6, p));
}`, 'Obraz rozpada się na piksele i składa w nowy.'),
  tr('smigniecie', 'Śmignięcie kamery', `
void main() {
  float p = u_progress, e = easeIO(p);
  float blur = pow(sin(PI * p), 0.8);
  float j = hash12(gl_FragCoord.xy);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    vec2 uv = v_uv; uv.x += e + (float(i) + j - 8.0) / 16.0 * blur * 0.45;
    acc += uv.x < 1.0 ? fromC(uv) : toC(uv - vec2(1.0, 0.0));
  }
  outColor = acc / 16.0;
}`, 'Szybki obrót kamery w bok z mocnym rozmyciem ruchu.'),
  tr('kurtyna', 'Kurtyna', `
void main() {
  float e = easeIO(u_progress), o = 0.5 * e;
  vec2 uv = v_uv;
  if (uv.x < 0.5) { vec2 s = uv + vec2(o, 0.0); if (s.x < 0.5) { outColor = fromC(s); return; } }
  else { vec2 s = uv - vec2(o, 0.0); if (s.x >= 0.5) { outColor = fromC(s); return; } }
  vec4 b = toC(uv);
  float edge = min(abs(uv.x - (0.5 - o)), abs(uv.x - (0.5 + o)));
  float sh = 1.0 - 0.45 * (1.0 - e) * exp(-edge * 18.0);
  outColor = vec4(b.rgb * sh, b.a);
}`, 'Obraz rozsuwa się na boki od środka i odsłania następny.'),
  tr('przeciek-swiatla', 'Przeciek światła', `
void main() {
  float p = u_progress;
  vec4 base = mix(fromC(v_uv), toC(v_uv), smoothstep(0.3, 0.7, p));
  vec2 q = v_uv; q.x *= aspect();
  float cx = mix(-0.5, aspect() + 0.5, easeIO(p));
  float d = length(vec2(q.x - cx, (q.y - 0.45) * 1.4));
  float glow = exp(-d * d * 5.0) * sin(PI * p);
  vec3 rgb = base.rgb + vec3(1.0, 0.5, 0.18) * glow * 1.3 + vec3(1.0, 0.86, 0.62) * pow(glow, 3.0);
  float a = max(base.a, min(1.0, glow));
  outColor = vec4(min(rgb, vec3(a)), a);
}`, 'Ciepła smuga światła przelatuje przez kadr przy zmianie ujęcia.'),
  tr('uderzenie', 'Uderzenie zoomu', `
void main() {
  float p = u_progress;
  float j = hash12(gl_FragCoord.xy);
  bool first = p < 0.5;
  float k = first ? p * 2.0 : (1.0 - p) * 2.0;
  float z = 1.0 + 0.7 * k * k;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 12; i++) {
    float s = z * (1.0 + (float(i) + j) / 12.0 * 0.14 * k);
    vec2 uv = (v_uv - 0.5) / s + 0.5;
    acc += first ? fromC(uv) : toC(uv);
  }
  vec4 c = acc / 12.0;
  float flash = smoothstep(0.38, 0.5, p) * smoothstep(0.62, 0.5, p);
  outColor = vec4(mix(c.rgb, vec3(c.a), flash * 0.45), c.a);
}`, 'Gwałtowny najazd w obraz, cięcie i odjazd z nowego ujęcia.'),
];
export const TRANSITIONS = Object.fromEntries(TRANSITION_LIST.map(t => [t.type, t]));
export const DEFAULT_TRANSITION_DURATION = 0.8;
/** Dla wtyczek (js/plugins): efekt/przejście z samego ciała shadera (main), z dostępem do wspólnych funkcji GLSL. */
export const makeEffect = (type, label, category, params, body, extra) => fx(type, label, category, params, body, extra);
export const makeTransition = (type, label, body, desc) => tr(type, label, body, desc);

// ---------------------------------------------------------------- looki
export const LOOKS = [
  { id: 'cieply-film', label: 'Ciepły film', color: { temperature: 0.35, tint: 0.05, contrast: 0.15, saturation: -0.05, lift: [0.05, 0.03, -0.01], gain: [0.05, 0.02, -0.05], highlights: -0.15, vignette: 0.25 },
    effects: [{ type: 'ziarno', params: { amount: 0.22, size: 1.4, chroma: 0.1 } }] },
  { id: 'chlodny-thriller', label: 'Chłodny thriller', color: { temperature: -0.4, tint: -0.08, contrast: 0.3, saturation: -0.3, lift: [-0.03, 0.01, 0.07], gamma: [-0.04, 0, 0.03], highlights: -0.2, shadows: -0.1, vignette: 0.35 },
    effects: [] },
  { id: 'teal-orange', label: 'Teal & Orange', color: { contrast: 0.2, saturation: 0.08, vibrance: 0.25, lift: [-0.14, 0.04, 0.14], gamma: [0.02, 0, -0.02], gain: [0.12, 0.03, -0.12] },
    effects: [] },
  { id: 'wyblakly-vintage', label: 'Wyblakły vintage', color: { contrast: -0.3, saturation: -0.35, temperature: 0.2, lift: [0.14, 0.12, 0.09], gain: [-0.04, -0.06, -0.12] },
    effects: [{ type: 'ziarno', params: { amount: 0.3, size: 1.6, chroma: 0.2 } }, { type: 'winieta', params: { amount: 0.45, radius: 0.8, softness: 0.9, roundness: 0.4 } }] },
  { id: 'kontrastowy-cz-b', label: 'Kontrastowy CZ-B', color: { contrast: 0.35, shadows: -0.1, vignette: 0.3 },
    effects: [{ type: 'czarno-bialy', params: { hue: 30, strength: 0.6, contrast: 0.25, amount: 1 } }, { type: 'ziarno', params: { amount: 0.25, size: 1.2, chroma: 0 } }] },
  { id: 'nocne-miasto', label: 'Nocne miasto', color: { temperature: -0.3, tint: 0.15, contrast: 0.25, saturation: 0.2, shadows: -0.1, lift: [0.0, -0.02, 0.07], gain: [0.06, -0.02, 0.08] },
    effects: [{ type: 'poswiata', params: { threshold: 0.55, intensity: 0.8, radius: 30, warmth: -0.3 } }] },
  { id: 'pastel', label: 'Pastel', color: { exposure: 0.25, contrast: -0.3, saturation: -0.15, highlights: -0.25, lift: [0.1, 0.08, 0.12], gamma: [0.02, -0.01, 0.03] },
    effects: [{ type: 'poswiata', params: { threshold: 0.7, intensity: 0.4, radius: 40, warmth: 0.1 } }] },
  { id: 'naturalny-pop', label: 'Naturalny pop', color: { contrast: 0.15, vibrance: 0.35, saturation: 0.05, shadows: 0.12, highlights: -0.12 },
    effects: [{ type: 'wyostrzenie', params: { amount: 0.5, radius: 1.2 } }] },
  { id: 'zlota-godzina', label: 'Złota godzina', color: { exposure: 0.1, temperature: 0.55, tint: 0.1, gain: [0.08, 0.04, -0.06], highlights: -0.1, vibrance: 0.15 },
    effects: [{ type: 'poswiata', params: { threshold: 0.6, intensity: 0.7, radius: 34, warmth: 0.6 } }] },
  { id: 'matowy-film', label: 'Matowy film', color: { contrast: 0.12, saturation: -0.18, lift: [0.08, 0.08, 0.09], gain: [-0.03, -0.03, -0.02] },
    effects: [{ type: 'ziarno', params: { amount: 0.18, size: 1.2, chroma: 0.05 } }] },
  { id: 'retro-vhs', label: 'Retro VHS', color: { saturation: 0.15, contrast: -0.1, temperature: 0.1 },
    effects: [{ type: 'vhs', params: { amount: 0.6, noise: 0.35, speed: 1 } }] },
  { id: 'kino-8mm', label: 'Kino domowe 8 mm', color: { temperature: 0.25, contrast: 0.1, saturation: -0.2, lift: [0.06, 0.04, 0.0] },
    effects: [{ type: 'tasma-8mm', params: { amount: 0.75, dust: 0.5, scratches: 0.5, weave: 0.5 } }, { type: 'ziarno', params: { amount: 0.3, size: 1.8, chroma: 0.15 } }] },
  { id: 'stary-telewizor', label: 'Stary telewizor', color: { saturation: 0.1, contrast: 0.12 },
    effects: [{ type: 'crt', params: { curve: 0.5, scan: 0.6, mask: 0.5, glow: 0.4 } }] },
  { id: 'glitch-art', label: 'Glitch art', color: { contrast: 0.2, saturation: 0.2 },
    effects: [{ type: 'glitch', params: { amount: 0.5, blocks: 14, speed: 1 } }, { type: 'rgb-drgania', params: { amount: 6, jitter: 0.6, radial: 0.2, speed: 1 } }] },
  { id: 'neon', label: 'Neon cyber', color: { temperature: -0.35, tint: 0.35, contrast: 0.3, saturation: 0.15, lift: [0.02, -0.03, 0.08] },
    effects: [{ type: 'aberracja', params: { amount: 3 } }, { type: 'poswiata', params: { threshold: 0.5, intensity: 1.0, radius: 28, warmth: -0.5 } }] },
];

/** Shader + uniformy jednego przebiegu – pomocniczo dla silnika: {frag, uniforms}. */
export function passFor(effect) {
  const def = EFFECTS[effect?.type]; if (!def) return null;
  return { frag: def.frag, uniforms: effectUniforms(effect) };
}
