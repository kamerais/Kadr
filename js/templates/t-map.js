// Kadr – animowana mapa podróży (vlogi): linia „leci” z A do B (opcjonalnie przez przystanki),
// kamera odjeżdża i dojeżdża, pojazd na czubku linii, licznik kilometrów, pinezka w celu.
// Mapa wektorowa z Natural Earth (domena publiczna), rysowana lokalnie – bez kafelków, serwera i klucza API.
import { clamp, lerp, seg, ease, spring, rgba, mixColor, unit, isVertical, roundRect, font, drawPin, ripple } from './anim.js';
import { bus } from '../core/bus.js';
import { loadGeo, onGeoReady, geoReady, placeLabel, worldData, resolvePlace, countryAt, citiesIn, distanceKm, mercX, mercY, unmercY, SCALE } from '../map/geo.js';

const STYLES = {
  papier: { label: 'Papier (vintage)', ocean: '#bcd5d1', ocean2: '#a9c7c3', land: '#f2e7cd', hl: '#ead39f', border: '#c3ad86', coast: '#9fb9b4', grid: 'rgba(90,70,40,.10)', text: '#3b2f22', pill: '#fffaf0', city: '#7d6a50', line: '#c2462e', vignette: 'rgba(80,50,20,.35)', glow: 0 },
  noc: { label: 'Noc', ocean: '#0c1320', ocean2: '#09101b', land: '#1c2636', hl: '#2b3a52', border: '#34445d', coast: '#22324a', grid: 'rgba(120,160,220,.07)', text: '#eef2f8', pill: '#151c29', city: '#8a9ab3', line: '#ff7a45', vignette: 'rgba(0,0,0,.55)', glow: 1 },
  jasny: { label: 'Jasny', ocean: '#d8e6f3', ocean2: '#cfdeee', land: '#ffffff', hl: '#ffe9d9', border: '#cdd7e3', coast: '#b8cadf', grid: 'rgba(40,70,110,.06)', text: '#1b2230', pill: '#ffffff', city: '#7a8698', line: '#ff5a2a', vignette: 'rgba(30,50,80,.18)', glow: 0 },
};
const VEHICLES = { samolot: 'Samolot', samochod: 'Samochód', pociag: 'Pociąg', statek: 'Statek', pieszo: 'Pieszo / rower', brak: 'Bez pojazdu' };

