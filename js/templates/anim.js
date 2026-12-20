// Kadr – pomocnicze funkcje animacji i rysowania dla szablonów (moduł D).
// Wszystko czyste i deterministyczne: wynik zależy tylko od argumentów (bez stanu między klatkami).

export const FONT = "Inter, 'Segoe UI', system-ui, -apple-system, sans-serif";
export const SERIF = "Georgia, 'Times New Roman', 'Liberation Serif', 'DejaVu Serif', serif";
export const PALETTE = {
  accent: '#ff7a45', accent2: '#3ec7b8', accent3: '#8b7cff', warn: '#ffc857', danger: '#ff5470',
  bg0: '#0f1013', bg1: '#16181d', bg2: '#1d2027', bg3: '#262a33', line: '#2c303a',
  text0: '#eceef2', text1: '#a7adba', text2: '#6b7180',
};

// ───────────────────────── liczby / mapowanie ─────────────────────────
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, k) => a + (b - a) * k;
export const invLerp = (a, b, x) => (b === a ? 0 : (x - a) / (b - a));
/** Postęp 0..1 odcinka czasu [a, b]. */
export const seg = (t, a, b) => clamp(invLerp(a, b, t));
export const mapRange = (x, a, b, c, d, clampIt = true) => { const k = invLerp(a, b, x); return lerp(c, d, clampIt ? clamp(k) : k); };
export const smoothstep = (a, b, x) => { const k = seg(x, a, b); return k * k * (3 - 2 * k); };
/** Postęp i-tego elementu z przesunięciem (stagger) – start + i*each, długość dur. */
export const stagger = (t, i, start, each, dur) => seg(t, start + i * each, start + i * each + dur);
/** Pseudolosowa liczba 0..1 z ziarna (deterministyczna). */
export function rand(i, seed = 1) { const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); }

/** Obwiednia wejścia/wyjścia: 0→1 przez `inDur`, 1→0 w ostatnich `outDur` sekundach. Zwraca {in, out, v}. */
export function envelope(t, duration, inDur = 0.6, outDur = 0.5) {
  const i = seg(t, 0, inDur), o = seg(t, duration - outDur, duration);
  return { in: i, out: o, v: Math.min(i, 1 - o) };
}
/** Czas „scenariusza”: animacje zaprojektowane dla `ref` sekund są ściskane, gdy klip jest krótszy. */
export const storyTime = (t, duration, ref) => t / Math.min(1, duration / ref);

