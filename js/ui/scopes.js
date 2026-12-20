// Wektoroskopy strony Kolor: przebieg jasności (waveform), parada RGB, histogram i wektoroskop (Cb/Cr)
// – liczone z migawki podglądu. Tryb „Przebieg + wektor” pokazuje dwa odczyty obok siebie.
import { h } from './util.js';
import { icon } from './icons.js';
import { segmented } from './widgets.js';
import { onSnapshot } from './snapshot.js';
import { bus } from '../core/bus.js';

const MODES = [
  { value: 'wave', label: 'Przebieg', title: 'Przebieg jasności (luma) – rozkład jasności w poziomie kadru' },
  { value: 'parade', label: 'Parada', title: 'Osobny przebieg dla kanałów R, G i B – balans kolorów' },
  { value: 'hist', label: 'Histogram', title: 'Liczba pikseli dla każdego poziomu jasności' },
  { value: 'vector', label: 'Wektor', title: 'Wektoroskop – odcień (kąt) i nasycenie (odległość od środka). Linia = odcień skóry, kwadraty = 75% barw R, Mg, B, Cy, G, Yl' },
  { value: 'combo', label: 'Oba', title: 'Przebieg jasności i wektoroskop obok siebie' },
];
let vgain = +(localStorage.getItem('kadr.scope.vgain') || 1);
let mode = localStorage.getItem('kadr.scope') || 'wave';

export function renderScopes(el) {
  const cv = h('canvas.scope-cv');
  const stats = h('div.scope-stats');
  const seg = segmented({ value: mode, options: MODES, onChange: v => { mode = v; localStorage.setItem('kadr.scope', v); syncZoom(); if (last) draw(last); } });
  const zoomBtn = h('button.scope-zoom', { type: 'button', title: 'Wzmocnienie wektoroskopu (słabo nasycony obraz lepiej widać przy 2×)' }, vgain + '×');
  zoomBtn.addEventListener('click', () => { vgain = vgain === 1 ? 2 : vgain === 2 ? 4 : 1; localStorage.setItem('kadr.scope.vgain', vgain); zoomBtn.textContent = vgain + '×'; if (last) draw(last); });
  const syncZoom = () => { zoomBtn.hidden = !(mode === 'vector' || mode === 'combo'); root?.classList.toggle('vec', mode === 'vector'); };
  const root = h('div.scope',
    h('div.scope-head', icon('scope', 15), h('strong', 'Wektoroskopy'), h('span.scope-live', 'na żywo')),
    seg,
    h('div.scope-box', cv, zoomBtn, h('div.scope-empty', 'Ustaw głowicę na klipie wideo, aby zobaczyć odczyt.')),
    stats,
    h('p.scope-help', 'Wskazówka: biel nie powinna przekraczać 100, czerń schodzić poniżej 0. Wyrównane kanały w paradzie RGB = neutralna biel.'));
  el.replaceChildren(root);
  syncZoom();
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
    if (mode === 'vector') drawVector(g, d, 0, 0, W, H, dpr);
    else if (mode === 'combo') {
      const vs = Math.min(H, Math.round(W * 0.42));
      drawLumaArea(g, d, sw, sh, 0, 0, W - vs - Math.round(6 * dpr), H, dpr, 'wave');
      drawVector(g, d, W - vs, 0, vs, H, dpr);
    } else drawLumaArea(g, d, sw, sh, 0, 0, W, H, dpr, mode);
    const pct = v => Math.round(v / 2.55);
    stats.replaceChildren(
      stat('Średnio', pct(lsum / n)), stat('Min', pct(lmin)), stat('Maks', pct(lmax)),
      stat('Przepalone', (clipHi / n * 100).toFixed(1) + '%', clipHi / n > 0.02 ? 'warn' : ''),
      stat('Zgniecione', (clipLo / n * 100).toFixed(1) + '%', clipLo / n > 0.05 ? 'warn' : ''));
  }
}
// Przebieg / parada / histogram w prostokącie (x, y, w, h) z podziałką 0–100.
function drawLumaArea(g, d, sw, sh, x, y, w, hgt, dpr, m) {
  const padL = Math.round(26 * dpr), padT = Math.round(8 * dpr), padB = Math.round(8 * dpr);
  const x0 = x + padL, y0 = y + padT, pw = w - padL - Math.round(6 * dpr), ph = hgt - padT - padB;
  if (pw < 10 || ph < 10) return;
  if (m === 'hist') drawHist(g, d, x0, y0, pw, ph);
  else drawWave(g, d, sw, sh, x0, y0, pw, ph, m === 'parade');
  g.font = `${Math.round(9.5 * dpr)}px ${getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace'}`;
  if (m !== 'hist') {
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const v of [0, 25, 50, 75, 100]) {
      const yy = y0 + ph - v / 100 * ph;
      g.fillStyle = v === 0 || v === 100 ? 'rgba(255,122,69,.35)' : 'rgba(255,255,255,.08)';
      g.fillRect(x0, Math.round(yy), pw, Math.max(1, Math.round(dpr)));
      g.fillStyle = 'rgba(167,173,186,.7)'; g.fillText(String(v), x0 - 5 * dpr, yy);
    }
  } else {
    g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = 'rgba(167,173,186,.7)';
    for (const v of [0, 50, 100]) g.fillText(String(v), x0 + v / 100 * pw, y0 + ph - 12 * dpr);
  }
}

