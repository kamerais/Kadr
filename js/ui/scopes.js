// Wektoroskopy strony Kolor: przebieg jasności (waveform), parada RGB i histogram – liczone z migawki podglądu.
import { h } from './util.js';
import { icon } from './icons.js';
import { segmented } from './widgets.js';
import { onSnapshot } from './snapshot.js';
import { bus } from '../core/bus.js';

const MODES = [
  { value: 'wave', label: 'Przebieg', title: 'Przebieg jasności (luma) – rozkład jasności w poziomie kadru' },
  { value: 'parade', label: 'Parada RGB', title: 'Osobny przebieg dla kanałów R, G i B – balans kolorów' },
  { value: 'hist', label: 'Histogram', title: 'Liczba pikseli dla każdego poziomu jasności' },
];
let mode = localStorage.getItem('kadr.scope') || 'wave';

export function renderScopes(el) {
  const cv = h('canvas.scope-cv');
  const stats = h('div.scope-stats');
  const seg = segmented({ value: mode, options: MODES, onChange: v => { mode = v; localStorage.setItem('kadr.scope', v); if (last) draw(last); } });
  const root = h('div.scope',
    h('div.scope-head', icon('scope', 15), h('strong', 'Wektoroskopy'), h('span.scope-live', 'na żywo')),
    seg,
    h('div.scope-box', cv, h('div.scope-empty', 'Ustaw głowicę na klipie wideo, aby zobaczyć odczyt.')),
    stats,
    h('p.scope-help', 'Wskazówka: biel nie powinna przekraczać 100, czerń schodzić poniżej 0. Wyrównane kanały w paradzie RGB = neutralna biel.'));
  el.replaceChildren(root);
  let last = null, pending = false;
  const unsub = onSnapshot(src => {
    if (!root.isConnected) { unsub(); return; }
    last = src;
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; if (root.isConnected && last) draw(last); });
  });
  bus.emit('render:request');

  function draw(src) {
    const sw = src.width, sh = src.height;
    const d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
    const dpr = devicePixelRatio || 1;
    const W = Math.max(50, Math.round(cv.clientWidth * dpr)), H = Math.max(50, Math.round(cv.clientHeight * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.fillStyle = '#08090b'; g.fillRect(0, 0, W, H);
    let lsum = 0, lmin = 255, lmax = 0, clipHi = 0, clipLo = 0;
    const n = sw * sh;
    for (let i = 0; i < d.length; i += 4) {
      const y = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
      lsum += y; if (y < lmin) lmin = y; if (y > lmax) lmax = y; if (y >= 250) clipHi++; if (y <= 4) clipLo++;
    }
    root.classList.toggle('blank', lmax < 6);
    const padL = Math.round(26 * dpr), padT = Math.round(8 * dpr), padB = Math.round(8 * dpr);
    const pw = W - padL - Math.round(6 * dpr), ph = H - padT - padB;
    if (mode === 'hist') drawHist(g, d, padL, padT, pw, ph);
    else drawWave(g, d, sw, sh, padL, padT, pw, ph, mode === 'parade');
    // podziałka 0–100
    g.font = `${Math.round(9.5 * dpr)}px ${getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace'}`;
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const v of [0, 25, 50, 75, 100]) {
      const y = mode === 'hist' ? null : padT + ph - v / 100 * ph;
      if (y == null) continue;
      g.fillStyle = v === 0 || v === 100 ? 'rgba(255,122,69,.35)' : 'rgba(255,255,255,.08)';
      g.fillRect(padL, Math.round(y), pw, Math.max(1, Math.round(dpr)));
      g.fillStyle = 'rgba(167,173,186,.7)'; g.fillText(String(v), padL - 5 * dpr, y);
    }
    if (mode === 'hist') {
      g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = 'rgba(167,173,186,.7)';
      for (const v of [0, 50, 100]) g.fillText(String(v), padL + v / 100 * pw, padT + ph - 12 * dpr);
    }
    const pct = v => Math.round(v / 2.55);
    stats.replaceChildren(
      stat('Średnio', pct(lsum / n)), stat('Min', pct(lmin)), stat('Maks', pct(lmax)),
      stat('Przepalone', (clipHi / n * 100).toFixed(1) + '%', clipHi / n > 0.02 ? 'warn' : ''),
      stat('Zgniecione', (clipLo / n * 100).toFixed(1) + '%', clipLo / n > 0.05 ? 'warn' : ''));
  }
}
const stat = (k, v, cls = '') => h('div.scope-stat', { class: cls || null }, h('span', k), h('strong', String(v)));

function drawWave(g, d, sw, sh, x0, y0, pw, ph, parade) {
  const cols = parade ? Math.floor(pw / 3) : pw;
  const rows = Math.min(ph, 256);
  const chans = parade ? 3 : 1;
  const acc = new Uint32Array(chans * cols * rows);
  const sx = cols / sw;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = (y * sw + x) * 4, cx = Math.min(cols - 1, Math.floor(x * sx));
    if (parade) for (let c = 0; c < 3; c++) acc[(c * rows + Math.round(d[i + c] / 255 * (rows - 1))) * cols + cx]++;
    else { const l = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722; acc[Math.round(l / 255 * (rows - 1)) * cols + cx]++; }
  }
  const per = sh / rows * 0.9 + 1; // normalizacja jasności śladu
  const img = g.createImageData(cols * chans, rows);
  const tint = parade ? [[255, 92, 92], [92, 230, 140], [96, 150, 255]] : [[255, 214, 190]];
  for (let c = 0; c < chans; c++) for (let r = 0; r < rows; r++) for (let x = 0; x < cols; x++) {
    const v = acc[(c * rows + r) * cols + x];
    if (!v) continue;
    const a = Math.min(1, Math.log1p(v) / Math.log1p(per * 2.2));
    const o = ((rows - 1 - r) * cols * chans + c * cols + x) * 4;
    img.data[o] = tint[c][0]; img.data[o + 1] = tint[c][1]; img.data[o + 2] = tint[c][2]; img.data[o + 3] = Math.round(40 + a * 215);
  }
  const tmp = new OffscreenCanvas(cols * chans, rows);
  tmp.getContext('2d').putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(tmp, x0, y0, parade ? cols * 3 : pw, ph);
  if (parade) { g.fillStyle = 'rgba(255,255,255,.06)'; for (let c = 1; c < 3; c++) g.fillRect(x0 + c * cols, y0, 1, ph); }
}

function drawHist(g, d, x0, y0, pw, ph) {
  const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < d.length; i += 4) { bins[0][d[i]]++; bins[1][d[i + 1]]++; bins[2][d[i + 2]]++; }
  let max = 1; for (const b of bins) for (let i = 2; i < 254; i++) max = Math.max(max, b[i]);
  const cols = ['rgba(255,92,92,.55)', 'rgba(92,230,140,.55)', 'rgba(96,150,255,.55)'];
  g.globalCompositeOperation = 'lighter';
  bins.forEach((b, c) => {
    g.beginPath(); g.moveTo(x0, y0 + ph);
    for (let i = 0; i < 256; i++) g.lineTo(x0 + i / 255 * pw, y0 + ph - Math.min(1, Math.sqrt(b[i] / max)) * ph);
    g.lineTo(x0 + pw, y0 + ph); g.closePath(); g.fillStyle = cols[c]; g.fill();
  });
  g.globalCompositeOperation = 'source-over';
}