// ───────────────────────── easingi ─────────────────────────
export const ease = {
  linear: x => x,
  inQuad: x => x * x,
  outQuad: x => 1 - (1 - x) * (1 - x),
  inOutQuad: x => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
  inCubic: x => x * x * x,
  outCubic: x => 1 - Math.pow(1 - x, 3),
  inOutCubic: x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  outQuart: x => 1 - Math.pow(1 - x, 4),
  outQuint: x => 1 - Math.pow(1 - x, 5),
  inOutQuint: x => (x < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2),
  outExpo: x => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  inExpo: x => (x <= 0 ? 0 : Math.pow(2, 10 * x - 10)),
  inOutExpo: x => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2),
  outBack: (x, s = 1.70158) => easeOutBack(x, s),
  inBack: (x, s = 1.70158) => (s + 1) * x * x * x - s * x * x,
  outElastic: x => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * (2 * Math.PI) / 3) + 1),
};
export function easeOutBack(x, s = 1.70158) { x = clamp(x); const c3 = s + 1; return 1 + c3 * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2); }
export function easeInOutBack(x, s = 1.70158) {
  x = clamp(x); const c2 = s * 1.525;
  return x < 0.5 ? (Math.pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2 : (Math.pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2;
}
/**
 * Odpowiedź tłumionego oscylatora (masa 1) z 0 do 1; t w sekundach od startu.
 * stiffness ~ 100..400, damping ~ 8..30 (mniejszy = więcej odbicia).
 */
export function spring(t, stiffness = 170, damping = 16) {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(stiffness), z = damping / (2 * w0);
  if (z < 1) {
    const wd = w0 * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t));
  }
  if (z === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const r1 = -w0 * (z - Math.sqrt(z * z - 1)), r2 = -w0 * (z + Math.sqrt(z * z - 1));
  const c2 = r1 / (r1 - r2), c1 = 1 - c2;
  return 1 - (c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
}
/** Sprężyna startująca w chwili `t0`. */
export const springAt = (t, t0, k = 170, d = 16) => spring(t - t0, k, d);
/** Gasnące drganie (np. dzwonek): sinus * zanik. */
export const wiggle = (t, t0, freq = 9, decay = 4, amp = 1) => (t < t0 ? 0 : amp * Math.sin((t - t0) * freq * Math.PI * 2) * Math.exp(-(t - t0) * decay));

// ───────────────────────── kolory ─────────────────────────
export function hexToRgb(hex) {
  let h = String(hex || '#000').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgba = (hex, a = 1) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
export function mixColor(a, b, k) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return '#' + A.map((v, i) => Math.round(lerp(v, B[i], clamp(k))).toString(16).padStart(2, '0')).join('');
}
export const lighten = (hex, k) => mixColor(hex, '#ffffff', k);
export const darken = (hex, k) => mixColor(hex, '#000000', k);
/** Czy na tym kolorze lepiej wygląda ciemny tekst. */
export function isLight(hex) { const [r, g, b] = hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62; }

// ───────────────────────── geometria / układ ─────────────────────────
/** Jednostka skali: 1 = 1 px przy krótszym boku 1080. */
export const unit = (w, h) => Math.min(w, h) / 1080;
export const isVertical = (w, h) => h > w * 1.05;

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(typeof r === 'number' ? r : 0, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
export function fillRound(ctx, x, y, w, h, r, fill) { roundRect(ctx, x, y, w, h, r); ctx.fillStyle = fill; ctx.fill(); }

/** Ciemna „szklana” karta Kadr z miękkim cieniem i subtelną krawędzią. */
export function glassCard(ctx, x, y, w, h, r, U, opts = {}) {
  const { fill = 'rgba(22,24,30,0.90)', border = 'rgba(255,255,255,0.09)', shadow = 0.45, glow = null } = opts;
  ctx.save();
  if (shadow > 0) {
    ctx.shadowColor = `rgba(0,0,0,${shadow})`; ctx.shadowBlur = 48 * U; ctx.shadowOffsetY = 18 * U;
  }
  fillRound(ctx, x, y, w, h, r, fill);
  ctx.restore();
  ctx.save();
  roundRect(ctx, x, y, w, h, r); ctx.clip();
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(255,255,255,0.07)'); g.addColorStop(0.45, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  if (glow) {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.9);
    rg.addColorStop(0, rgba(glow, 0.16)); rg.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = rg; ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
  ctx.save();
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.lineWidth = Math.max(1, 1.5 * U); ctx.strokeStyle = border; ctx.stroke();
  ctx.restore();
}

/** Skalowanie wokół punktu (cx, cy). */
export function scaleAround(ctx, cx, cy, s, rot = 0) {
  ctx.translate(cx, cy); if (rot) ctx.rotate(rot); ctx.scale(s, s); ctx.translate(-cx, -cy);
}

/** Wymiary dowolnego CanvasImageSource (obraz, wideo, VideoFrame, canvas, ImageBitmap). */
export function imgSize(img) {
  if (!img) return [0, 0];
  const w = img.videoWidth || img.naturalWidth || img.displayWidth || img.codedWidth || img.width || 0;
  const h = img.videoHeight || img.naturalHeight || img.displayHeight || img.codedHeight || img.height || 0;
  return [w, h];
}
/** Rysuje obraz w trybie „cover” (wypełnij i przytnij) do prostokąta. Zwraca false, gdy brak obrazu. */
export function drawCover(ctx, img, x, y, w, h, focusX = 0.5, focusY = 0.5) {
  const [iw, ih] = imgSize(img);
  if (!iw || !ih) return false;
  const s = Math.max(w / iw, h / ih), sw = w / s, sh = h / s;
  try { ctx.drawImage(img, (iw - sw) * focusX, (ih - sh) * focusY, sw, sh, x, y, w, h); } catch { return false; }
  return true;
}
/** Bezpieczne pobranie obrazu z parametru media. */
export function mediaImage(getImage, id) {
  if (!id || typeof getImage !== 'function') return null;
  try { const im = getImage(id); const [w] = imgSize(im); return w ? im : null; } catch { return null; }
}

/** Animowany zastępczy obraz (gradient + miękkie plamy) – gdy nie wybrano mediów. */
export function placeholderArt(ctx, x, y, w, h, t, colors = [PALETTE.accent3, PALETTE.accent, PALETTE.accent2], seed = 1) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#1b1d2b'); g.addColorStop(1, '#10161c');
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  const m = Math.max(w, h);
  for (let i = 0; i < 3; i++) {
    const px = x + w * (0.25 + 0.5 * rand(i, seed) + 0.18 * Math.sin(t * 0.5 + i * 2.1));
    const py = y + h * (0.3 + 0.4 * rand(i + 7, seed) + 0.18 * Math.cos(t * 0.4 + i * 1.7));
    const rg = ctx.createRadialGradient(px, py, 0, px, py, m * 0.55);
    rg.addColorStop(0, rgba(colors[i % colors.length], 0.5)); rg.addColorStop(1, rgba(colors[i % colors.length], 0));
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = rg; ctx.fillRect(x, y, w, h);
  }
  ctx.globalCompositeOperation = 'source-over';
  // delikatne „horyzonty”
  ctx.globalAlpha = 0.18; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, m * 0.002);
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    const yy = y + h * (0.55 + i * 0.1);
    for (let k = 0; k <= 24; k++) { const xx = x + (w * k) / 24; const v = yy + Math.sin(k * 0.6 + t * 0.8 + i) * h * 0.02; k ? ctx.lineTo(xx, v) : ctx.moveTo(xx, v); }
    ctx.stroke();
  }
  ctx.restore();
}