// BT.709: Cb = (B − Y)/1,8556, Cr = (R − Y)/1,5748, oba w zakresie −0,5…0,5.
const cbcr = (r, gg, b) => { const y = 0.2126 * r + 0.7152 * gg + 0.0722 * b; return [(b - y) / 1.8556, (r - y) / 1.5748]; };
const TARGETS = [['R', [1, 0, 0]], ['Mg', [1, 0, 1]], ['B', [0, 0, 1]], ['Cy', [0, 1, 1]], ['G', [0, 1, 0]], ['Yl', [1, 1, 0]]];

// Wektoroskop w kwadracie wpisanym w (x, y, w, h). Ślad barwiony kolorem pikseli, jasność ~ log(liczby).
function drawVector(g, d, x, y, w, hgt, dpr) {
  const S = Math.max(40, Math.min(w, hgt) - Math.round(8 * dpr));
  const cx = x + w / 2, cy = y + hgt / 2, R = S / 2;
  const N = Math.min(256, Math.round(S)); // rozdzielczość akumulatora
  const cnt = new Uint32Array(N * N), cr_ = new Float32Array(N * N), cg_ = new Float32Array(N * N), cb_ = new Float32Array(N * N);
  const k = vgain * (N - 1); // 0,5 Cb/Cr = krawędź koła przy 1×
  const step = d.length > 4 * 400000 ? 8 : 4; // duże migawki – co drugi piksel
  for (let i = 0; i < d.length; i += step) {
    if (!d[i + 3]) continue;
    const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255;
    const [u, v] = cbcr(r, gg, b);
    const px = Math.round((N - 1) / 2 + u * k), py = Math.round((N - 1) / 2 - v * k);
    if (px < 0 || py < 0 || px >= N || py >= N) continue;
    const o = py * N + px; cnt[o]++; cr_[o] += d[i]; cg_[o] += d[i + 1]; cb_[o] += d[i + 2];
  }
  let max = 1; for (let i = 0; i < cnt.length; i++) if (cnt[i] > max) max = cnt[i];
  const img = new ImageData(N, N), o8 = img.data, lmax = Math.log1p(max);
  for (let i = 0; i < cnt.length; i++) {
    const c = cnt[i]; if (!c) continue;
    const a = 0.35 + 0.65 * Math.log1p(c) / lmax;
    // kolor piksela, rozjaśniony (żeby ciemne odcienie też były widoczne)
    let r = cr_[i] / c, gg = cg_[i] / c, b = cb_[i] / c; const m = Math.max(r, gg, b, 1), boost = 230 / m;
    o8[i * 4] = Math.min(255, r * boost * 0.7 + 70); o8[i * 4 + 1] = Math.min(255, gg * boost * 0.7 + 70); o8[i * 4 + 2] = Math.min(255, b * boost * 0.7 + 70);
    o8[i * 4 + 3] = Math.round(a * 255);
  }
  // siatka
  g.save();
  g.fillStyle = 'rgba(255,255,255,.025)'; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = Math.max(1, dpr);
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(cx, cy, R * 0.5, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,255,255,.06)'; g.stroke();
  g.strokeStyle = 'rgba(255,255,255,.08)';
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  // linia odcienia skóry (~123° od osi B−Y)
  const sk = 123 * Math.PI / 180;
  g.strokeStyle = 'rgba(255,196,150,.45)'; g.setLineDash([4 * dpr, 3 * dpr]);
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(sk) * R, cy - Math.sin(sk) * R); g.stroke(); g.setLineDash([]);
  // ślad
  const tmp = new OffscreenCanvas(N, N); tmp.getContext('2d').putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true; g.globalCompositeOperation = 'lighter';
  g.drawImage(tmp, cx - R, cy - R, 2 * R, 2 * R);
  g.globalCompositeOperation = 'source-over';
  // cele 75% (przy wzmocnieniu > 1 mogą wypaść poza koło – wtedy ich nie rysujemy)
  g.font = `600 ${Math.round(9 * dpr)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const bs = Math.max(5, Math.round(7 * dpr));
  for (const [lab, rgb] of TARGETS) {
    const [u, v] = cbcr(rgb[0] * 0.75, rgb[1] * 0.75, rgb[2] * 0.75);
    const tx = cx + u * 2 * R * vgain, ty = cy - v * 2 * R * vgain;
    if (Math.hypot(tx - cx, ty - cy) > R * 1.02) continue;
    const col = `rgb(${rgb.map(c => 90 + c * 165).join(',')})`;
    g.strokeStyle = col; g.globalAlpha = 0.8; g.strokeRect(tx - bs / 2, ty - bs / 2, bs, bs);
    g.fillStyle = col; g.globalAlpha = 0.75;
    const lx = cx + (tx - cx) * 1.0 + Math.sign(tx - cx || 1) * bs * 1.3, ly = ty + Math.sign(ty - cy || 1) * bs * 1.1;
    g.fillText(lab, lx, ly); g.globalAlpha = 1;
  }
  g.restore();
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