// ───────── trasa (pamięć podręczna wg tekstów miejsc) ─────────
const routeCache = new Map();
onGeoReady(() => { routeCache.clear(); bus.emit('render:request'); });
function buildRoute(p) {
  const names = [p.from, ...String(p.via || '').split('\n'), p.to].map(s => String(s || '').trim()).filter(Boolean);
  const key = names.join('|') + '|' + p.vehicle + '|' + (geoReady() ? 1 : 0);
  if (routeCache.has(key)) return routeCache.get(key);
  const pts = [], missing = [];
  for (const n of names) { const r = resolvePlace(n); if (r) pts.push({ ...r, label: placeLabel(r.label) }); else missing.push(placeLabel(n)); }
  let route = null;
  if (pts.length >= 2) {
    // ciągłe długości geograficzne (trasa przez 180° nie skacze przez całą mapę)
    for (let i = 1; i < pts.length; i++) { let lon = pts[i].lon; while (lon - pts[i - 1].lon > 180) lon -= 360; while (lon - pts[i - 1].lon < -180) lon += 360; pts[i] = { ...pts[i], lon }; }
    const M = pts.map(q => ({ x: mercX(q.lon), y: mercY(q.lat) }));
    const curv = p.vehicle === 'samolot' ? 0.22 : p.vehicle === 'statek' ? 0.12 : 0.07;
    const poly = [], legEnd = [];
    let km = 0; const legKm = [];
    for (let i = 0; i < M.length - 1; i++) {
      const a = M[i], b = M[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-9;
      let nx = -dy / d, ny = dx / d; if (ny > 0) { nx = -nx; ny = -ny; } // łuk wygięty ku górze ekranu
      const c = { x: (a.x + b.x) / 2 + nx * d * curv, y: (a.y + b.y) / 2 + ny * d * curv };
      const N = 64;
      for (let k = i ? 1 : 0; k <= N; k++) {
        const u = k / N, iu = 1 - u;
        poly.push({ x: iu * iu * a.x + 2 * iu * u * c.x + u * u * b.x, y: iu * iu * a.y + 2 * iu * u * c.y + u * u * b.y });
      }
      legEnd.push(poly.length - 1);
      const dk = distanceKm(pts[i], pts[i + 1]); km += dk; legKm.push(dk);
    }
    const cum = [0];
    for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y));
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const q of poly) { bb[0] = Math.min(bb[0], q.x); bb[1] = Math.min(bb[1], q.y); bb[2] = Math.max(bb[2], q.x); bb[3] = Math.max(bb[3], q.y); }
    const hl = new Set();
    if (geoReady()) for (const q of pts) { const c = countryAt(((q.lon + 540) % 360) - 180, q.lat); if (c) hl.add(c); }
    route = { pts, M, poly, cum, total: cum[cum.length - 1], legEnd, km, legKm, bb, hl, names };
  }
  const out = { route, missing };
  routeCache.set(key, out);
  if (routeCache.size > 40) routeCache.delete(routeCache.keys().next().value);
  return out;
}
function pointAt(route, frac) {
  const L = route.total * clamp(frac), c = route.cum;
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] < L) lo = m; else hi = m; }
  const a = route.poly[lo], b = route.poly[hi], k = (L - c[lo]) / ((c[hi] - c[lo]) || 1);
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), ang: Math.atan2(b.y - a.y, b.x - a.x), idx: lo };
}

// ───────── pojazdy (oś +x = kierunek jazdy) ─────────
function drawVehicle(ctx, kind, x, y, ang, s, color, st) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = s * 0.25; ctx.shadowOffsetY = s * 0.12;
  ctx.fillStyle = color; ctx.strokeStyle = st.pill; ctx.lineWidth = s * 0.06; ctx.lineJoin = 'round';
  const P = pts => { ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px * s, py * s) : ctx.moveTo(px * s, py * s)); ctx.closePath(); };
  if (kind === 'samolot') {
    const half = [[0.62, 0], [0.5, 0.06], [0.1, 0.07], [-0.12, 0.5], [-0.24, 0.5], [-0.12, 0.08], [-0.42, 0.06], [-0.52, 0.22], [-0.6, 0.22], [-0.56, 0]];
    P([...half, ...half.slice(1, -1).reverse().map(([a, b]) => [a, -b])]); ctx.stroke(); ctx.fill();
  } else if (kind === 'samochod') {
    roundRect(ctx, -0.5 * s, -0.24 * s, s, 0.48 * s, 0.14 * s); ctx.stroke(); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.fillStyle = rgba('#000000', 0.35);
    roundRect(ctx, 0.08 * s, -0.18 * s, 0.2 * s, 0.36 * s, 0.05 * s); ctx.fill();
    roundRect(ctx, -0.36 * s, -0.17 * s, 0.14 * s, 0.34 * s, 0.05 * s); ctx.fill();
  } else if (kind === 'pociag') {
    roundRect(ctx, -0.62 * s, -0.17 * s, 1.24 * s, 0.34 * s, 0.17 * s); ctx.stroke(); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.fillStyle = rgba('#ffffff', 0.75);
    for (let i = 0; i < 4; i++) ctx.fillRect((-0.46 + i * 0.24) * s, -0.06 * s, 0.14 * s, 0.12 * s);
  } else if (kind === 'statek') {
    P([[0.6, 0], [0.3, 0.22], [-0.52, 0.22], [-0.52, -0.22], [0.3, -0.22]]); ctx.stroke(); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.fillStyle = rgba('#ffffff', 0.7);
    roundRect(ctx, -0.32 * s, -0.11 * s, 0.4 * s, 0.22 * s, 0.05 * s); ctx.fill();
  } else if (kind === 'pieszo') {
    ctx.beginPath(); ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
  }
  ctx.restore();
}