// ───────────────────────── tekst ─────────────────────────
// Czcionka wybrana w klipie (parametr fontFamily) podmienia domyślne rodziny FONT/SERIF na czas rysowania klipu.
let FONT_OVERRIDE = '';
const quoteFamily = f => /^[\w-]+$/.test(f) && !/^\d/.test(f) ? f : `"${String(f).replace(/["\\]/g, '')}"`;
/** Rysuje fn() z podmienioną czcionką (pusta = domyślna). Zwraca wynik fn. */
export function withFont(family, fn) {
  const prev = FONT_OVERRIDE; FONT_OVERRIDE = family ? quoteFamily(family) : '';
  try { return fn(); } finally { FONT_OVERRIDE = prev; }
}
export const font = (weight, size, family = FONT) => `${weight} ${Math.max(1, size).toFixed(2)}px ${FONT_OVERRIDE && (family === FONT || family === SERIF) ? `${FONT_OVERRIDE}, ${family}` : family}`;
/** Łamanie tekstu na linie o maks. szerokości (respektuje \n). */
export function wrapText(ctx, text, maxWidth) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = line + ' ' + words[i];
      if (ctx.measureText(test).width <= maxWidth) line = test; else { out.push(line); line = words[i]; }
    }
    out.push(line);
  }
  return out;
}
/** Ucina tekst wielokropkiem do szerokości. */
export function ellipsize(ctx, text, maxWidth) {
  text = String(text ?? '');
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, m) + '…').width <= maxWidth) lo = m; else hi = m - 1; }
  return text.slice(0, lo).trimEnd() + '…';
}
/** Dopasowuje rozmiar czcionki tak, by tekst zmieścił się w maxWidth (zwraca rozmiar). */
export function fitFont(ctx, text, weight, size, maxWidth, family = FONT, minSize = 8) {
  ctx.font = font(weight, size, family);
  const wdt = ctx.measureText(text).width;
  if (wdt <= maxWidth) return size;
  return Math.max(minSize, size * maxWidth / wdt);
}