function pill(ctx, text, x, y, size, st, accent, k, { anchor = 'bottom', bold = 800 } = {}) {
  if (k <= 0.001 || !text) return;
  ctx.save();
  ctx.font = font(bold, size); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const tw = ctx.measureText(text).width, padX = size * 0.6, hh = size * 1.75, ww = tw + padX * 2 + size * 0.5;
  const yy = anchor === 'bottom' ? y - hh - size * 0.9 : y + size * 0.9;
  ctx.translate(x, anchor === 'bottom' ? y : y); ctx.scale(lerp(0.6, 1, k), lerp(0.6, 1, k)); ctx.translate(-x, -y);
  ctx.globalAlpha *= clamp(k * 1.6);
  ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = size * 0.6; ctx.shadowOffsetY = size * 0.2;
  roundRect(ctx, x - ww / 2, yy, ww, hh, hh / 2); ctx.fillStyle = st.pill; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x - ww / 2 + padX + size * 0.12, yy + hh / 2, size * 0.24, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = st.text; ctx.fillText(text, x - ww / 2 + padX + size * 0.55, yy + hh / 2 + size * 0.04);
  ctx.restore();
}

const fmtKm = km => (km >= 100 ? Math.round(km) : Math.round(km * 10) / 10).toLocaleString('pl-PL') + ' km';

function drawLoading(ctx, w, h, U, st, text) {
  const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, st.ocean); g.addColorStop(1, st.ocean2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = st.grid; ctx.lineWidth = 2 * U;
  for (let i = 1; i < 12; i++) { ctx.beginPath(); ctx.moveTo(w * i / 12, 0); ctx.lineTo(w * i / 12, h); ctx.stroke(); }
  for (let i = 1; i < 7; i++) { ctx.beginPath(); ctx.moveTo(0, h * i / 7); ctx.lineTo(w, h * i / 7); ctx.stroke(); }
  ctx.fillStyle = st.text; ctx.font = font(600, 34 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2);
}