// ───────────────────────── liczby po polsku ─────────────────────────
const NBSP = '\u00a0';
/** "1 234 567,89" – separator tysięcy spacją, przecinek dziesiętny. */
export function formatFull(n, decimals = 0) {
  const neg = n < 0; n = Math.abs(n);
  const fixed = n.toFixed(Math.max(0, decimals | 0));
  let [int, frac] = fixed.split('.');
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return (neg ? '−' : '') + int + (frac ? ',' + frac : '');
}
/** Skrót: "1,2 tys.", "3,4 mln", "1,1 mld". Poniżej 1000 – liczba pełna. */
export function formatShort(n, decimals = 1) {
  const a = Math.abs(n);
  const units = [[1e9, 'mld'], [1e6, 'mln'], [1e3, 'tys.']];
  for (const [v, u] of units) {
    if (a >= v) {
      let s = (n / v).toFixed(decimals);
      if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
      return s.replace('.', ',') + NBSP + u;
    }
  }
  return formatFull(Math.round(n));
}
export function formatNumber(n, { mode = 'full', decimals = 0 } = {}) {
  return mode === 'short' ? formatShort(n, decimals || 1) : formatFull(n, decimals);
}
/** Dzielnik i jednostka dla formatu skróconego (z wartości końcowej). */
export function shortUnit(n) {
  const a = Math.abs(n);
  if (a >= 1e9) return [1e9, 'mld']; if (a >= 1e6) return [1e6, 'mln']; if (a >= 1e3) return [1e3, 'tys.'];
  return [1, ''];
}
/** Czas "m:ss". */
export function formatTime(s) { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0'); }

// ───────────────────────── ikony wektorowe (własne kształty) ─────────────────────────
// Każda ikona rysowana wokół środka (cx, cy) w polu o boku `s`.

/** Dzwonek; `fill` 0..1 – stopień wypełnienia, `rot` – wychylenie (rad). */
export function drawBell(ctx, cx, cy, s, { color = '#fff', fill = 0, rot = 0, lineWidth } = {}) {
  ctx.save();
  ctx.translate(cx, cy - s * 0.42); ctx.rotate(rot); ctx.translate(0, s * 0.42);
  const lw = lineWidth ?? s * 0.09;
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(-s * 0.36, s * 0.22);
    ctx.lineTo(-s * 0.3, s * 0.12);
    ctx.bezierCurveTo(-s * 0.3, -s * 0.05, -s * 0.3, -s * 0.33, 0, -s * 0.33);
    ctx.bezierCurveTo(s * 0.3, -s * 0.33, s * 0.3, -s * 0.05, s * 0.3, s * 0.12);
    ctx.lineTo(s * 0.36, s * 0.22);
    ctx.closePath();
  };
  path();
  if (fill > 0) { ctx.globalAlpha = fill; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1; }
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = lw; ctx.strokeStyle = color; ctx.stroke();
  // uchwyt
  ctx.beginPath(); ctx.moveTo(0, -s * 0.33); ctx.lineTo(0, -s * 0.4); ctx.stroke();
  // serce (klapka) – kołysze się mocniej
  ctx.save(); ctx.translate(0, s * 0.22); ctx.rotate(-rot * 0.8);
  ctx.beginPath(); ctx.arc(0, s * 0.08, s * 0.085, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  ctx.restore();
  ctx.restore();
}
/** Kciuk w górę (własny, prosty kształt). */
export function drawThumb(ctx, cx, cy, s, { color = '#fff', fill = 0, lineWidth } = {}) {
  ctx.save(); ctx.translate(cx, cy);
  const lw = lineWidth ?? s * 0.08;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = lw; ctx.strokeStyle = color; ctx.fillStyle = color;
  // mankiet
  roundRect(ctx, -s * 0.4, -s * 0.06, s * 0.18, s * 0.44, s * 0.04);
  if (fill > 0) { ctx.globalAlpha = fill; ctx.fill(); ctx.globalAlpha = 1; } ctx.stroke();
  // dłoń
  ctx.beginPath();
  ctx.moveTo(-s * 0.14, -s * 0.06);
  ctx.lineTo(s * 0.02, -s * 0.36);
  ctx.quadraticCurveTo(s * 0.1, -s * 0.44, s * 0.14, -s * 0.32);
  ctx.lineTo(s * 0.08, -s * 0.1);
  ctx.lineTo(s * 0.3, -s * 0.1);
  ctx.quadraticCurveTo(s * 0.42, -s * 0.09, s * 0.39, s * 0.04);
  ctx.lineTo(s * 0.32, s * 0.3);
  ctx.quadraticCurveTo(s * 0.29, s * 0.38, s * 0.2, s * 0.38);
  ctx.lineTo(-s * 0.14, s * 0.38);
  ctx.closePath();
  if (fill > 0) { ctx.globalAlpha = fill; ctx.fill(); ctx.globalAlpha = 1; } ctx.stroke();
  ctx.restore();
}
/** Trójkąt „odtwórz” z zaokrąglonymi rogami. */
export function drawPlay(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.translate(cx + s * 0.06, cy);
  ctx.beginPath(); ctx.moveTo(-s * 0.28, -s * 0.34); ctx.lineTo(s * 0.36, 0); ctx.lineTo(-s * 0.28, s * 0.34); ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = s * 0.12; ctx.strokeStyle = color; ctx.fillStyle = color; ctx.stroke(); ctx.fill();
  ctx.restore();
}
export function drawPause(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.fillStyle = color;
  roundRect(ctx, cx - s * 0.3, cy - s * 0.34, s * 0.2, s * 0.68, s * 0.05); ctx.fill();
  roundRect(ctx, cx + s * 0.1, cy - s * 0.34, s * 0.2, s * 0.68, s * 0.05); ctx.fill();
  ctx.restore();
}
/** Kursor-strzałka; czubek w (x, y). `press` 0..1 – wciśnięcie (lekko zmniejsza). */
export function drawCursor(ctx, x, y, s, { press = 0, color = '#ffffff', outline = '#111318' } = {}) {
  ctx.save(); ctx.translate(x, y); const k = 1 - press * 0.12; ctx.scale(k, k);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(0, s * 0.78); ctx.lineTo(s * 0.2, s * 0.6); ctx.lineTo(s * 0.34, s * 0.9);
  ctx.lineTo(s * 0.46, s * 0.85); ctx.lineTo(s * 0.32, s * 0.56); ctx.lineTo(s * 0.58, s * 0.56); ctx.closePath();
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = s * 0.25; ctx.shadowOffsetY = s * 0.08;
  ctx.fillStyle = color; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineJoin = 'round'; ctx.lineWidth = s * 0.06; ctx.strokeStyle = outline; ctx.stroke();
  ctx.restore();
}
/** Ptaszek; `p` 0..1 – postęp rysowania. */
export function drawCheck(ctx, cx, cy, s, { color = '#fff', p = 1, lineWidth } = {}) {
  if (p <= 0) return;
  ctx.save(); ctx.translate(cx, cy);
  const pts = [[-s * 0.32, s * 0.02], [-s * 0.1, s * 0.24], [s * 0.34, -s * 0.22]];
  const l1 = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), l2 = Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]);
  const L = (l1 + l2) * clamp(p);
  ctx.beginPath(); ctx.moveTo(...pts[0]);
  if (L <= l1) ctx.lineTo(lerp(pts[0][0], pts[1][0], L / l1), lerp(pts[0][1], pts[1][1], L / l1));
  else { ctx.lineTo(...pts[1]); const k = (L - l1) / l2; ctx.lineTo(lerp(pts[1][0], pts[2][0], k), lerp(pts[1][1], pts[2][1], k)); }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = lineWidth ?? s * 0.14; ctx.strokeStyle = color; ctx.stroke();
  ctx.restore();
}
/** Prosta strzałka od (x1,y1) do (x2,y2); `p` – postęp rysowania. */
export function drawArrow(ctx, x1, y1, x2, y2, { color = '#fff', width = 6, head = 22, p = 1 } = {}) {
  if (p <= 0) return;
  const ex = lerp(x1, x2, p), ey = lerp(y1, y2, p), a = Math.atan2(y2 - y1, x2 - x1);
  ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(ex - Math.cos(a) * head * 0.4, ey - Math.sin(a) * head * 0.4); ctx.stroke();
  arrowHead(ctx, ex, ey, a, head * Math.min(1, p * 3));
  ctx.restore();
}
export function arrowHead(ctx, x, y, a, size) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - Math.cos(a - 0.45) * size, y - Math.sin(a - 0.45) * size);
  ctx.quadraticCurveTo(x - Math.cos(a) * size * 0.7, y - Math.sin(a) * size * 0.7, x - Math.cos(a + 0.45) * size, y - Math.sin(a + 0.45) * size);
  ctx.closePath(); ctx.fill();
}
/** Krzywa strzałka (kwadratowa Béziera) rysowana stopniowo; zwraca kąt końcówki. */
export function drawCurvedArrow(ctx, x1, y1, cx, cy, x2, y2, { color = '#fff', width = 6, head = 24, p = 1, dash = null } = {}) {
  if (p <= 0) return;
  const N = 48, n = Math.max(1, Math.round(N * clamp(p)));
  const pt = k => [(1 - k) * (1 - k) * x1 + 2 * (1 - k) * k * cx + k * k * x2, (1 - k) * (1 - k) * y1 + 2 * (1 - k) * k * cy + k * k * y2];
  ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath(); ctx.moveTo(x1, y1);
  const end = clamp(p);
  for (let i = 1; i <= n; i++) { const [x, y] = pt((i / n) * end * 0.97); ctx.lineTo(x, y); }
  ctx.stroke(); ctx.setLineDash([]);
  const [ex, ey] = pt(end), [bx, by] = pt(Math.max(0, end - 0.04));
  arrowHead(ctx, ex, ey, Math.atan2(ey - by, ex - bx), head * Math.min(1, p * 2.5));
  ctx.restore();
}
/** Ikona użytkownika (głowa + ramiona). */
export function drawUser(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(cx, cy - s * 0.14, s * 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.3, s * 0.32, s * 0.22, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
  ctx.restore();
}
/** Gwiazdka (5 ramion). */
export function drawStar(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.beginPath();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? s * 0.2 : s * 0.46, a = -Math.PI / 2 + (i * Math.PI) / 5; ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  ctx.closePath(); ctx.fillStyle = color; ctx.lineJoin = 'round'; ctx.lineWidth = s * 0.06; ctx.strokeStyle = color; ctx.fill(); ctx.stroke(); ctx.restore();
}
/** Serce. */
export function drawHeart(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.translate(cx, cy + s * 0.04); ctx.beginPath();
  ctx.moveTo(0, s * 0.36);
  ctx.bezierCurveTo(-s * 0.55, 0, -s * 0.38, -s * 0.46, 0, -s * 0.2);
  ctx.bezierCurveTo(s * 0.38, -s * 0.46, s * 0.55, 0, 0, s * 0.36);
  ctx.fillStyle = color; ctx.fill(); ctx.restore();
}
/** Trend w górę (łamana ze strzałką). */
export function drawTrend(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = s * 0.1; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(-s * 0.38, s * 0.24); ctx.lineTo(-s * 0.1, -s * 0.04); ctx.lineTo(s * 0.06, s * 0.12); ctx.lineTo(s * 0.3, -s * 0.14); ctx.stroke();
  arrowHead(ctx, s * 0.4, -s * 0.25, -Math.PI / 4, s * 0.28);
  ctx.restore();
}
/** Udostępnij (zakrzywiona strzałka). */
export function drawShare(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = s * 0.09; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(-s * 0.34, s * 0.3); ctx.quadraticCurveTo(-s * 0.3, -s * 0.1, s * 0.16, -s * 0.1); ctx.stroke();
  arrowHead(ctx, s * 0.38, -s * 0.1, 0, s * 0.3);
  ctx.restore();
}
/** Żarówka (do „Ciekawostki”). */
export function drawBulb(ctx, cx, cy, s, color = '#fff') {
  ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = s * 0.08; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(0, -s * 0.1, s * 0.26, Math.PI * 0.8, Math.PI * 0.2, false);
  ctx.lineTo(s * 0.11, s * 0.2); ctx.lineTo(-s * 0.11, s * 0.2); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-s * 0.1, s * 0.3); ctx.lineTo(s * 0.1, s * 0.3); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-s * 0.06, s * 0.4); ctx.lineTo(s * 0.06, s * 0.4); ctx.stroke();
  ctx.restore();
}
/** Pinezka mapy (kropla); czubek w (x, y). */
export function drawPin(ctx, x, y, s, color = PALETTE.accent, inner = '#fff') {
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath(); ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-s * 0.08, -s * 0.22, -s * 0.38, -s * 0.42, -s * 0.38, -s * 0.66);
  ctx.arc(0, -s * 0.66, s * 0.38, Math.PI, 0);
  ctx.bezierCurveTo(s * 0.38, -s * 0.42, s * 0.08, -s * 0.22, 0, 0);
  ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  ctx.beginPath(); ctx.arc(0, -s * 0.66, s * 0.15, 0, Math.PI * 2); ctx.fillStyle = inner; ctx.fill();
  ctx.restore();
}
/** Abstrakcyjny znak kanału (bez liter) – „przysłona” z trzech łuków na gradiencie. */
export function drawGlyph(ctx, cx, cy, r, accent = PALETTE.accent, accent2 = PALETTE.accent3, t = 0) {
  ctx.save();
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, accent); g.addColorStop(1, accent2);
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  ctx.translate(cx, cy); ctx.rotate(t * 0.4);
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = r * 0.13; ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) { ctx.rotate((Math.PI * 2) / 3); ctx.beginPath(); ctx.arc(r * 0.18, 0, r * 0.38, -0.9, 1.5); ctx.stroke(); }
  ctx.beginPath(); ctx.arc(0, 0, r * 0.1, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
}
/** Okrągły avatar: obraz (cover) lub abstrakcyjny znak. */
export function drawAvatar(ctx, cx, cy, r, img, accent, accent2, t = 0) {
  if (img) {
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    if (!drawCover(ctx, img, cx - r, cy - r, r * 2, r * 2)) drawGlyph(ctx, cx, cy, r, accent, accent2, t);
    ctx.restore();
  } else drawGlyph(ctx, cx, cy, r, accent, accent2, t);
}
/** Wybuch cząsteczek (deterministyczny) – p 0..1. */
export function burst(ctx, cx, cy, radius, p, { count = 14, colors = [PALETTE.accent, PALETTE.accent2, PALETTE.accent3, PALETTE.warn], size = 8, seed = 3 } = {}) {
  if (p <= 0 || p >= 1) return;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand(i, seed) * 0.5;
    const d = radius * (0.55 + 0.6 * rand(i + 31, seed)) * ease.outCubic(p);
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    const sz = size * (0.6 + 0.7 * rand(i + 9, seed)) * (1 - p * 0.7);
    ctx.globalAlpha = 1 - ease.inQuad(p);
    ctx.fillStyle = colors[i % colors.length];
    if (i % 3 === 0) { ctx.save(); ctx.translate(x, y); ctx.rotate(a + p * 3); ctx.fillRect(-sz, -sz * 0.35, sz * 2, sz * 0.7); ctx.restore(); }
    else { ctx.beginPath(); ctx.arc(x, y, sz * 0.6, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}
/** Rozchodzący się pierścień (kliknięcie / puls). */
export function ripple(ctx, cx, cy, r, p, color = '#fff', width = 4) {
  if (p <= 0 || p >= 1) return;
  ctx.save(); ctx.globalAlpha = (1 - p) * 0.8; ctx.strokeStyle = color; ctx.lineWidth = width * (1 - p * 0.6);
  ctx.beginPath(); ctx.arc(cx, cy, r * ease.outCubic(p), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
}

/** Promienie „rozbłysku” (krótkie kreski rozchodzące się od środka) – p 0..1. */
export function sparkRays(ctx, cx, cy, r, p, { color = '#fff', count = 8, width = 4, rot = 0 } = {}) {
  if (p <= 0 || p >= 1) return;
  ctx.save(); ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineWidth = width * (1 - p * 0.5);
  ctx.globalAlpha *= 1 - ease.inQuad(p);
  const r0 = r * (0.35 + 0.65 * ease.outCubic(p)), r1 = r * (0.55 + 0.75 * ease.outQuart(p));
  for (let i = 0; i < count; i++) {
    const a = rot + (i / count) * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.stroke();
  }
  ctx.restore();
}
/** Okrągły avatar z inicjałem (kolor deterministyczny od nazwy) albo z obrazem. */
export function drawInitialAvatar(ctx, cx, cy, r, name, img = null) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (img) { ctx.clip(); if (drawCover(ctx, img, cx - r, cy - r, r * 2, r * 2)) { ctx.restore(); return; } }
  const s = String(name || '?');
  let hsh = 0; for (const ch of s) hsh = (hsh * 31 + ch.codePointAt(0)) >>> 0;
  const cols = ['#5b8def', '#3ec7b8', '#8b7cff', '#ff7a45', '#e05d8c', '#6bbf59', '#d9a441', '#4fa3c7'];
  const c0 = cols[hsh % cols.length];
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r); g.addColorStop(0, lighten(c0, 0.15)); g.addColorStop(1, darken(c0, 0.2));
  ctx.fillStyle = g; ctx.fill();
  const letter = (s.match(/\p{L}|\d/u) || ['?'])[0].toUpperCase();
  ctx.fillStyle = '#fff'; ctx.font = font(700, r * 1.05); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(letter, cx, cy + r * 0.06);
  ctx.restore();
}
/** Linie tekstu: łamanie do maxWidth i ucięcie do maxLines (ostatnia z wielokropkiem). */
export function clampLines(ctx, text, maxWidth, maxLines) {
  const all = wrapText(ctx, String(text ?? '').replace(/\s*\n\s*/g, ' '), maxWidth);
  if (all.length <= maxLines) return all.filter((l, i) => l || i === 0);
  const out = all.slice(0, maxLines);
  out[maxLines - 1] = ellipsize(ctx, out[maxLines - 1] + ' ' + all[maxLines], maxWidth);
  if (!out[maxLines - 1].endsWith('…')) out[maxLines - 1] = ellipsize(ctx, out[maxLines - 1] + '…', maxWidth);
  return out;
}