function drawMap(ctx, w, h, t, duration, p, st, U) {
  const accent = p.accent || st.line;
  const { route, missing } = buildRoute(p);
  if (!geoReady()) { drawLoading(ctx, w, h, U, st, 'Wczytywanie mapy…'); return; }
  if (!route) { drawLoading(ctx, w, h, U, st, missing.length ? `Nie znaleziono: ${missing.join(', ')}` : 'Wpisz skąd i dokąd'); return; }

  // ── oś czasu animacji
  const a = Math.min(1.1, duration * 0.16), b = Math.max(a + 0.5, duration - Math.max(1.3, duration * 0.24));
  const pRaw = seg(t, a, b), prog = ease.inOutCubic(pRaw);
  // ── kamera
  const [x0, y0, x1, y1] = route.bb;
  const aspect = w / h;
  const spanAll = Math.max(0.006, Math.max(x1 - x0, (y1 - y0) * aspect) * 1.45);
  const spanLocal = spanAll * 0.55;
  const cAll = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const s0 = route.M[0], s1 = route.M[route.M.length - 1];
  let cx, cy, span;
  if (t < a) { const k = ease.inOutCubic(seg(t, 0, a)); cx = lerp(s0.x, cAll.x, k); cy = lerp(s0.y, cAll.y, k); span = lerp(spanLocal, spanAll, k); }
  else if (t <= b) {
    const head = pointAt(route, prog), k = 0.22 * Math.sin(Math.PI * prog);
    cx = lerp(cAll.x, head.x, k); cy = lerp(cAll.y, head.y, k); span = spanAll * (1 - 0.05 * Math.sin(Math.PI * prog));
  } else { const k = ease.inOutCubic(seg(t, b, duration)); cx = lerp(cAll.x, s1.x, 0.45 * k); cy = lerp(cAll.y, s1.y, 0.45 * k); span = lerp(spanAll, spanAll * 0.78, k); }
  span = Math.min(span, 1.6);
  const sc = w / (span * SCALE);                       // px na jednostkę Path2D
  const ox = w / 2 - cx * SCALE * sc, oy = h / 2 - cy * SCALE * sc;
  const toS = q => ({ x: q.x * SCALE * sc + ox, y: q.y * SCALE * sc + oy });
  // widoczny prostokąt świata (jedn. Path2D)
  const vx0 = -ox / sc, vy0 = -oy / sc, vx1 = (w - ox) / sc, vy1 = (h - oy) / sc;

  // ── tło: ocean + siatka
  const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, st.ocean); g.addColorStop(1, st.ocean2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const W = worldData();
  for (let wrap = -1; wrap <= 1; wrap++) {
    const dx = wrap * SCALE;
    if (vx1 < dx || vx0 > dx + SCALE) continue;
    ctx.save();
    ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([sc, 0, 0, sc, ox + dx * sc, oy])));
    const lw = px => px * U / sc;
    // siatka co 10° / 5° / 1° zależnie od skali
    const degSpan = span * 360, step = degSpan > 120 ? 20 : degSpan > 40 ? 10 : degSpan > 12 ? 5 : degSpan > 4 ? 1 : 0.5;
    ctx.strokeStyle = st.grid; ctx.lineWidth = lw(1.5); ctx.beginPath();
    const lonA = Math.floor(((vx0 - dx) / SCALE * 360 - 180) / step) * step, lonB = (vx1 - dx) / SCALE * 360 - 180;
    for (let lon = lonA; lon <= lonB; lon += step) { const X = mercX(lon) * SCALE; ctx.moveTo(X, vy0); ctx.lineTo(X, vy1); }
    const latTop = unmercY(vy0 / SCALE), latBot = unmercY(vy1 / SCALE);
    for (let lat = Math.floor(latBot / step) * step; lat <= latTop; lat += step) { const Y = mercY(lat) * SCALE; ctx.moveTo(vx0 - dx, Y); ctx.lineTo(vx1 - dx, Y); }
    ctx.stroke();
    // ląd
    const vis = bb => bb[2] + dx >= vx0 && bb[0] + dx <= vx1 && bb[3] >= vy0 && bb[1] <= vy1;
    ctx.lineJoin = 'round';
    // linia brzegowa (miękka obwódka pod lądem)
    ctx.strokeStyle = st.coast; ctx.lineWidth = lw(5);
    for (const c of W.countries) if (vis(c.bb)) ctx.stroke(c.path);
    for (const c of W.countries) {
      if (!vis(c.bb)) continue;
      ctx.fillStyle = route.hl.has(c) ? mixColor(st.land, st.hl, p.highlight ? 1 : 0) : st.land;
      ctx.fill(c.path);
    }
    ctx.strokeStyle = st.border; ctx.lineWidth = lw(1.6);
    for (const c of W.countries) if (vis(c.bb)) ctx.stroke(c.path);
    ctx.fillStyle = st.ocean;
    for (const l of W.lakes) if (vis(l.bb)) ctx.fill(l.path);
    ctx.restore();
  }

  // ── miasta w tle (kontekst)
  if (p.cities) {
    const lonMin = (vx0 / SCALE) * 360 - 180, lonMax = (vx1 / SCALE) * 360 - 180;
    const near = citiesIn(lonMin, unmercY(vy1 / SCALE), lonMax, unmercY(vy0 / SCALE), 14)
      .filter(c => route.pts.every(q => Math.hypot(q.lat - c.lat, q.lon - c.lon) > span * 360 * 0.07));
    const cs = 22 * U;
    ctx.font = font(600, cs); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const taken = [];
    for (const c of near.slice(0, 10)) {
      const P = toS({ x: mercX(c.lon), y: mercY(c.lat) });
      const tw = ctx.measureText(c.pl).width;
      const box = [P.x - 8 * U, P.y - cs, P.x + tw + 16 * U, P.y + cs];
      if (taken.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
      taken.push(box);
      ctx.fillStyle = rgba(st.city, 0.9); ctx.beginPath(); ctx.arc(P.x, P.y, 4.5 * U, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(st.city, 0.85); ctx.fillText(c.pl, P.x + 10 * U, P.y);
    }
  }

  // ── trasa
  const S = route.poly.map(toS);
  const headFrac = t < a ? 0 : prog;
  const head = pointAt(route, headFrac);
  const hp = toS(head);
  const lineW = Math.max(4, 7 * U);
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // cała trasa – blady ślad
  if (p.ghost) {
    ctx.strokeStyle = rgba(accent, 0.28); ctx.lineWidth = lineW * 0.6; ctx.setLineDash([lineW * 1.2, lineW * 1.6]);
    ctx.beginPath(); S.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke();
  }
  // przebyta część
  if (headFrac > 0) {
    ctx.beginPath(); ctx.moveTo(S[0].x, S[0].y);
    for (let i = 1; i <= head.idx; i++) ctx.lineTo(S[i].x, S[i].y);
    ctx.lineTo(hp.x, hp.y);
    ctx.setLineDash(p.line === 'ciagla' ? [] : [lineW * 2.2, lineW * 1.5]);
    ctx.lineDashOffset = p.line === 'ciagla' ? 0 : -t * lineW * 4;
    if (st.glow) { ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 22 * U; ctx.strokeStyle = accent; ctx.lineWidth = lineW; ctx.stroke(); ctx.restore(); }
    ctx.strokeStyle = rgba('#ffffff', st.glow ? 0.0 : 0.85); ctx.lineWidth = lineW + 5 * U; if (!st.glow) ctx.stroke();
    ctx.strokeStyle = accent; ctx.lineWidth = lineW; ctx.stroke();
  }
  ctx.restore();

  // ── punkty trasy
  const nPts = route.M.length;
  const reachedAt = i => i === 0 ? 0 : route.cum[route.legEnd[i - 1]] / route.total; // ułamek trasy, przy którym punkt jest osiągnięty
  for (let i = 0; i < nPts; i++) {
    const P = toS(route.M[i]);
    const last = i === nPts - 1;
    if (last) continue;
    const arrive = i === 0 ? clamp(t / 0.35) : clamp((headFrac - reachedAt(i)) * 12);
    if (arrive <= 0) continue;
    const r = (i === 0 ? 13 : 10) * U * spring(arrive * 0.6, 220, 14);
    ctx.fillStyle = st.pill; ctx.beginPath(); ctx.arc(P.x, P.y, r + 4 * U, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(P.x, P.y, r, 0, Math.PI * 2); ctx.fill();
  }
  // pinezka w celu
  const end = toS(route.M[nPts - 1]);
  const arriveT = b - 0.05;
  if (t > arriveT) {
    const k = spring(t - arriveT, 200, 13);
    for (let i = 0; i < 2; i++) { const ph = (t - arriveT) * 0.9 - i * 0.45; if (ph > 0) { ctx.save(); ctx.translate(end.x, end.y); ctx.scale(1, 0.4); ripple(ctx, 0, 0, 120 * U, ph % 1, accent, 4 * U); ctx.restore(); } }
    ctx.save(); ctx.globalAlpha *= clamp(k * 3);
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 18 * U; ctx.shadowOffsetY = 8 * U;
    drawPin(ctx, end.x, end.y - (1 - k) * 160 * U, 96 * U, accent, '#fff');
    ctx.restore();
  }
  // pojazd
  if (p.vehicle !== 'brak' && headFrac > 0 && t < b + 0.25) {
    const lift = p.vehicle === 'samolot' ? 1 + 0.35 * Math.sin(Math.PI * headFrac) : 1;
    const fade = 1 - seg(t, b - 0.05, b + 0.25);
    ctx.save(); ctx.globalAlpha *= fade;
    drawVehicle(ctx, p.vehicle, hp.x, hp.y, head.ang, 64 * U * lift, accent, st);
    ctx.restore();
  } else if (p.vehicle === 'brak' && headFrac > 0 && headFrac < 1) {
    ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(hp.x, hp.y, 11 * U, 0, Math.PI * 2); ctx.fill();
  }

  // ── etykiety miejsc
  if (p.labels) {
    const ls = 30 * U;
    for (let i = 0; i < nPts; i++) {
      const P = toS(route.M[i]); const last = i === nPts - 1;
      const k = i === 0 ? spring(t - 0.15, 190, 16) : last ? spring(t - b - 0.1, 190, 16) : clamp((headFrac - reachedAt(i)) * 8);
      pill(ctx, route.pts[i].label, P.x, last ? P.y - 70 * U : P.y, last ? ls * 1.15 : ls, st, accent, k);
    }
  }

  // ── licznik odległości + tytuł
  const V = isVertical(w, h);
  const margin = (V ? 70 : 56) * U;
  if (p.distance) {
    const km = route.km * clamp(headFrac);
    const k = spring(t - a * 0.6, 180, 17);
    const label = fmtKm(t > b ? route.km : km);
    const fs = 40 * U;
    ctx.save(); ctx.globalAlpha *= clamp(k * 2);
    ctx.font = font(800, fs); const tw = ctx.measureText('0'.repeat(String(Math.round(route.km)).length + 1) + ' km').width;
    const bw = tw + 120 * U, bh = 84 * U, bx = margin, by = h - margin - bh - (V ? 220 * U : 0);
    ctx.translate(0, (1 - k) * 40 * U);
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 24 * U; ctx.shadowOffsetY = 8 * U;
    roundRect(ctx, bx, by, bw, bh, bh / 2); ctx.fillStyle = st.pill; ctx.fill(); ctx.shadowColor = 'transparent';
    ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(bx + bh / 2, by + bh / 2, bh * 0.34, 0, Math.PI * 2); ctx.fill();
    if (p.vehicle === 'samolot') drawVehicle(ctx, p.vehicle, bx + bh / 2, by + bh / 2, -Math.PI / 4, bh * 0.46, '#ffffff', { pill: accent });
    else { // znak trasy: dwa punkty połączone łukiem
      const cx0 = bx + bh / 2, cy0 = by + bh / 2, r = bh * 0.2;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * U; ctx.lineCap = 'round'; ctx.setLineDash([4 * U, 4 * U]);
      ctx.beginPath(); ctx.moveTo(cx0 - r, cy0 + r * 0.6); ctx.quadraticCurveTo(cx0, cy0 - r * 1.4, cx0 + r, cy0 + r * 0.6); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#fff'; for (const sx of [-1, 1]) { ctx.beginPath(); ctx.arc(cx0 + sx * r, cy0 + r * 0.6, 4.5 * U, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.fillStyle = st.text; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillText(label, bx + bh + 14 * U, by + bh / 2 + 2 * U);
    ctx.restore();
  }
  if (p.title) {
    const k = spring(t - 0.25, 170, 16);
    const fs = 54 * U;
    ctx.save(); ctx.globalAlpha *= clamp(k * 2); ctx.translate(0, (1 - k) * -30 * U);
    ctx.font = font(900, fs); ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    ctx.shadowColor = rgba(st.pill, 0.9); ctx.shadowBlur = 18 * U;
    ctx.fillStyle = st.text; ctx.fillText(p.title, margin, margin + (V ? 140 * U : 0));
    ctx.restore();
  }
  // winieta
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, st.vignette);
  ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
}

export const MAP_TEMPLATES = [{
  id: 'travel-map', name: 'Mapa podróży', category: 'Wskazanie', defaultDuration: 7,
  params: [
    { key: 'from', label: 'Skąd', type: 'place', default: 'Kraków' },
    { key: 'via', label: 'Przystanki (po jednym w linii, opcjonalnie)', type: 'textarea', default: '' },
    { key: 'to', label: 'Dokąd', type: 'place', default: 'Lizbona' },
    { key: 'vehicle', label: 'Pojazd', type: 'select', default: 'samolot', options: Object.entries(VEHICLES).map(([value, label]) => ({ value, label })) },
    { key: 'style', label: 'Styl mapy', type: 'select', default: 'papier', options: Object.entries(STYLES).map(([value, s]) => ({ value, label: s.label })) },
    { key: 'line', label: 'Linia', type: 'select', default: 'przerywana', options: [{ value: 'przerywana', label: 'Przerywana' }, { value: 'ciagla', label: 'Ciągła' }] },
    { key: 'accent', label: 'Kolor trasy (puste = ze stylu)', type: 'color', default: '' },
    { key: 'title', label: 'Tytuł (np. „Dzień 3”)', type: 'text', default: '' },
    { key: 'layout', label: 'Układ', type: 'select', default: 'pelny', options: [{ value: 'pelny', label: 'Pełny ekran' }, { value: 'okno', label: 'Okno na materiale' }] },
    { key: 'labels', label: 'Nazwy miejsc', type: 'bool', default: true },
    { key: 'distance', label: 'Licznik kilometrów', type: 'bool', default: true },
    { key: 'cities', label: 'Inne miasta w tle', type: 'bool', default: true },
    { key: 'highlight', label: 'Wyróżnij państwa na trasie', type: 'bool', default: true },
    { key: 'ghost', label: 'Pokaż całą trasę od początku', type: 'bool', default: false },
  ],
  /** Doczytanie danych przed dokładnym renderem (eksport, przewijanie). */
  prepare: () => loadGeo().catch(() => null),
  draw(ctx, { t, duration, w, h, params: p }) {
    if (!geoReady()) loadGeo().catch(() => null);
    const U = unit(w, h);
    const st = STYLES[p.style] || STYLES.papier;
    if (p.layout === 'okno') {
      const V = isVertical(w, h);
      const k = spring(t, 170, 17), out = ease.inCubic(seg(t, duration - 0.45, duration));
      const ww = w * (V ? 0.86 : 0.62), hh = V ? ww * 1.05 : ww * 9 / 16;
      const x = (w - ww) / 2, y = (h - hh) / 2 - (V ? 0 : h * 0.02);
      const sc = lerp(0.85, 1, k) * (1 - out * 0.12);
      ctx.save();
      ctx.globalAlpha = clamp(k * 2) * (1 - out);
      ctx.translate(w / 2, h / 2); ctx.scale(sc, sc); ctx.translate(-w / 2, -h / 2);
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 50 * U; ctx.shadowOffsetY = 20 * U;
      roundRect(ctx, x, y, ww, hh, 34 * U); ctx.fillStyle = st.ocean; ctx.fill();
      ctx.shadowColor = 'transparent';
      roundRect(ctx, x, y, ww, hh, 34 * U); ctx.clip();
      ctx.translate(x, y);
      drawMap(ctx, ww, hh, t, duration, p, st, U);
      ctx.restore();
      ctx.save(); ctx.globalAlpha = clamp(k * 2) * (1 - out);
      ctx.translate(w / 2, h / 2); ctx.scale(sc, sc); ctx.translate(-w / 2, -h / 2);
      roundRect(ctx, x, y, ww, hh, 34 * U); ctx.strokeStyle = rgba('#ffffff', 0.85); ctx.lineWidth = 6 * U; ctx.stroke();
      ctx.restore();
      return;
    }
    drawMap(ctx, w, h, t, duration, p, st, U);
  },
}];

export { STYLES as MAP_STYLES };
