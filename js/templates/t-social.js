// Kadr – szablony „społecznościowe”: licznik, subskrypcja, strona wideo (makieta), plakietka kanału.
// Wszystkie makiety są generyczne (własny wygląd Kadr, neutralne nazwy) – bez logo/marki żadnej platformy.
import {
  FONT, PALETTE, clamp, lerp, seg, ease, easeOutBack, spring, wiggle, rgba, lighten, darken, isLight, mixColor,
  unit, isVertical, roundRect, fillRound, glassCard, scaleAround, wrapText, ellipsize, font, mediaImage, drawCover,
  placeholderArt, drawBell, drawThumb, drawPlay, drawPause, drawCursor, drawCheck, drawUser, drawStar, drawHeart,
  drawTrend, drawShare, drawAvatar, drawGlyph, burst, ripple, formatFull, formatShort, shortUnit, formatTime, storyTime, imgSize,
  rand, smoothstep, sparkRays, drawInitialAvatar, clampLines,
} from './anim.js';

const A = PALETTE.accent;
const FMT_OPTS = [{ value: 'skrócony', label: 'Skrócony (1,2 tys.)' }, { value: 'pełny', label: 'Pełny (1 234 567)' }];
const fmt = (n, mode) => (mode === 'pełny' ? formatFull(Math.round(n)) : formatShort(n));
const countUp = (t, t0, t1, to, from = 0) => lerp(from, to, ease.outExpo(seg(t, t0, t1)));

// ════════════════════════════ LICZNIK ════════════════════════════
const ICONS = { wzrost: drawTrend, ludzie: drawUser, gwiazda: drawStar, serce: drawHeart, odtworzenia: drawPlay };

/** Układ komórek liczby „bębnowej” (cyfry, separatory tysięcy, przecinek). */
function numberCells(ctx, value, decimals, maxValue, size) {
  const dec = Math.max(0, Math.min(4, decimals | 0));
  const scale = Math.pow(10, dec);
  const V = Math.max(0, value * scale);
  const P = Math.max(dec + 1, String(Math.floor(Math.max(1, maxValue * scale))).length);
  ctx.font = font(800, size);
  let cellW = 0; for (let d = 0; d < 10; d++) cellW = Math.max(cellW, ctx.measureText(String(d)).width);
  const sepW = size * 0.22, commaW = ctx.measureText(',').width;
  const cells = [];
  for (let k = P - 1; k >= 0; k--) {
    const a = k > dec ? ease.outCubic(clamp((V / Math.pow(10, k) - 0.55) / 0.5)) : 1;
    cells.push({ k, w: cellW * a, a });
    if (k === dec && dec > 0) cells.push({ comma: true, w: commaW, a: 1 });
    else if (k > dec && (k - dec) % 3 === 0) cells.push({ sep: true, w: sepW * a, a });
  }
  return { cells, V, scale, total: cells.reduce((s, c) => s + c.w, 0) };
}
/** Liczba „bębnowa”: cyfry przewijają się jak w liczniku, szybkie pozycje dostają rozmycie ruchu. Rysuje od x (lewa krawędź). */
export function rollingNumber(ctx, { value, speed, decimals, maxValue, x, y, size, color }) {
  const { cells, V, scale, total } = numberCells(ctx, value, decimals, maxValue, size);
  const SPD = Math.abs(speed * scale);
  let cx = x;
  const lineH = size * 1.12;
  ctx.save(); ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  for (const c of cells) {
    if (c.comma) { ctx.fillText(',', cx + c.w / 2, y); cx += c.w; continue; }
    if (c.sep) { cx += c.w; continue; }
    if (c.a <= 0.01) continue;
    const pk = Math.pow(10, c.k);
    const placeVal = V / pk, digit = Math.floor(placeVal) % 10;
    const lower = (V % pk) / pk;
    const roll = c.k === 0 ? placeVal - Math.floor(placeVal) : clamp((lower - 0.88) / 0.12);
    const blur = clamp((SPD / pk - 5) / 25);
    ctx.save();
    ctx.beginPath(); ctx.rect(cx - size * 0.1, y - lineH / 2, c.w + size * 0.2, lineH); ctx.clip();
    const drawAt = (r, alpha) => {
      ctx.globalAlpha = alpha * c.a;
      ctx.fillText(String(digit), cx + c.w / 2, y - r * lineH);
      ctx.fillText(String((digit + 1) % 10), cx + c.w / 2, y + (1 - r) * lineH);
    };
    const base = ctx.globalAlpha;
    if (blur > 0.02) {
      // rozmycie ruchu: bez poświaty, rozmyty filtr + 3 przesunięte kopie
      ctx.shadowColor = 'transparent';
      ctx.filter = `blur(${(blur * size * 0.03).toFixed(2)}px)`;
      const offs = [-1, 0, 1], al = [0.35, 0.85, 0.35];
      offs.forEach((o, i) => drawAt(((roll + o * 0.16 * blur) % 1 + 1) % 1, base * al[i] * (1 - blur * 0.25)));
      ctx.filter = 'none';
    } else drawAt(ease.inOutQuad(roll), base);
    ctx.restore();
    cx += c.w;
  }
  ctx.restore();
  return total;
}

const counter = {
  id: 'counter', name: 'Licznik', category: 'Liczby', defaultDuration: 5,
  params: [
    { key: 'from', label: 'Od', type: 'number', default: 0 },
    { key: 'to', label: 'Do', type: 'number', default: 1250000 },
    { key: 'decimals', label: 'Miejsca po przecinku', type: 'number', default: 0, min: 0, max: 3 },
    { key: 'format', label: 'Format', type: 'select', default: 'pełny', options: FMT_OPTS },
    { key: 'prefix', label: 'Przedrostek', type: 'text', default: '' },
    { key: 'suffix', label: 'Przyrostek', type: 'text', default: '' },
    { key: 'label', label: 'Podpis', type: 'text', default: 'wyświetleń w pierwszym tygodniu' },
    { key: 'ring', label: 'Pierścień postępu', type: 'bool', default: true },
    { key: 'ringPercent', label: 'Wypełnienie pierścienia (%)', type: 'number', default: 82, min: 0, max: 100 },
    { key: 'icon', label: 'Ikona w pierścieniu', type: 'select', default: 'wzrost', options: [{ value: 'wzrost', label: 'Wzrost' }, { value: 'ludzie', label: 'Ludzie' }, { value: 'odtworzenia', label: 'Odtworzenia' }, { value: 'gwiazda', label: 'Gwiazda' }, { value: 'serce', label: 'Serce' }, { value: 'procent', label: 'Procent' }] },
    { key: 'card', label: 'Karta w tle', type: 'bool', default: true },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const from = Number(p.from) || 0, to = Number(p.to) || 0;
    const short = p.format === 'skrócony';
    let div = 1, unitTxt = '', dec = Math.max(0, Math.min(3, Number(p.decimals) | 0));
    if (short) { [div, unitTxt] = shortUnit(Math.max(Math.abs(to), Math.abs(from))); if (div > 1) dec = Math.max(1, dec); }
    const t0 = 0.45, t1 = Math.max(t0 + 0.8, Math.min(duration - 0.9, 3.2));
    const prog = (tt) => ease.outExpo(seg(tt, t0, t1));
    const valAt = tt => lerp(from, to, prog(tt)) / div;
    const val = valAt(t), speed = (valAt(t + 0.02) - valAt(t - 0.02)) / 0.04;
    const o = ease.inCubic(seg(t, duration - 0.6, duration));
    const k = spring(t, 170, 17);
    const ringOn = !!p.ring;
    const size = (V ? 150 : 168) * U;
    const prefix = (to < 0 ? '−' : '') + (p.prefix || ''), suffix = [unitTxt, p.suffix].filter(Boolean).join(unitTxt && p.suffix && !/^[%‰]/.test(p.suffix) ? ' ' : '');
    // pomiar szerokości końcowej (dla stabilnego układu)
    ctx.save();
    ctx.font = font(800, size);
    const finalStr = formatFull(Math.abs(to / div), dec);
    let digitW = 0; for (let d = 0; d < 10; d++) digitW = Math.max(digitW, ctx.measureText(String(d)).width);
    const finalNumW = [...finalStr].reduce((s, ch) => s + (/\d/.test(ch) ? digitW : ch === ',' ? ctx.measureText(',').width : size * 0.22), 0);
    const affSize = size * 0.55;
    ctx.font = font(700, affSize);
    const preW = prefix ? ctx.measureText(prefix).width + size * 0.08 : 0, sufW = suffix ? ctx.measureText(suffix).width + size * 0.12 : 0;
    const labelSize = (V ? 40 : 42) * U;
    ctx.font = font(500, labelSize);
    const numBlockW = preW + finalNumW + sufW;
    const ringD = 250 * U, gapR = 70 * U;
    const labelW = Math.min(ctx.measureText(p.label || '').width, w * 0.8);
    const blockW = Math.max(numBlockW, labelW);
    const horiz = ringOn && !V;
    const contentW = horiz ? ringD + gapR + blockW : Math.max(blockW, ringOn ? ringD : 0);
    const numH = size * 1.1, labH = p.label ? labelSize * 1.9 : 0;
    const contentH = horiz ? Math.max(ringD, numH + labH) : (ringOn ? ringD + 60 * U : 0) + numH + labH;
    const fitS = Math.min(1, (w * 0.9) / (contentW + 160 * U));
    const cx = w / 2, cy = h / 2;
    ctx.translate(cx, cy); ctx.scale(fitS, fitS); ctx.translate(-cx, -cy);
    ctx.globalAlpha = clamp(k * 2) * (1 - o);
    scaleAround(ctx, cx, cy, lerp(0.88, 1, k) - o * 0.05);
    if (p.card) {
      const pw = contentW + 140 * U, ph = contentH + 120 * U;
      glassCard(ctx, cx - pw / 2, cy - ph / 2, pw, ph, 40 * U, U, { glow: accent });
    }
    const left = cx - contentW / 2, top = cy - contentH / 2;
    // pierścień
    if (ringOn) {
      const rcx = horiz ? left + ringD / 2 : cx, rcy = horiz ? cy : top + ringD / 2;
      const R = ringD / 2 - 14 * U, lw = 18 * U;
      const rp = clamp(Number(p.ringPercent ?? 100) / 100) * prog(t);
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(rcx, rcy, R, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,255,255,0.09)'; ctx.stroke();
      if (rp > 0.001) {
        const a0 = -Math.PI / 2, a1 = a0 + rp * Math.PI * 2;
        const g = ctx.createLinearGradient(rcx - R, rcy - R, rcx + R, rcy + R);
        g.addColorStop(0, lighten(accent, 0.25)); g.addColorStop(1, accent);
        ctx.shadowColor = rgba(accent, 0.7); ctx.shadowBlur = 26 * U;
        ctx.beginPath(); ctx.arc(rcx, rcy, R, a0, a1); ctx.strokeStyle = g; ctx.stroke();
        ctx.beginPath(); ctx.arc(rcx + Math.cos(a1) * R, rcy + Math.sin(a1) * R, lw * 0.32, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      }
      ctx.restore();
      const ik = easeOutBack(seg(t, 0.3, 0.8), 2);
      ctx.save(); scaleAround(ctx, rcx, rcy, ik);
      if (p.icon === 'procent') {
        ctx.fillStyle = PALETTE.text0; ctx.font = font(800, 62 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(Math.round(rp * 100) + '%', rcx, rcy + 3 * U);
      } else {
        ctx.beginPath(); ctx.arc(rcx, rcy, R * 0.6, 0, Math.PI * 2); ctx.fillStyle = rgba(accent, 0.14); ctx.fill();
        (ICONS[p.icon] || drawTrend)(ctx, rcx, rcy, R * 0.72, accent);
      }
      ctx.restore();
    }
    // liczba
    const curNumW = numberCells(ctx, Math.abs(val), dec, Math.max(Math.abs(to), Math.abs(from)) / div, size).total;
    const nx = horiz ? left + ringD + gapR : cx - (preW + curNumW + sufW) / 2;
    const ny = horiz ? cy - (numH + labH) / 2 + numH / 2 : top + (ringOn ? ringD + 60 * U : 0) + numH / 2;
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.55); ctx.shadowBlur = 40 * U;
    const numW = rollingNumber(ctx, { value: Math.abs(val), speed, decimals: dec, maxValue: Math.max(Math.abs(to), Math.abs(from)) / div, x: nx + preW, y: ny, size, color: PALETTE.text0 });
    ctx.restore();
    ctx.fillStyle = accent; ctx.font = font(700, affSize); ctx.textBaseline = 'middle';
    if (prefix) { ctx.textAlign = 'right'; ctx.fillText(prefix, nx + preW - size * 0.08, ny - size * 0.08); }
    if (suffix) { ctx.textAlign = 'left'; ctx.fillText(suffix, nx + preW + numW + size * 0.12, ny + size * 0.08); }
    if (p.label) {
      const lk = ease.outCubic(seg(t, 0.35, 1.0));
      ctx.globalAlpha *= lk;
      ctx.fillStyle = PALETTE.text1; ctx.font = font(500, labelSize); ctx.textAlign = horiz ? 'left' : 'center'; ctx.textBaseline = 'top';
      ctx.fillText(ellipsize(ctx, p.label, w * 0.8), horiz ? nx + 4 * U : cx, ny + numH / 2 + labelSize * 0.5 + (1 - lk) * 20 * U);
    }
    ctx.restore();
  },
};

// ════════════════════════════ SUBSKRYPCJA ════════════════════════════
const subscribe = {
  id: 'subscribe', name: 'Przycisk subskrypcji', category: 'Społeczność', defaultDuration: 6,
  params: [
    { key: 'channel', label: 'Nazwa kanału', type: 'text', default: 'Kadr Studio' },
    { key: 'subs', label: 'Liczba subskrybentów', type: 'number', default: 124000 },
    { key: 'logo', label: 'Logo kanału', type: 'media', default: '' },
    { key: 'label', label: 'Napis na przycisku', type: 'text', default: 'Subskrybuj' },
    { key: 'doneLabel', label: 'Napis po kliknięciu', type: 'text', default: 'Subskrybujesz' },
    { key: 'cursor', label: 'Animowany kursor', type: 'bool', default: true },
    { key: 'position', label: 'Położenie', type: 'select', default: 'dół', options: [{ value: 'dół', label: 'Na dole' }, { value: 'środek', label: 'Na środku' }, { value: 'góra', label: 'Na górze' }] },
    { key: 'accent', label: 'Kolor przycisku', type: 'color', default: A },
  ],
  draw(ctx, { t: rt, duration, w, h, params: p, getImage }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const t = storyTime(rt, duration, 6);
    const o = ease.inCubic(seg(rt, duration - 0.5, duration));
    ctx.save();
    // wymiary
    const pad = 26 * U, av = 96 * U, btnH = 84 * U, bell = 84 * U;
    ctx.font = font(700, 40 * U); const nameW = ctx.measureText(p.channel || '').width;
    const subsTxt = `${formatShort(Number(p.subs) || 0)} subskrybentów`;
    ctx.font = font(500, 28 * U); const subsW = ctx.measureText(subsTxt).width;
    const infoW = Math.min(Math.max(nameW, subsW), 460 * U);
    ctx.font = font(700, 34 * U);
    const l1 = ctx.measureText(p.label || '').width, l2 = ctx.measureText(p.doneLabel || '').width + 52 * U;
    const btnW = Math.max(l1, l2) + 72 * U;
    const stack = V; // w pionie: dwa rzędy (kanał / przyciski)
    const rowBtnW = btnW + 16 * U + bell;
    const cardW = stack ? pad * 2 + Math.max(av + 26 * U + infoW, rowBtnW) : pad + av + 26 * U + infoW + 48 * U + btnW + 16 * U + bell + pad;
    const cardH = stack ? pad * 2 + av + 22 * U + btnH : av + pad * 2;
    const S = Math.min(stack ? 1.3 : 1, (w * (stack ? 0.86 : 0.92)) / cardW);
    const cx = w / 2, cy = p.position === 'środek' ? h / 2 : p.position === 'góra' ? h * (V ? 0.2 : 0.2) : h * (V ? 0.72 : 0.8);
    ctx.translate(cx, cy); ctx.scale(S, S); ctx.translate(-cx, -cy);
    const x = cx - cardW / 2, y = cy - cardH / 2;
    const cy1 = stack ? y + pad + av / 2 : cy, cy2 = stack ? y + pad + av + 22 * U + btnH / 2 : cy;
    const k = spring(t, 180, 15);
    ctx.globalAlpha = clamp(k * 2) * (1 - o);
    scaleAround(ctx, cx, cy, lerp(0.7, 1, k) - o * 0.1);
    ctx.translate(0, o * 30 * U);
    glassCard(ctx, x, y, cardW, cardH, stack ? 44 * U : cardH / 2, U, { glow: accent });
    // avatar
    const ak = easeOutBack(seg(t, 0.15, 0.6), 2);
    ctx.save(); scaleAround(ctx, x + pad + av / 2, cy1, ak);
    drawAvatar(ctx, x + pad + av / 2, cy1, av / 2, mediaImage(getImage, p.logo), accent, PALETTE.accent3, rt);
    ctx.restore();
    // nazwa
    const ik = ease.outCubic(seg(t, 0.25, 0.8));
    const ix = x + pad + av + 26 * U;
    ctx.save(); ctx.globalAlpha *= ik; ctx.translate((1 - ik) * -20 * U, 0);
    ctx.fillStyle = PALETTE.text0; ctx.font = font(700, 40 * U); ctx.textBaseline = 'alphabetic';
    ctx.fillText(ellipsize(ctx, p.channel, infoW), ix, cy1 - 4 * U);
    ctx.fillStyle = PALETTE.text1; ctx.font = font(500, 28 * U);
    ctx.fillText(ellipsize(ctx, subsTxt, infoW), ix, cy1 + 34 * U);
    ctx.restore();
    // przycisk
    const bx = stack ? cx - rowBtnW / 2 : ix + infoW + 48 * U, by = cy2 - btnH / 2;
    const bk = easeOutBack(seg(t, 0.35, 0.85), 1.8);
    const clickT = 1.85, bellT = 3.05;
    const press1 = Math.sin(Math.PI * seg(t, clickT - 0.1, clickT + 0.12));
    const done = seg(t, clickT, clickT + 0.45);
    ctx.save();
    ctx.globalAlpha *= clamp(bk * 1.5);
    scaleAround(ctx, bx + btnW / 2, cy2, lerp(0.6, 1, bk) * (1 - press1 * 0.06));
    ctx.save(); ctx.shadowColor = rgba(accent, 0.55 * (1 - done)); ctx.shadowBlur = 30 * U; ctx.shadowOffsetY = 6 * U;
    fillRound(ctx, bx, by, btnW, btnH, btnH / 2, accent); ctx.restore();
    const txtC = isLight(accent) ? '#14161b' : '#ffffff';
    ctx.font = font(700, 34 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = txtC; ctx.fillText(p.label || '', bx + btnW / 2, cy2 + 1 * U);
    if (done > 0) { // okrągłe odsłonięcie stanu „subskrybujesz” od punktu kliknięcia
      ctx.save();
      roundRect(ctx, bx, by, btnW, btnH, btnH / 2); ctx.clip();
      ctx.beginPath(); ctx.arc(bx + btnW / 2, cy2, ease.outCubic(done) * btnW * 0.6, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#2a2e38'; ctx.fillRect(bx, by, btnW, btnH);
      const dw = l2, dx = bx + (btnW - dw) / 2;
      drawCheck(ctx, dx + 16 * U, cy2, 34 * U, { color: PALETTE.accent2, p: seg(t, clickT + 0.15, clickT + 0.5), lineWidth: 5 * U });
      ctx.fillStyle = PALETTE.text0; ctx.textAlign = 'left'; ctx.fillText(p.doneLabel || '', dx + 52 * U, cy2 + 1 * U);
      ctx.restore();
    }
    ripple(ctx, bx + btnW / 2, cy2, btnW * 0.45, seg(t, clickT, clickT + 0.5), 'rgba(255,255,255,0.7)', 3 * U);
    ctx.restore();
    // dzwonek
    const bcx = bx + btnW + 16 * U + bell / 2;
    const bek = easeOutBack(seg(t, 0.5, 0.95), 2);
    const press2 = Math.sin(Math.PI * seg(t, bellT - 0.1, bellT + 0.12));
    const bellOn = seg(t, bellT, bellT + 0.25);
    ctx.save(); ctx.globalAlpha *= clamp(bek * 1.5);
    scaleAround(ctx, bcx, cy2, bek * (1 - press2 * 0.1));
    ctx.beginPath(); ctx.arc(bcx, cy2, bell / 2, 0, Math.PI * 2);
    ctx.fillStyle = mixColor('#2a2e38', darken(accent, 0.55), bellOn); ctx.fill();
    ctx.lineWidth = 2 * U; ctx.strokeStyle = rgba(bellOn > 0 ? accent : '#ffffff', 0.12 + bellOn * 0.5); ctx.stroke();
    drawBell(ctx, bcx, cy2 + 3 * U, bell * 0.66, { color: bellOn > 0.5 ? lighten(accent, 0.15) : PALETTE.text0, fill: bellOn, rot: wiggle(t, bellT, 3.2, 3.2, 0.5), lineWidth: 4 * U });
    ctx.restore();
    burst(ctx, bcx, cy2, bell * 1.4, seg(t, bellT, bellT + 0.8), { size: 13 * U, count: 16 });
    // kursor
    if (p.cursor) {
      const P0 = [w * 0.5 + cardW * 0.45, cy2 + h * 0.45], P1 = [bx + btnW * 0.58, cy2 + btnH * 0.18], P2 = [bcx + bell * 0.12, cy2 + bell * 0.16], P3 = [bcx + 380 * U, cy2 + h * 0.4];
      let px, py;
      const m1 = ease.inOutCubic(seg(t, 0.9, clickT - 0.12)), m2 = ease.inOutCubic(seg(t, clickT + 0.5, bellT - 0.12)), m3 = ease.inCubic(seg(t, bellT + 0.45, bellT + 1.2));
      const curve = (a, b, k, bend) => { const mx = (a[0] + b[0]) / 2 + bend * (b[1] - a[1]), my = (a[1] + b[1]) / 2 - bend * (b[0] - a[0]); return [(1 - k) * (1 - k) * a[0] + 2 * (1 - k) * k * mx + k * k * b[0], (1 - k) * (1 - k) * a[1] + 2 * (1 - k) * k * my + k * k * b[1]]; };
      if (t < clickT + 0.5) [px, py] = curve(P0, P1, m1, 0.25);
      else if (t < bellT + 0.45) [px, py] = curve(P1, P2, m2, -0.3);
      else [px, py] = curve(P2, P3, m3, 0.2);
      const vis = seg(t, 0.85, 1.1) * (1 - seg(t, bellT + 0.9, bellT + 1.2));
      if (vis > 0) { ctx.save(); ctx.globalAlpha *= vis; drawCursor(ctx, px, py, 64 * U, { press: Math.max(press1, press2) }); ctx.restore(); }
    }
    ctx.restore();
  },
};

// ════════════════════════════ PLAKIETKA KANAŁU ════════════════════════════
const channelBadge = {
  id: 'channel-badge', name: 'Plakietka kanału', category: 'Społeczność', defaultDuration: 6,
  params: [
    { key: 'logo', label: 'Logo kanału', type: 'media', default: '' },
    { key: 'subs', label: 'Subskrybenci', type: 'number', default: 248000 },
    { key: 'likes', label: 'Polubienia', type: 'number', default: 12400 },
    { key: 'format', label: 'Format liczb', type: 'select', default: 'skrócony', options: FMT_OPTS },
    { key: 'label', label: 'Napis na przycisku', type: 'text', default: 'Subskrybuj' },
    { key: 'position', label: 'Położenie', type: 'select', default: 'dół', options: [{ value: 'dół', label: 'Na dole' }, { value: 'środek', label: 'Na środku' }, { value: 'góra', label: 'Na górze' }] },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
  ],
  draw(ctx, { t: rt, duration, w, h, params: p, getImage }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const t = storyTime(rt, duration, 5);
    const outK = seg(rt, duration - 0.8, duration);
    ctx.save();
    const H = 136 * U, logoR = H / 2 - 12 * U;
    const subsN = Number(p.subs) || 0, likesN = Number(p.likes) || 0;
    // szerokości elementów – z wartości końcowych (stabilny układ)
    ctx.font = font(800, 44 * U); const subsW = Math.max(...[1, 0.999, 0.95].map(k => ctx.measureText(fmt(subsN * k, p.format)).width));
    ctx.font = font(500, 24 * U); const subsLW = ctx.measureText('subskrybentów').width;
    ctx.font = font(700, 32 * U); const btnW = ctx.measureText(p.label || '').width + 64 * U;
    ctx.font = font(700, 36 * U); const likeW = Math.max(...[1, 0.999, 0.95].map(k => ctx.measureText(fmt(likesN * k, p.format)).width)) + 62 * U;
    const items = [
      { w: Math.max(subsW, subsLW) },
      { w: btnW },
      { w: 2 * U },
      { w: likeW },
      { w: 76 * U },
    ];
    const gap = 34 * U;
    const fullW = 12 * U + logoR * 2 + 30 * U + items.reduce((s, it) => s + it.w, 0) + gap * (items.length - 1) + 30 * U;
    const S = Math.min(1, (w * 0.92) / fullW);
    const cx = w / 2, cy = p.position === 'środek' ? h / 2 : p.position === 'góra' ? h * 0.16 : h * (V ? 0.74 : 0.82);
    ctx.translate(cx, cy); ctx.scale(S, S); ctx.translate(-cx, -cy);
    // rozwinięcie pigułki
    const open = ease.outExpo(seg(t, 0.35, 1.25)) * (1 - ease.inOutCubic(seg(outK, 0.25, 0.8)));
    const curW = lerp(H, fullW, open);
    const x = cx - fullW / 2, y = cy - H / 2;
    const lk = spring(t, 200, 14) * (1 - ease.inBack(seg(outK, 0.6, 1)));
    if (lk <= 0.001) { ctx.restore(); return; }
    ctx.save();
    ctx.globalAlpha = clamp(lk * 2);
    glassCard(ctx, x, y, curW, H, H / 2, U, { glow: accent });
    ctx.restore();
    // logo
    const lcx = x + H / 2, lcy = cy;
    ctx.save(); scaleAround(ctx, lcx, lcy, lk);
    ctx.beginPath(); ctx.arc(lcx, lcy, logoR + 5 * U, 0, Math.PI * 2);
    const rg = ctx.createLinearGradient(lcx - logoR, lcy - logoR, lcx + logoR, lcy + logoR); rg.addColorStop(0, accent); rg.addColorStop(1, PALETTE.accent3);
    ctx.lineWidth = 5 * U; ctx.strokeStyle = rg; ctx.stroke();
    drawAvatar(ctx, lcx, lcy, logoR - 4 * U, mediaImage(getImage, p.logo), accent, PALETTE.accent3, rt);
    ctx.restore();
    // elementy
    ctx.save();
    roundRect(ctx, x, y, curW, H, H / 2); ctx.clip();
    let ix = x + 12 * U + logoR * 2 + 30 * U;
    const itemK = i => ease.outCubic(seg(t, 0.75 + i * 0.12, 1.3 + i * 0.12)) * (1 - seg(outK, 0, 0.35));
    const cnt = (n, i) => countUp(t, 0.9 + i * 0.1, 2.6 + i * 0.1, n);
    items.forEach((it, i) => {
      const k = itemK(i);
      ctx.save(); ctx.globalAlpha *= k; ctx.translate((1 - k) * 30 * U, 0);
      if (i === 0) {
        ctx.fillStyle = PALETTE.text0; ctx.font = font(800, 44 * U); ctx.textBaseline = 'alphabetic';
        ctx.fillText(fmt(cnt(subsN, 0), p.format), ix, cy + 6 * U);
        ctx.fillStyle = PALETTE.text1; ctx.font = font(500, 24 * U);
        ctx.fillText('subskrybentów', ix, cy + 38 * U);
      } else if (i === 1) {
        const bh = 70 * U, pulse = 1 + 0.04 * Math.sin(Math.max(0, t - 2) * 5) * Math.exp(-Math.max(0, t - 2) * 0.8) * (t > 2 ? 1 : 0);
        ctx.save(); scaleAround(ctx, ix + it.w / 2, cy, pulse);
        ctx.shadowColor = rgba(accent, 0.5); ctx.shadowBlur = 26 * U;
        fillRound(ctx, ix, cy - bh / 2, it.w, bh, bh / 2, accent); ctx.shadowColor = 'transparent';
        ctx.fillStyle = isLight(accent) ? '#14161b' : '#fff'; ctx.font = font(700, 32 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(p.label || '', ix + it.w / 2, cy + 1 * U);
        ctx.restore();
      } else if (i === 2) {
        ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(ix, cy - 34 * U, it.w, 68 * U);
      } else if (i === 3) {
        const pop = easeOutBack(seg(t, 2.3, 2.7), 3);
        ctx.save(); scaleAround(ctx, ix + 22 * U, cy, 1 + 0.25 * Math.sin(Math.PI * seg(t, 2.3, 2.7)));
        drawThumb(ctx, ix + 22 * U, cy - 2 * U, 46 * U, { color: mixColor(PALETTE.text0, accent, pop), fill: pop, lineWidth: 4 * U });
        ctx.restore();
        ctx.fillStyle = PALETTE.text0; ctx.font = font(700, 36 * U); ctx.textBaseline = 'middle';
        ctx.fillText(fmt(cnt(likesN, 1), p.format), ix + 62 * U, cy + 2 * U);
      } else {
        const on = seg(t, 2.6, 2.85);
        ctx.beginPath(); ctx.arc(ix + it.w / 2, cy, it.w / 2, 0, Math.PI * 2); ctx.fillStyle = mixColor('#2a2e38', darken(accent, 0.5), on); ctx.fill();
        drawBell(ctx, ix + it.w / 2, cy + 3 * U, it.w * 0.64, { color: on > 0.5 ? lighten(accent, 0.2) : PALETTE.text0, fill: on, rot: wiggle(t, 2.6, 3.2, 3, 0.5), lineWidth: 3.6 * U });
      }
      ctx.restore();
      if (i === 4) burst(ctx, ix + it.w / 2, cy, it.w * 1.1, seg(t, 2.6, 3.3), { size: 7 * U, count: 12, seed: 5 });
      ix += it.w + gap;
    });
    ctx.restore();
    ctx.restore();
  },
};

// ════════════════════════════ STRONA WIDEO (makieta 3D) ════════════════════════════
// Generyczna makieta strony z filmem (własny wygląd Kadr). Odtwarzacz pokazuje bieżący materiał z osi czasu
// (`underlay` od silnika), wejście = odjazd z pełnego kadru do odtwarzacza, wyjście = najazd z powrotem.
// Warstwa statyczna strony jest buforowana (OffscreenCanvas wg parametrów), co klatkę dorysowywane są tylko
// elementy animowane, a całość rzutowana „paskami” z perspektywą.
const vpStatic = new Map();   // klucz parametrów -> {canvas, L, bs}
const vpBuffers = new Map();  // 'd'|'m' -> OffscreenCanvas (bufor strony z animacją)
function newCanvas(w, h) {
  return typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
}
function vpBuffer(key, w, h) {
  let c = vpBuffers.get(key);
  if (!c || c.width < w || c.height < h) { c = newCanvas(Math.ceil(w), Math.ceil(h)); vpBuffers.set(key, c); }
  return c;
}
const blurCache = { a: null, b: null };
let shadowCv = null;
function shadowSprite() {
  if (shadowCv) return shadowCv;
  const W = 160, H = 120, m = 28;
  shadowCv = newCanvas(W, H);
  const c = shadowCv.getContext('2d');
  c.filter = 'blur(11px)'; c.fillStyle = 'rgba(0,0,0,0.75)'; c.fillRect(m, m, W - 2 * m, H - 2 * m); c.filter = 'none';
  return shadowCv;
}
function skel(ctx, x, y, w, h, a = 0.1) { fillRound(ctx, x, y, w, h, h / 2, `rgba(255,255,255,${a})`); }
function searchIcon(ctx, x, y, s, c) { ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.14; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(x - s * 0.08, y - s * 0.08, s * 0.28, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x + s * 0.13, y + s * 0.13); ctx.lineTo(x + s * 0.36, y + s * 0.36); ctx.stroke(); ctx.restore(); }
function platformLogo(ctx, x, y, s, accent, name) {
  // własny znak: zaokrąglony kwadrat z „obiektywem”
  const g = ctx.createLinearGradient(x, y, x + s, y + s); g.addColorStop(0, accent); g.addColorStop(1, PALETTE.accent3);
  fillRound(ctx, x, y, s, s, s * 0.3, g);
  ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s * 0.26, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = s * 0.1; ctx.stroke();
  ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s * 0.08, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.fillStyle = PALETTE.text0; ctx.font = font(800, s * 0.62); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText(name, x + s * 1.3, y + s * 0.53);
}
function pill(ctx, x, y, w, h, fill) { fillRound(ctx, x, y, w, h, h / 2, fill); }
function parseLines(txt) {
  return String(txt || '').split('\n').map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf('|');
    return i < 0 ? { a: s, b: '' } : { a: s.slice(0, i).trim(), b: s.slice(i + 1).trim() };
  });
}
const PAGE_BG = '#121318';
const THUMB_COLS = [['#ff7a45', '#8b7cff'], ['#3ec7b8', '#2b4a7a'], ['#8b7cff', '#1d2027'], ['#ffc857', '#ff7a45'], ['#5b8def', '#3ec7b8'], ['#e05d8c', '#5b3a8c']];
const COMMENT_AGO = ['2 godz. temu', '5 godz. temu', '1 dzień temu', '1 dzień temu', '2 dni temu', '3 dni temu'];

function drawPlayer(ctx, x, y, pw, ph, r, img, t, accent, played, total, ctrlA = 1) {
  ctx.save();
  roundRect(ctx, x, y, pw, ph, r); ctx.clip();
  ctx.fillStyle = '#000'; ctx.fillRect(x, y, pw, ph);
  if (!img || !drawCover(ctx, img, x, y, pw, ph)) placeholderArt(ctx, x, y, pw, ph, t);
  if (ctrlA > 0.002) {
    ctx.globalAlpha = ctrlA;
    const g = ctx.createLinearGradient(0, y + ph * 0.66, 0, y + ph);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.72)');
    ctx.fillStyle = g; ctx.fillRect(x, y + ph * 0.6, pw, ph * 0.4);
    const s = pw / 1000; // skala kontrolek względem szerokości odtwarzacza
    const barY = y + ph - 58 * s, bx = x + 22 * s, bw = pw - 44 * s;
    const f = clamp(played / total);
    fillRound(ctx, bx, barY, bw, 6 * s, 3 * s, 'rgba(255,255,255,0.28)');
    fillRound(ctx, bx, barY, bw * clamp(f + 0.12), 6 * s, 3 * s, 'rgba(255,255,255,0.35)');
    fillRound(ctx, bx, barY, bw * f, 6 * s, 3 * s, accent);
    ctx.beginPath(); ctx.arc(bx + bw * f, barY + 3 * s, 10 * s, 0, Math.PI * 2); ctx.fillStyle = accent; ctx.fill();
    const iy = y + ph - 24 * s;
    drawPause(ctx, x + 40 * s, iy, 30 * s, '#fff');
    ctx.fillStyle = '#fff'; ctx.font = font(600, 19 * s); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillText(`${formatTime(played)} / ${formatTime(total)}`, x + 80 * s, iy + 1 * s);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.6 * s;
    roundRect(ctx, x + pw - 52 * s, iy - 10 * s, 30 * s, 20 * s, 3 * s); ctx.stroke();
    ctx.beginPath(); ctx.arc(x + pw - 92 * s, iy, 10 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(x + pw - 92 * s, iy, 3.5 * s, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  }
  ctx.restore();
}

/** Miniatura propozycji: obraz (cover) albo stonowany gradient z abstrakcyjnym motywem. */
function suggestionThumb(c, x, y, w, h, r, i, img) {
  c.save(); roundRect(c, x, y, w, h, r); c.clip();
  if (!img || !drawCover(c, img, x, y, w, h)) {
    const [c0, c1] = THUMB_COLS[i % THUMB_COLS.length];
    const g = c.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, mixColor(c0, '#16181d', 0.35)); g.addColorStop(1, mixColor(c1, '#0f1013', 0.55));
    c.fillStyle = g; c.fillRect(x, y, w, h);
    const rg = c.createRadialGradient(x + w * (0.25 + 0.5 * rand(i, 4)), y + h * 0.35, 0, x + w * 0.5, y + h * 0.4, w * 0.7);
    rg.addColorStop(0, 'rgba(255,255,255,0.22)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = rg; c.fillRect(x, y, w, h);
    // „horyzont” – miękkie wzgórza
    c.fillStyle = 'rgba(0,0,0,0.22)';
    c.beginPath(); c.moveTo(x, y + h);
    for (let k = 0; k <= 8; k++) c.lineTo(x + (w * k) / 8, y + h * (0.62 + 0.14 * Math.sin(k * 1.3 + i * 2.1)));
    c.lineTo(x + w, y + h); c.closePath(); c.fill();
  }
  // czas trwania
  const dur = `${4 + Math.floor(rand(i, 9) * 18)}:${String(Math.floor(rand(i, 11) * 60)).padStart(2, '0')}`;
  const fs = Math.min(h * 0.13, 26), m = fs * 0.5; c.font = font(600, fs); const dw = c.measureText(dur).width + fs * 0.8;
  fillRound(c, x + w - dw - m, y + h - m - fs * 1.4, dw, fs * 1.4, fs * 0.3, 'rgba(0,0,0,0.75)');
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(dur, x + w - dw / 2 - m, y + h - m - fs * 0.7 + 0.5);
  c.restore();
}

// ───────── układ strony (liczony raz, razem z warstwą statyczną) ─────────
function commentItem(c, a, txt, maxW, F) {
  c.font = font(500, F.cText);
  const lines = clampLines(c, txt, maxW, 3);
  return { author: a || 'Widz', lines, h: F.cHead + lines.length * F.cLh + F.cFoot };
}
function vpLayout(c, p, V, likesN) {
  const L = { V };
  const subsTxt = `${formatShort(Number(p.subs) || 0)} subskrybentów`;
  const related = parseLines(p.related);
  const others = parseLines(p.comments);
  if (!V) {
    Object.assign(L, { pageW: 1600, pageH: 1000, top: 72, R: 26 });
    const px = 32, py = 88, pw = 1060, ph = pw * 9 / 16;
    L.player = { x: px, y: py, w: pw, h: ph, r: 18 };
    c.font = font(700, 30); L.title = { lines: clampLines(c, p.title, pw, 2), x: px, y: py + ph + 22, lh: 38, size: 30 };
    const ry = L.title.y + L.title.lines.length * 38 + 12;
    L.ry = ry;
    c.font = font(700, 17);
    const likeTW = Math.max(c.measureText(formatFull(likesN)).width, c.measureText(formatFull(likesN + 1)).width);
    L.share = { x: px + pw - 150, y: ry + 6, w: 150, h: 40 };
    L.like = { w: likeTW + 74, h: 40, y: ry + 6 }; L.like.x = L.share.x - 12 - L.like.w;
    L.sub = { w1: c.measureText('Subskrybuj').width + 44, w2: c.measureText('Subskrybujesz').width + 70, h: 40, y: ry + 6, font: 17, bellD: 40, gap: 10 };
    const nameMax = Math.min(320, L.like.x - 30 - (px + 62) - (L.sub.w2 + L.sub.gap + L.sub.bellD + 22));
    c.font = font(700, 20); const name = ellipsize(c, p.channel || '', Math.max(60, nameMax)); const nW = c.measureText(name).width;
    c.font = font(500, 15); const sW = Math.min(c.measureText(subsTxt).width, Math.max(60, nameMax));
    L.chan = { name, subs: subsTxt, x: px + 62, av: { x: px + 24, y: ry + 26, r: 24 }, nameY: ry + 22, subsY: ry + 44, nameSize: 20, subsSize: 15 };
    L.sub.x = px + 62 + Math.max(nW, sW) + 22;
    const dy = ry + 70;
    c.font = font(500, 16);
    const dl = clampLines(c, p.description || '', pw - 36, 3);
    const dh = Math.max(104, 14 + 22 + 10 + dl.length * 22 + 16);
    L.desc = { x: px, y: dy, w: pw, h: dh, lines: dl };
    // komentarze
    const F = { cText: 16, cLh: 22, cHead: 28, cFoot: 44, av: 20 };
    L.F = F;
    const cy = dy + dh + 34;
    L.cHead = { x: px, y: cy, size: 22 };
    const iy = cy + 52;
    L.input = { x: px, y: iy, w: pw, avX: px + 20, avY: iy + 20, avR: 20, fx: px + 60, fw: pw - 60, textY: iy + 22, lineY: iy + 44, size: 17, single: false };
    c.font = font(700, 15);
    const pbw = c.measureText('Skomentuj').width + 38;
    L.post = { x: px + pw - pbw, y: iy + 56, w: pbw, h: 38 };
    L.cancel = { x: L.post.x - 16, y: iy + 75 };
    L.listX = px; L.listW = pw; L.listY = iy + 116;
    L.newItem = commentItem(c, p.commentAuthor || 'Ty', p.commentText || '', pw - 60, F);
    L.items = others.map(o => commentItem(c, o.a, o.b, pw - 60, F));
    const listH = L.items.reduce((s, it) => s + it.h, 0);
    L.contentH = Math.max(1000, L.listY + L.newItem.h + listH + 30);
    // propozycje (prawa kolumna, do końca treści)
    const rx = 1124, rw = 444, step = 112;
    L.sugg = [];
    for (let i = 0, yy = 88; yy + 94 <= L.contentH - 20; i++, yy += step) {
      const r = related[i];
      const it = { x: rx, y: yy, tw: 168, th: 94, w: rw, i, skel: !r };
      if (r) {
        c.font = font(600, 16); it.lines = clampLines(c, r.a, rw - 184, 2);
        const [m1, ...rest] = r.b.split('·').map(s => s.trim());
        c.font = font(500, 13); it.meta = [m1, rest.join(' · ')].filter(Boolean).map(s => ellipsize(c, s, rw - 184));
      }
      L.sugg.push(it);
    }
    L.split = null;
  } else {
    Object.assign(L, { pageW: 1000, pageH: 1780, top: 120, R: 48 });
    const x = 40, cw = 920, py = 120, ph = 1000 * 9 / 16;
    L.player = { x: 0, y: py, w: 1000, h: ph, r: 0 };
    c.font = font(700, 42); L.title = { lines: clampLines(c, p.title, cw, 3), x, y: py + ph + 32, lh: 54, size: 42 };
    const my = L.title.y + L.title.lines.length * 54 + 8;
    L.meta = { x, y: my, size: 27 };
    const cy = my + 62;
    c.font = font(700, 26);
    L.sub = { w1: c.measureText('Subskrybuj').width + 64, w2: c.measureText('Subskrybujesz').width + 100, h: 64, y: cy + 10, font: 26, bellD: 64, gap: 14, right: x + cw };
    const nameMax = x + cw - (L.sub.w2 + L.sub.gap + L.sub.bellD) - 24 - (x + 92);
    c.font = font(700, 31); const name = ellipsize(c, p.channel || '', nameMax);
    c.font = font(500, 23);
    L.chan = { name, subs: ellipsize(c, subsTxt, nameMax), x: x + 92, av: { x: x + 36, y: cy + 42, r: 36 }, nameY: cy + 36, subsY: cy + 70, nameSize: 31, subsSize: 23 };
    const ay = cy + 112;
    c.font = font(700, 27);
    const likeTW = Math.max(c.measureText(formatFull(likesN)).width, c.measureText(formatFull(likesN + 1)).width);
    L.like = { x, y: ay, w: likeTW + 104, h: 68 };
    L.share = { x: x + L.like.w + 18, y: ay, w: 236, h: 68 };
    // komentarze w karcie
    const F = { cText: 27, cLh: 36, cHead: 44, cFoot: 62, av: 28 };
    L.F = F;
    const by = ay + 108;
    L.cBox = { x, y: by, w: cw, h: 190 };
    L.cHead = { x: x + 28, y: by + 26, size: 29 };
    const iy = by + 92;
    L.input = { x: x + 28, y: iy, w: cw - 56, avX: x + 28 + 32, avY: iy + 32, avR: 30, fx: x + 28 + 78, fw: cw - 56 - 78 - 80, textY: iy + 33, lineY: null, size: 26, single: true, h: 64 };
    L.post = { x: x + cw - 28 - 64, y: iy, w: 64, h: 64, round: true };
    L.listX = x; L.listW = cw; L.listY = by + L.cBox.h + 30;
    L.newItem = commentItem(c, p.commentAuthor || 'Ty', p.commentText || '', cw - 80, F);
    L.items = others.map(o => commentItem(c, o.a, o.b, cw - 80, F));
    const listH = L.items.reduce((s, it) => s + it.h, 0);
    L.split = L.listY;                         // wszystko niżej przesuwa się przy wstawieniu komentarza
    let sy = L.listY + listH + 30;              // propozycje (w warstwie statycznej bez nowego komentarza)
    L.sugg = [];
    const minH = 1780 + 900;
    for (let i = 0; i < Math.max(related.length, 2) && (i < related.length || sy < minH); i++) {
      const r = related[i];
      const it = { x, y: sy, tw: cw, th: cw * 9 / 16, w: cw, i, skel: !r };
      if (r) {
        c.font = font(600, 32); it.lines = clampLines(c, r.a, cw - 20, 2);
        c.font = font(500, 24); it.meta = [ellipsize(c, r.b.replace(/\s*·\s*/g, ' · '), cw - 20)].filter(Boolean);
      }
      sy += it.th + 28 + (it.lines?.length || 2) * 42 + 26 + 44;
      L.sugg.push(it);
      if (sy > minH + 600) break;
    }
    L.contentH = sy + L.newItem.h + 20;
  }
  L.maxScroll = Math.max(0, L.contentH - L.pageH);
  return L;
}

function drawTopBar(c, L, p, accent) {
  const W = L.pageW;
  c.fillStyle = PAGE_BG; c.fillRect(0, 0, W, L.top);
  c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(0, L.top - 1, W, 1);
  if (!L.V) {
    platformLogo(c, 32, 20, 32, accent, p.platform || 'Ekran');
    pill(c, 560, 16, 480, 40, 'rgba(255,255,255,0.06)');
    c.strokeStyle = 'rgba(255,255,255,0.1)'; c.lineWidth = 1.5; roundRect(c, 560, 16, 480, 40, 20); c.stroke();
    c.fillStyle = PALETTE.text2; c.font = font(500, 16); c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText('Szukaj', 586, 37);
    searchIcon(c, 1010, 36, 22, '#a7adba');
    c.beginPath(); c.arc(1460, 36, 18, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,0.07)'; c.fill();
    drawBell(c, 1460, 37, 22, { color: '#a7adba', lineWidth: 2 });
    drawGlyph(c, 1540, 36, 18, PALETTE.accent2, PALETTE.accent3, 0);
  } else {
    platformLogo(c, 40, 34, 52, accent, p.platform || 'Ekran');
    searchIcon(c, 850, 60, 40, '#a7adba');
    drawGlyph(c, 935, 60, 26, PALETTE.accent2, PALETTE.accent3, 0);
  }
}

/** Warstwa statyczna: wszystko poza odtwarzaczem, przyciskami i komentarzami (w jednostkach treści). */
function drawStatic(c, L, p, accent, imgs) {
  const W = L.pageW, V = L.V;
  c.fillStyle = PAGE_BG; c.fillRect(0, 0, W, L.contentH);
  const T = L.title;
  c.fillStyle = PALETTE.text0; c.font = font(700, T.size); c.textBaseline = 'top'; c.textAlign = 'left';
  T.lines.forEach((l, i) => c.fillText(l, T.x, T.y + i * T.lh));
  const ch = L.chan;
  drawAvatar(c, ch.av.x, ch.av.y, ch.av.r, imgs.logo, accent, PALETTE.accent3, 0);
  c.textBaseline = 'alphabetic';
  c.fillStyle = PALETTE.text0; c.font = font(700, ch.nameSize); c.fillText(ch.name, ch.x, ch.nameY);
  c.fillStyle = PALETTE.text1; c.font = font(500, ch.subsSize); c.fillText(ch.subs, ch.x, ch.subsY);
  // udostępnij
  const S = L.share;
  pill(c, S.x, S.y, S.w, S.h, 'rgba(255,255,255,0.09)');
  c.fillStyle = PALETTE.text0; c.textBaseline = 'middle';
  if (!V) { drawShare(c, S.x + 30, S.y + 21, 22, '#eceef2'); c.font = font(700, 17); c.fillText('Udostępnij', S.x + 50, S.y + 21); }
  else { drawShare(c, S.x + 46, S.y + 35, 36, '#eceef2'); c.font = font(700, 27); c.fillText('Udostępnij', S.x + 80, S.y + 36); }
  const views = `${formatFull(Math.round(Number(p.views) || 0))} wyświetleń · ${p.ago || '2 dni temu'}`;
  if (!V) {
    const D = L.desc;
    fillRound(c, D.x, D.y, D.w, D.h, 14, 'rgba(255,255,255,0.06)');
    c.fillStyle = PALETTE.text0; c.font = font(700, 16); c.textBaseline = 'top';
    c.fillText(views, D.x + 18, D.y + 14);
    c.fillStyle = PALETTE.text1; c.font = font(500, 16);
    D.lines.forEach((l, i) => c.fillText(l, D.x + 18, D.y + 46 + i * 22));
    // propozycje
    for (const it of L.sugg) {
      suggestionThumb(c, it.x, it.y, it.tw, it.th, 10, it.i, it.i < 3 ? imgs.thumbs[it.i] : null);
      const tx = it.x + it.tw + 14;
      if (it.skel) { skel(c, tx, it.y + 6, it.w - it.tw - 30, 13, 0.12); skel(c, tx, it.y + 28, (it.w - it.tw - 30) * 0.7, 13, 0.12); skel(c, tx, it.y + 56, 120, 10, 0.07); continue; }
      c.fillStyle = PALETTE.text0; c.font = font(600, 16); c.textBaseline = 'top';
      it.lines.forEach((l, k) => c.fillText(l, tx, it.y + 2 + k * 21));
      c.fillStyle = PALETTE.text1; c.font = font(500, 13);
      it.meta.forEach((m, k) => c.fillText(m, tx, it.y + 4 + it.lines.length * 21 + 6 + k * 18));
    }
  } else {
    c.fillStyle = PALETTE.text1; c.font = font(500, L.meta.size); c.textBaseline = 'top';
    c.fillText(ellipsize(c, views, 920), L.meta.x, L.meta.y);
    const B = L.cBox;
    fillRound(c, B.x, B.y, B.w, B.h, 28, 'rgba(255,255,255,0.06)');
    for (const it of L.sugg) {
      suggestionThumb(c, it.x, it.y, it.tw, it.th, 24, it.i, it.i < 3 ? imgs.thumbs[it.i] : null);
      const ty = it.y + it.th + 24;
      if (it.skel) { skel(c, it.x, ty, it.w * 0.8, 26, 0.12); skel(c, it.x, ty + 44, it.w * 0.45, 20, 0.07); continue; }
      c.fillStyle = PALETTE.text0; c.font = font(600, 32); c.textBaseline = 'top';
      it.lines.forEach((l, k) => c.fillText(l, it.x, ty + k * 42));
      c.fillStyle = PALETTE.text1; c.font = font(500, 24);
      it.meta.forEach((m, k) => c.fillText(m, it.x, ty + it.lines.length * 42 + 8 + k * 30));
    }
  }
}

function drawComment(c, L, x, y, it, ago, hl, accent, img) {
  const F = L.F, V = L.V;
  if (hl > 0.002) fillRound(c, x - (V ? 16 : 12), y - (V ? 10 : 8), L.listW + (V ? 32 : 24), it.h - (V ? 12 : 10), V ? 20 : 12, rgba(accent, 0.13 * hl));
  drawInitialAvatar(c, x + F.av, y + F.av, F.av, it.author, img);
  const tx = x + F.av * 2 + (V ? 20 : 16);
  c.textAlign = 'left'; c.textBaseline = 'top';
  c.fillStyle = PALETTE.text0; c.font = font(700, V ? 24 : 15);
  const aw = c.measureText(it.author).width;
  c.fillText(it.author, tx, y);
  c.fillStyle = PALETTE.text2; c.font = font(500, V ? 22 : 13);
  c.fillText(ago, tx + aw + (V ? 14 : 10), y + (V ? 2 : 1.5));
  c.fillStyle = PALETTE.text0; c.font = font(500, F.cText);
  it.lines.forEach((l, i) => c.fillText(l, tx, y + F.cHead - (V ? 8 : 6) + i * F.cLh));
  const fy = y + F.cHead - (V ? 8 : 6) + it.lines.length * F.cLh + (V ? 22 : 14);
  const s = V ? 30 : 18;
  drawThumb(c, tx + s / 2, fy, s, { color: PALETTE.text1, lineWidth: V ? 2.6 : 1.6 });
  c.fillStyle = PALETTE.text1; c.font = font(600, V ? 22 : 13); c.textBaseline = 'middle';
  c.fillText('Odpowiedz', tx + s + (V ? 26 : 16), fy + 1);
}

/** Elementy animowane strony (w jednostkach treści, po przesunięciu o scroll). */
function drawDynamic(c, L, p, st) {
  const { accent, pageA } = st, V = L.V;
  c.globalAlpha = pageA;
  // ── subskrypcja + dzwonek
  const B = L.sub;
  const bw = lerp(B.w1, B.w2, ease.inOutCubic(st.subK));
  const bellW = (B.gap + B.bellD) * clamp(st.bellVis);
  const bx = V ? B.right - bellW - bw : B.x;
  const bcy = B.y + B.h / 2;
  c.save();
  scaleAround(c, bx + bw / 2, bcy, 1 - st.subPress * 0.06);
  pill(c, bx, B.y, bw, B.h, mixColor('#eceef2', '#2a2e38', st.subK));
  c.font = font(700, B.font); c.textBaseline = 'middle'; c.textAlign = 'center';
  if (st.subK < 0.5) { c.globalAlpha = pageA * (1 - st.subK * 2); c.fillStyle = '#14161b'; c.fillText('Subskrybuj', bx + bw / 2, bcy + 1); }
  else {
    c.globalAlpha = pageA * (st.subK * 2 - 1);
    c.save(); roundRect(c, bx, B.y, bw, B.h, B.h / 2); c.clip();
    const cs = B.h * 0.5, lw = c.measureText('Subskrybujesz').width;
    const x0 = bx + (bw - lw - cs - B.h * 0.12) / 2;
    drawCheck(c, x0 + cs / 2, bcy, cs, { color: PALETTE.accent2, p: seg(st.subK, 0.5, 1), lineWidth: B.h * 0.08 });
    c.fillStyle = PALETTE.text0; c.textAlign = 'left'; c.fillText('Subskrybujesz', x0 + cs + B.h * 0.12, bcy + 1);
    c.restore();
  }
  c.restore();
  c.globalAlpha = pageA;
  ripple(c, st.subClickX ?? bx + bw / 2, bcy, B.w2 * 0.55, st.subRipple, '#ffffff', V ? 5 : 3);
  if (st.bellVis > 0.001) {
    const r = B.bellD / 2, cx = bx + bw + B.gap + r;
    c.save(); c.globalAlpha = pageA * clamp(st.bellVis * 1.4);
    scaleAround(c, cx, bcy, easeOutBack(clamp(st.bellVis), 2.2) * (1 - st.bellPress * 0.1));
    c.beginPath(); c.arc(cx, bcy, r, 0, Math.PI * 2); c.fillStyle = mixColor('#2a2e38', darken(accent, 0.5), st.bellOn); c.fill();
    c.lineWidth = V ? 2.5 : 1.5; c.strokeStyle = rgba(st.bellOn > 0 ? accent : '#ffffff', 0.12 + st.bellOn * 0.5); c.stroke();
    drawBell(c, cx, bcy + r * 0.06, r * 1.2, { color: st.bellOn > 0.5 ? lighten(accent, 0.2) : PALETTE.text0, fill: st.bellOn, rot: st.bellRot, lineWidth: V ? 3.4 : 2.1 });
    c.restore();
    burst(c, cx, bcy, r * 2.6, st.bellBurst, { size: V ? 9 : 5.5, count: 14, seed: 7 });
    ripple(c, cx, bcy, r * 1.6, st.bellRipple, '#ffffff', V ? 5 : 3);
    L._bell = { x: cx, y: bcy };
  } else L._bell = { x: bx + bw + B.gap + B.bellD / 2, y: bcy };
  L._subBtn = { x: bx + bw / 2, y: bcy };
  // ── polubienie
  const K = L.like, ky = K.y + K.h / 2;
  pill(c, K.x, K.y, K.w, K.h, mixColor('#2a2d35', darken(accent, 0.6), st.liked * 0.6));
  const ts = V ? 38 : 24, tx = K.x + (V ? 44 : 27);
  // licznik – przewinięcie do nowej wartości
  c.save(); roundRect(c, K.x, K.y, K.w, K.h, K.h / 2); c.clip();
  c.fillStyle = PALETTE.text0; c.font = font(700, V ? 27 : 17); c.textAlign = 'left'; c.textBaseline = 'middle';
  const nx = K.x + (V ? 80 : 50), cs = ease.inOutCubic(st.likeCount);
  if (cs < 1) { c.globalAlpha = pageA * (1 - cs); c.fillText(formatFull(st.likesN), nx, ky + 1 - cs * K.h * 0.5); }
  if (cs > 0) { c.globalAlpha = pageA * cs; c.fillText(formatFull(st.likesN + 1), nx, ky + 1 + (1 - cs) * K.h * 0.5); }
  c.restore();
  c.globalAlpha = pageA;
  ripple(c, tx, ky, K.h * 0.9, st.likeRipple, '#ffffff', V ? 5 : 3);
  const sp = tx, spy = ky - K.h * 0.75;
  sparkRays(c, sp, spy, K.h * 1.5, st.likeBurst, { color: accent, count: 10, width: V ? 5 : 3, rot: 0.3 });
  burst(c, sp, spy, K.h * 2.0, st.likeBurst, { size: V ? 10 : 6, count: 18, seed: 11, colors: [accent, lighten(accent, 0.35), PALETTE.warn, PALETTE.accent2] });
  const up = st.likeUp;
  c.save();
  c.translate(tx, ky - up * K.h * 0.95); c.rotate(-0.3 * up); c.scale(1 + 0.85 * up, 1 + 0.85 * up);
  drawThumb(c, 0, 0, ts, { color: st.liked > 0.5 ? accent : '#eceef2', fill: st.liked, lineWidth: V ? 3.4 : 2.2 });
  c.restore();
  L._likeBtn = { x: nx + (V ? 18 : 12), y: ky + K.h * 0.12 };
  // ── komentarze
  c.globalAlpha = pageA;
  const H = L.cHead, nC = (Number(p.commentsCount) || 0) + (st.posted > 0 ? 1 : 0);
  c.fillStyle = PALETTE.text0; c.font = font(700, H.size); c.textAlign = 'left'; c.textBaseline = 'top';
  const hTxt = 'Komentarze';
  c.fillText(hTxt, H.x, H.y);
  const hw = c.measureText(hTxt).width;
  c.fillStyle = V ? PALETTE.text1 : PALETTE.text1; c.font = font(600, H.size * 0.86);
  c.fillText(formatFull(nC), H.x + hw + H.size * 0.5, H.y + H.size * 0.1);
  const I = L.input;
  drawInitialAvatar(c, I.avX, I.avY, I.avR, p.commentAuthor || 'Ty', st.authorImg);
  const typed = st.typed, focus = st.focusK;
  c.font = font(500, I.size); c.textBaseline = 'middle'; c.textAlign = 'left';
  if (I.single) {
    pill(c, I.fx - 14, I.y, I.fw + 28, I.h, mixColor('#24272f', '#2c303a', focus));
    if (focus > 0) { c.save(); c.globalAlpha = pageA * focus; c.lineWidth = 2.5; c.strokeStyle = rgba(accent, 0.8); roundRect(c, I.fx - 14, I.y, I.fw + 28, I.h, I.h / 2); c.stroke(); c.restore(); }
  } else {
    c.fillStyle = mixColor('#3a3e48', accent, focus); c.fillRect(I.fx, I.lineY - (focus > 0.5 ? 0.5 : 0), I.fw, focus > 0.5 ? 2 : 1);
  }
  c.save(); c.beginPath(); c.rect(I.fx - 2, I.y - 4, I.fw + 4, (I.h || 48) + 8); c.clip();
  let caretX = I.fx;
  if (typed) {
    c.fillStyle = PALETTE.text0;
    const full = c.measureText(typed).width;
    const off = Math.max(0, full - I.fw + 8);                // długi tekst przewija się w polu
    c.fillText(typed, I.fx - off, I.textY);
    caretX = I.fx - off + full + 2;
  } else { c.fillStyle = PALETTE.text2; c.fillText('Zostaw komentarz…', I.fx, I.textY); }
  if (focus > 0.5 && st.caretOn) { c.fillStyle = accent; c.fillRect(caretX, I.textY - I.size * 0.62, V ? 3 : 2, I.size * 1.24); }
  c.restore();
  // przycisk publikacji
  const P = L.post, act = st.postActive;
  if (P.round) {
    const pcx = P.x + P.w / 2, pcy = P.y + P.h / 2;
    c.save(); scaleAround(c, pcx, pcy, 1 - st.postPress * 0.1);
    c.beginPath(); c.arc(pcx, pcy, P.w / 2, 0, Math.PI * 2); c.fillStyle = mixColor('#2a2d35', accent, act); c.fill();
    // strzałka „wyślij”
    c.strokeStyle = act > 0.5 && isLight(accent) ? '#14161b' : '#fff'; c.lineWidth = 4.5; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(pcx - 13, pcy + 2); c.lineTo(pcx + 13, pcy - 10); c.lineTo(pcx + 3, pcy + 14); c.lineTo(pcx - 2, pcy + 4); c.closePath(); c.stroke();
    c.restore();
    L._post = { x: pcx, y: pcy };
  } else {
    const vis = focus;
    if (vis > 0.01) {
      c.save(); c.globalAlpha = pageA * vis;
      scaleAround(c, P.x + P.w / 2, P.y + P.h / 2, 1 - st.postPress * 0.07);
      pill(c, P.x, P.y, P.w, P.h, mixColor('#2a2d35', accent, act));
      c.fillStyle = act > 0.5 ? (isLight(accent) ? '#14161b' : '#fff') : PALETTE.text2; c.font = font(700, 15); c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('Skomentuj', P.x + P.w / 2, P.y + P.h / 2 + 1);
      c.restore();
      c.save(); c.globalAlpha = pageA * vis; c.fillStyle = PALETTE.text1; c.font = font(700, 15); c.textAlign = 'right'; c.textBaseline = 'middle';
      c.fillText('Anuluj', L.cancel.x, L.cancel.y); c.restore();
    }
    L._post = { x: P.x + P.w / 2, y: P.y + P.h / 2 };
  }
  ripple(c, L._post.x, L._post.y, (P.round ? P.w : P.h) * 1.1, st.postRipple, '#ffffff', V ? 5 : 3);
  // lista (nowy komentarz wjeżdża na górę, reszta zjeżdża)
  const ins = ease.inOutCubic(st.posted);
  let y = L.listY;
  if (st.posted > 0) {
    c.save(); c.globalAlpha = pageA * clamp(st.posted * 1.6);
    c.translate(0, (1 - ease.outCubic(st.posted)) * -L.F.cLh * 0.8);
    drawComment(c, L, L.listX, y, L.newItem, 'przed chwilą', st.hl, accent, st.authorImg);
    c.restore();
  }
  y += L.newItem.h * ins;
  c.globalAlpha = pageA;
  L.items.forEach((it, i) => { drawComment(c, L, L.listX, y, it, COMMENT_AGO[i % COMMENT_AGO.length], 0, accent, null); y += it.h; });
  L._input = { x: I.fx + Math.min(I.fw * 0.3, 260), y: I.textY };
  c.globalAlpha = 1;
}

// ───────── plan czasowy (fazy dopasowane do długości klipu) ─────────
function vpPlan(duration, p) {
  let I = p.introZoom ? 1.9 : 0.8, O = p.outroZoom ? 1.6 : 0.7;
  const io = Math.min(1, (duration * 0.5) / (I + O)); I *= io; O *= io;
  const nChars = [...String(p.commentText || '')].length;
  const typeDur = clamp(nChars * 0.045, 0.8, 2.6);
  const defs = [];
  if (p.doSubscribe) defs.push({ id: 'sub', len: 1.6 });
  if (p.doBell) defs.push({ id: 'bell', len: 1.25 });
  if (p.doLike) defs.push({ id: 'like', len: 1.75 });
  if (p.doComment) defs.push({ id: 'comment', len: 1.45 + typeDur + 0.75 + 1.5, typeDur });
  const lead = 0.45, tail = 1.0;
  const avail = duration - I - O;
  const need = lead + tail + defs.reduce((s, d) => s + d.len, 0);
  let k = 1, gap = 0;
  const phases = {};
  if (defs.length && avail > 1) {
    if (need <= avail) { k = Math.min(1.25, avail / need); gap = (avail - need * k) / (defs.length + 1); }
    else k = avail / need;
    let tt = I + lead * k + gap;
    for (const d of defs) { phases[d.id] = { ...d, start: tt, k, end: tt + d.len * k }; tt = phases[d.id].end + gap; }
  }
  const list = Object.values(phases);
  return { I, O, k, phases, list, lastEnd: list.length ? list[list.length - 1].end : I };
}
const at = (ph, n) => ph.start + n * ph.k;

// ───────── kamera ─────────
const camLerp = (a, b, k) => ({
  fx: lerp(a.fx, b.fx, k), fy: lerp(a.fy, b.fy, k), th: lerp(a.th, b.th, k), roll: lerp(a.roll, b.roll, k), scroll: lerp(a.scroll, b.scroll, k),
  Z: Math.exp(lerp(Math.log(a.Z), Math.log(b.Z), k)),
});
function camAt(keys, t) {
  if (t <= keys[0].t) return keys[0].s;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) { const a = keys[i - 1], b = keys[i]; return camLerp(a.s, b.s, ease.inOutCubic(seg(t, a.t, b.t))); }
  }
  return keys[keys.length - 1].s;
}

/** Klatka podkładu narysowana jako „cover” w mały bufor, rozmyta i przyciemniona (tło „Rozmyty materiał”). */
function blurredBackdrop(ctx, img, w, h, t, U) {
  const sw = 192, sh = Math.max(8, Math.round(192 * h / w));
  if (!blurCache.a || blurCache.a.width !== sw || blurCache.a.height !== sh) { blurCache.a = newCanvas(sw, sh); blurCache.b = newCanvas(sw, sh); }
  const a = blurCache.a.getContext('2d'), b = blurCache.b.getContext('2d');
  a.clearRect(0, 0, sw, sh);
  if (!img || !drawCover(a, img, 0, 0, sw, sh)) placeholderArt(a, 0, 0, sw, sh, t);
  b.clearRect(0, 0, sw, sh); b.filter = 'blur(5px)'; b.drawImage(blurCache.a, -6, -6, sw + 12, sh + 12); b.filter = 'none';
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(blurCache.b, 0, 0, w, h);
  ctx.fillStyle = 'rgba(8,9,12,0.5)'; ctx.fillRect(0, 0, w, h);
  const rg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.75);
  rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
function drawBackground(ctx, p, w, h, img, t, U) {
  const bg = p.bg || 'ciemne';
  if (bg === 'brak') return;
  if (bg === 'rozmyte') { blurredBackdrop(ctx, img, w, h, t, U); return; }
  const base = bg === 'jasne' ? '#e9ebf0' : bg === 'kolor' ? (p.bgColor || '#1d2440') : '#0d0e12';
  const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
  g.addColorStop(0, lighten(base, bg === 'jasne' ? 0.5 : 0.08)); g.addColorStop(1, darken(base, bg === 'jasne' ? 0.1 : 0.35));
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  if (bg !== 'jasne') {
    const rg = ctx.createRadialGradient(w * 0.2, h * 0.1, 0, w * 0.2, h * 0.1, Math.max(w, h) * 0.6);
    rg.addColorStop(0, rgba(p.accent || A, 0.12)); rg.addColorStop(1, rgba(p.accent || A, 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
  }
}

const VP_RELATED = [
  'Światło w małym pokoju – 5 ustawień za grosze | Kadr Studio · 312 tys. wyświetleń',
  'Dźwięk jak ze studia z telefonu? Test trzech mikrofonów | Pracownia Dźwięku · 98 tys. wyświetleń',
  'Montaż w 10 minut: szybki workflow dla początkujących | Kadr Studio · 1,2 mln wyświetleń',
  'Stabilizacja bez gimbala – sprawdzone triki | Ruchomy Obraz · 54 tys. wyświetleń',
  'Kolor filmowy krok po kroku | Barwa i Ton · 201 tys. wyświetleń',
  'Jak napisać scenariusz krótkiego filmu | Opowieści w Kadrze · 77 tys. wyświetleń',
  'Timelapse miasta nocą – od planu do eksportu | Kadr Studio · 143 tys. wyświetleń',
  'Obiektywy stałoogniskowe: który wybrać na start? | Szkło i Światło · 66 tys. wyświetleń',
].join('\n');
const VP_COMMENTS = [
  'Marta K. | Trik z odbiciem światła od sufitu zmienił moje nagrania. Dzięki!',
  'Paweł Montuje | Czekam na odcinek o dźwięku, bo to u mnie największy problem.',
  'Ola Kręci | Konkretnie i bez lania wody. Zapisuję na później.',
].join('\n');

const videoPage = {
  id: 'video-page', name: 'Strona wideo 3D', category: 'Społeczność', defaultDuration: 12,
  params: [
    { key: 'source', label: 'Obraz w odtwarzaczu', type: 'select', default: 'oś', options: [{ value: 'oś', label: 'Bieżący materiał z osi czasu' }, { value: 'plik', label: 'Wybrany plik' }, { value: 'zastępcza', label: 'Grafika zastępcza' }] },
    { key: 'media', label: 'Film w odtwarzaczu (wybrany plik)', type: 'media', default: '', showIf: 'source', showIfValue: 'plik' },
    { key: 'introZoom', label: 'Wejście: odjazd z pełnego kadru', type: 'bool', default: true },
    { key: 'outroZoom', label: 'Wyjście: najazd do pełnego kadru', type: 'bool', default: true },
    { key: 'bg', label: 'Tło', type: 'select', default: 'ciemne', options: [{ value: 'ciemne', label: 'Ciemne' }, { value: 'jasne', label: 'Jasne' }, { value: 'kolor', label: 'Kolor' }, { value: 'rozmyte', label: 'Rozmyty materiał' }, { value: 'brak', label: 'Brak (przezroczyste)' }] },
    { key: 'bgColor', label: 'Kolor tła', type: 'color', default: '#1d2440', showIf: 'bg', showIfValue: 'kolor' },
    { key: 'title', label: 'Tytuł filmu', type: 'text', default: 'Nagrywam film telefonem – 7 trików, które zmieniają wszystko' },
    { key: 'channel', label: 'Kanał', type: 'text', default: 'Kadr Studio' },
    { key: 'logo', label: 'Logo kanału', type: 'media', default: '' },
    { key: 'subs', label: 'Subskrybenci', type: 'number', default: 124000 },
    { key: 'views', label: 'Wyświetlenia', type: 'number', default: 1284503 },
    { key: 'likes', label: 'Polubienia', type: 'number', default: 48200 },
    { key: 'ago', label: 'Kiedy dodano', type: 'text', default: '2 dni temu' },
    { key: 'description', label: 'Opis', type: 'textarea', default: 'W tym odcinku pokazuję, jak ustawić ekspozycję, światło i dźwięk bez drogiego sprzętu. Rozdziały i lista sprzętu w opisie.' },
    { key: 'doSubscribe', label: 'Kliknięcie „Subskrybuj”', type: 'bool', default: true },
    { key: 'doBell', label: 'Kliknięcie dzwonka', type: 'bool', default: true },
    { key: 'doLike', label: 'Polubienie (kciuk z rozbłyskiem)', type: 'bool', default: true },
    { key: 'doComment', label: 'Pisanie komentarza', type: 'bool', default: true },
    { key: 'commentText', label: 'Treść komentarza', type: 'textarea', default: 'Świetny materiał! Trik ze światłem od razu wypróbowany – działa.', showIf: 'doComment' },
    { key: 'commentAuthor', label: 'Autor komentarza', type: 'text', default: 'Ty', showIf: 'doComment' },
    { key: 'commentAvatar', label: 'Avatar autora (opcjonalnie)', type: 'media', default: '', showIf: 'doComment' },
    { key: 'comments', label: 'Inne komentarze (autor | treść w linii)', type: 'textarea', default: VP_COMMENTS },
    { key: 'commentsCount', label: 'Liczba komentarzy', type: 'number', default: 1248, min: 0 },
    { key: 'related', label: 'Proponowane filmy (tytuł w linii, opcjonalnie „| kanał · wyświetlenia”)', type: 'textarea', default: VP_RELATED },
    { key: 'thumb1', label: 'Miniatura 1. propozycji (opcjonalnie)', type: 'media', default: '' },
    { key: 'thumb2', label: 'Miniatura 2. propozycji (opcjonalnie)', type: 'media', default: '' },
    { key: 'thumb3', label: 'Miniatura 3. propozycji (opcjonalnie)', type: 'media', default: '' },
    { key: 'cursor', label: 'Animowany kursor', type: 'bool', default: true },
    { key: 'platform', label: 'Nazwa platformy (makieta)', type: 'text', default: 'Ekran' },
    { key: 'videoLength', label: 'Długość filmu (s)', type: 'number', default: 504, min: 1 },
    { key: 'startAt', label: 'Start odtwarzania (s)', type: 'number', default: 83, min: 0 },
    { key: 'tilt', label: 'Pochylenie 3D', type: 'number', default: 16, min: 0, max: 40 },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
  ],
  draw(ctx, { t, duration, w, h, params: p, getImage, underlay, underlaySize }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const total = Math.max(1, Number(p.videoLength) || 504);
    const likesN = Math.max(0, Math.round(Number(p.likes) || 0));
    // ── obraz odtwarzacza
    const src = p.source || 'oś';
    const under = underlay && imgSize(underlay)[0] ? underlay : null;
    const picked = mediaImage(getImage, p.media);
    const img = src === 'zastępcza' ? null : src === 'plik' ? picked : (under || picked);
    const [iw, ih] = under && underlaySize?.w ? [underlaySize.w, underlaySize.h] : imgSize(img);
    // ── warstwa statyczna (cache wg parametrów)
    const imgs = { logo: mediaImage(getImage, p.logo), thumbs: [p.thumb1, p.thumb2, p.thumb3].map(id => mediaImage(getImage, id)) };
    const pageW = V ? 1000 : 1600, pageH = V ? 1780 : 1000;
    const dW = Math.min(w * (V ? 0.8 : 0.74), (h * 0.76) * pageW / pageH);
    const s0 = dW / pageW;
    // największe potrzebne przybliżenie (pełny kadr / zbliżenia) → rozdzielczość bufora
    const plW = V ? 1000 : 1060, plH = plW * 9 / 16;
    const fa = iw && ih ? iw / ih : 16 / 9;
    const cw = Math.min(w, h * fa), chh = cw / fa;
    const coverZ = Math.max(cw / (plW * s0), chh / (plH * s0));
    const zMax = Math.max(p.introZoom || p.outroZoom ? coverZ : 1, V ? 1.4 : 1.9);
    const cap = V ? 2200 : 3200;
    const bsMax = Math.min(cap / pageW, s0 * zMax * 1.15);
    const sKey = [V, bsMax.toFixed(3), p.title, p.channel, p.subs, p.views, likesN, p.ago, p.description, p.platform, p.related, p.comments, p.commentText, p.commentAuthor, accent,
      !!imgs.logo, ...imgs.thumbs.map(Boolean)].join('\u0001');
    let S = vpStatic.get(sKey);
    if (!S) {
      const meas = newCanvas(4, 4).getContext('2d');
      const L = vpLayout(meas, p, V, likesN);
      const cv = newCanvas(Math.ceil(L.pageW * bsMax), Math.ceil(L.contentH * bsMax));
      const sc = cv.getContext('2d'); sc.setTransform(bsMax, 0, 0, bsMax, 0, 0);
      drawStatic(sc, L, p, accent, imgs);
      S = { L, bs: bsMax, levels: [{ canvas: cv, bs: bsMax }] };
      if (vpStatic.size >= 4) vpStatic.delete(vpStatic.keys().next().value);
      vpStatic.set(sKey, S);
    }
    const L = S.L;
    // ── plan i stany interakcji
    const plan = vpPlan(duration, p);
    const P = plan.phases;
    const st = { accent, likesN, pageA: 1, subK: 0, subPress: 0, subRipple: 0, bellVis: 0, bellOn: 0, bellRot: 0, bellPress: 0, bellBurst: 0, bellRipple: 0,
      liked: 0, likeUp: 0, likeCount: 0, likeBurst: 0, likeRipple: 0, focusK: 0, typed: '', caretOn: true, postActive: 0, postPress: 0, postRipple: 0, posted: 0, hl: 0,
      authorImg: mediaImage(getImage, p.commentAvatar) };
    const press = tc => Math.sin(Math.PI * seg(t, tc - 0.09, tc + 0.11));
    const clicks = [];   // {t, target:'sub'|'bell'|'like'|'input'|'post'}
    let subClick = null;
    if (P.sub) {
      const tc = at(P.sub, 0.85); subClick = tc; clicks.push({ t: tc, target: 'sub' });
      st.subK = seg(t, tc + 0.02, tc + 0.4 * P.sub.k); st.subPress = press(tc); st.subRipple = seg(t, tc, tc + 0.55);
      st.bellVis = ease.outCubic(seg(t, tc + 0.25 * P.sub.k, tc + 0.6 * P.sub.k));
    } else if (P.bell) { st.subK = 1; st.bellVis = 1; }
    if (P.bell) {
      const tc = at(P.bell, 0.62); clicks.push({ t: tc, target: 'bell' });
      st.bellOn = seg(t, tc, tc + 0.22); st.bellPress = press(tc); st.bellRot = wiggle(t, tc, 3.2, 3.2, 0.5);
      st.bellBurst = seg(t, tc, tc + 0.8); st.bellRipple = seg(t, tc, tc + 0.5);
    }
    if (P.like) {
      const tc = at(P.like, 0.8), k = P.like.k; clicks.push({ t: tc, target: 'like' });
      st.liked = seg(t, tc, tc + 0.12); st.likeRipple = seg(t, tc, tc + 0.5);
      const u = t - tc, upT = 0.2 * k;
      st.likeUp = u <= 0 ? 0 : u < upT ? ease.outCubic(u / upT) : 1 - spring((u - upT) / Math.max(0.5, k), 260, 13);
      st.likeBurst = seg(t, tc + 0.12 * k, tc + 0.95 * k);
      st.likeCount = seg(t, tc + 0.1 * k, tc + 0.45 * k);
    }
    let comT = null;
    if (P.comment) {
      const C = P.comment, k = C.k;
      const tField = at(C, 1.1), t0 = at(C, 1.35), t1 = at(C, 1.35 + C.typeDur), tPost = at(C, 1.35 + C.typeDur + 0.7);
      comT = { tField, t0, t1, tPost };
      clicks.push({ t: tField, target: 'input' }, { t: tPost, target: 'post' });
      st.focusK = ease.outCubic(seg(t, tField, tField + 0.25 * k)) * (1 - seg(t, tPost + 0.05, tPost + 0.3 * k));
      const chars = [...String(p.commentText || '')];
      const n = Math.floor(chars.length * seg(t, t0, t1) + 1e-6);
      st.typed = t < tPost + 0.05 ? chars.slice(0, n).join('') : '';
      st.caretOn = (t > t0 && t < t1) || Math.floor((t - tField) * 2.4) % 2 === 0;
      st.postActive = (t > t0 && t < tPost + 0.12) ? 1 : 0;
      st.postPress = press(tPost); st.postRipple = seg(t, tPost, tPost + 0.5);
      st.posted = seg(t, tPost + 0.08 * k, tPost + 0.6 * k);
      st.hl = st.posted > 0 ? 1 - seg(t, tPost + 0.6 * k, tPost + 1.6 * k) : 0;
    }
    // ── kamera
    const tiltMax = (Number(p.tilt ?? 16) * Math.PI) / 180 * (V ? 0.6 : 1);
    const drift = seg(t, 0, duration);
    const OV = tt => { const d = seg(tt, 0, duration); return { fx: pageW / 2 + (0.5 - d) * pageW * 0.025, fy: pageH / 2, Z: lerp(0.97, 1.03, d), th: lerp(1.05, 0.8, d), roll: lerp(-0.034, -0.02, d) * (V ? 0.5 : 1), scroll: 0 }; };
    const zT = V ? 1.32 : 1.75;
    // zbliżenie na punkt treści; środek ograniczony tak, by strona wypełniała kadr (bez pustych pasów)
    const target = (x, y, scroll = 0, Z = zT) => {
      const hv = h / (2 * Z * s0) * 0.94, wv = w / (2 * Z * s0) * 0.9;
      let fy = y - scroll, fx = x;
      fy = pageH > 2 * hv ? clamp(fy, hv, pageH - hv) : pageH / 2;
      fx = pageW > 2 * wv ? clamp(fx, wv, pageW - wv) : pageW / 2;
      return { fx, fy, Z, th: 0.45, roll: -0.012 * (V ? 0.5 : 1), scroll };
    };
    // cele zbliżeń (w jednostkach treści)
    const B = L.sub;
    const rowX = L.player.x + L.player.w / 2; // cały wiersz kanału + akcji w kadrze
    const subX = V ? pageW / 2 : rowX - 60;
    const keys = [{ t: plan.I, s: OV(plan.I) }];
    const push = (tt, s) => { if (tt > keys[keys.length - 1].t + 1e-3) keys.push({ t: tt, s }); };
    if (P.sub) { const s = target(subX, B.y + B.h / 2); push(at(P.sub, 0.5), s); push(P.sub.end - 0.1 * P.sub.k, s); }
    if (P.bell) { const s = target(subX + (V ? 0 : 50), B.y + B.h / 2); push(at(P.bell, 0.42), s); push(P.bell.end - 0.1 * P.bell.k, s); }
    if (P.like) { const s = target(V ? pageW / 2 : rowX + 80, L.like.y + L.like.h / 2); push(at(P.like, 0.5), s); push(P.like.end - 0.1 * P.like.k, s); }
    if (P.comment) {
      const iy = L.input.y + (V ? 60 : 40);
      const scroll = clamp(iy - L.pageH * (V ? 0.42 : 0.4), 0, L.maxScroll);
      const s1 = target(L.input.x + L.input.w * (V ? 0.5 : 0.42), iy, scroll, V ? 1.25 : 1.6);
      const s2 = target(s1.fx, iy + L.newItem.h * 0.45, scroll, V ? 1.22 : 1.5);
      push(at(P.comment, 0.85), s1); push(comT.tPost, s1); push(P.comment.end - 0.1 * P.comment.k, s2);
    }
    const midEnd = duration - plan.O;
    if (plan.list.length) push(Math.min(midEnd, plan.lastEnd + 0.85 * plan.k), OV(Math.min(midEnd, plan.lastEnd + 0.85 * plan.k)));
    push(midEnd, OV(midEnd));
    let cam = camAt(keys, t);
    // wejście / wyjście: pełny kadr ↔ odtwarzacz
    const FULL = { fx: L.player.x + L.player.w / 2, fy: L.player.y + L.player.h / 2, Z: coverZ, th: 0, roll: 0, scroll: 0 };
    let kFull = 0;
    if (p.introZoom) kFull = Math.max(kFull, 1 - ease.inOutCubic(seg(t, 0.12 * Math.min(1, plan.I), plan.I)));
    if (p.outroZoom) kFull = Math.max(kFull, ease.inOutCubic(seg(t, midEnd, duration - 0.08)));
    if (kFull > 0) cam = camLerp(cam, FULL, kFull);
    // bez odjazdu/najazdu: wejście sprężyną, wyjście zanikiem
    let appear = 1, outA = 1;
    if (!p.introZoom) { const k = spring(t, 90, 13); appear = clamp(k * 1.6); cam = { ...cam, Z: cam.Z * lerp(0.84, 1, clamp(k, 0, 1.1)), fy: cam.fy - (1 - k) * pageH * 0.18 }; }
    if (!p.outroZoom) { const o = ease.inCubic(seg(t, midEnd, duration)); outA = 1 - o; cam = { ...cam, Z: cam.Z * (1 - o * 0.06) }; }
    const pageA = smoothstep(0.0, 0.4, 1 - kFull);
    const bgA = smoothstep(0.02, 0.55, 1 - kFull) * (p.introZoom ? 1 : appear) * (p.outroZoom ? 1 : outA);
    st.pageA = 1; // krycie nakłada maska po złożeniu bufora
    const ctrlA = smoothstep(0.35, 0.8, 1 - kFull);
    // ── tło
    if (bgA > 0.002) { ctx.save(); ctx.globalAlpha = bgA; drawBackground(ctx, p, w, h, img, t, U); ctx.restore(); }
    // ── bufor strony: statyka + animacja (rozdzielczość wg przybliżenia)
    const theta = -tiltMax * cam.th;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    const bs = Math.min(S.bs, s0 * cam.Z * (1 + 0.3 * Math.abs(sinT)));
    const bw = Math.ceil(pageW * bs), bh = Math.ceil(pageH * bs);
    const buf = vpBuffer(V ? 'm' : 'd', Math.ceil(pageW * S.bs), Math.ceil(pageH * S.bs));
    const c = buf.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.clearRect(0, 0, bw + 2, bh + 2);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'medium';
    c.setTransform(bs, 0, 0, bs, 0, 0);
    c.save();
    roundRect(c, 0, 0, pageW, pageH, L.R * clamp(pageA * 1.5)); c.clip();
    const scroll = cam.scroll;
    // treść statyczna (z przesunięciem pod nowy komentarz w układzie pionowym)
    c.globalAlpha = 1;
    const shift = L.split != null ? L.newItem.h * ease.inOutCubic(st.posted) : 0;
    const visTop = scroll, visBot = scroll + pageH;
    // poziom „mipmapy” warstwy statycznej: najmniejszy nie mniejszy niż bieżąca skala (≤ 2× zmniejszenia)
    let lv = S.levels[0];
    for (let i = 1; ; i++) {
      if (lv.bs / 2 < bs * 0.98 || lv.bs / 2 < 0.2) break;
      if (!S.levels[i]) {
        const prev = S.levels[i - 1], cv2 = newCanvas(Math.ceil(prev.canvas.width / 2), Math.ceil(prev.canvas.height / 2));
        const c2 = cv2.getContext('2d'); c2.imageSmoothingQuality = 'high'; c2.drawImage(prev.canvas, 0, 0, cv2.width, cv2.height);
        S.levels[i] = { canvas: cv2, bs: prev.bs * cv2.width / prev.canvas.width };
      }
      lv = S.levels[i];
    }
    const blit = (y0, y1, dy) => {
      const a = Math.max(y0, visTop - dy), b = Math.min(y1, visBot - dy);
      if (b <= a) return;
      c.drawImage(lv.canvas, 0, a * lv.bs, pageW * lv.bs, (b - a) * lv.bs, 0, a + dy - scroll, pageW, b - a);
    };
    if (L.split != null) { blit(0, L.split, 0); blit(L.split, L.contentH, shift); } else blit(0, L.contentH, 0);
    c.save(); c.translate(0, -scroll);
    if (L.split != null && shift > 0) { c.fillStyle = PAGE_BG; c.fillRect(0, L.split, pageW, shift); }
    // odtwarzacz (zawsze pełna krycie – to on staje się pełnym kadrem)
    c.globalAlpha = 1;
    const pl = L.player;
    drawPlayer(c, pl.x, pl.y, pl.w, pl.h, pl.r * clamp(pageA * 1.5), img, t, accent, Math.min(total, (Number(p.startAt) || 0) + t), total, ctrlA);
    drawDynamic(c, L, p, st);
    c.restore();
    drawTopBar(c, L, p, accent);
    c.restore();
    // krycie strony poza odtwarzaczem (wejście/wyjście): wycięcie maską, bo ikony same ustawiają globalAlpha
    if (pageA < 0.999) {
      c.save(); c.globalCompositeOperation = 'destination-out'; c.globalAlpha = 1 - pageA;
      c.beginPath(); c.rect(-1, -1, pageW + 2, pageH + 2);
      const py0 = pl.y - scroll; c.rect(pl.x, py0, pl.w, pl.h);
      c.fill('evenodd'); c.restore();
    }
    // ── rzut perspektywiczny
    const Wd = pageW * s0, Hd = pageH * s0, f = Wd * 1.7;
    const proj = (ux, uy) => { const x = (ux - pageW / 2) * s0; const s = f / (f + x * sinT); return [x * cosT * s, (uy - pageH / 2) * s0 * s, s]; };
    const Pf = proj(cam.fx, cam.fy);
    const Z = cam.Z;
    const toScreen = (ux, uy) => { const [x, y] = proj(ux, uy); const dx = (x - Pf[0]) * Z, dy = (y - Pf[1]) * Z; const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll); return [w / 2 + dx * cr - dy * sr, h / 2 + dx * sr + dy * cr]; };
    ctx.save();
    ctx.globalAlpha = (p.introZoom ? 1 : appear) * outA;
    ctx.translate(w / 2, h / 2); ctx.rotate(cam.roll); ctx.scale(Z, Z); ctx.translate(-Pf[0], -Pf[1]);
    const [xl, , sl] = proj(0, 0), [xr, , sr] = proj(pageW, 0);
    const quad = () => { ctx.beginPath(); ctx.moveTo(xl, -Hd / 2 * sl); ctx.lineTo(xr, -Hd / 2 * sr); ctx.lineTo(xr, Hd / 2 * sr); ctx.lineTo(xl, Hd / 2 * sl); ctx.closePath(); };
    if (pageA > 0.01) { // cień: gotowy rozmyty „duszek” (tańszy niż shadowBlur na dużym czworokącie)
      const sh = shadowSprite();
      ctx.save(); ctx.globalAlpha *= pageA * (p.bg === 'jasne' ? 0.55 : 0.9);
      const ox = 30 * U / Z, oy = 50 * U / Z, ex = 90 * U / Z;
      const top = Math.min(-Hd / 2 * sl, -Hd / 2 * sr), bot = Math.max(Hd / 2 * sl, Hd / 2 * sr);
      ctx.drawImage(sh, xl - ex + ox, top - ex + oy, xr - xl + ex * 2, bot - top + ex * 2);
      ctx.restore();
    }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    if (Math.abs(sinT) < 1e-4) ctx.drawImage(buf, 0, 0, bw, bh, -Wd / 2, -Hd / 2, Wd, Hd);
    else {
      const N = Math.max(24, Math.min(200, Math.round(Wd * Z / 14)));
      const cr = Math.cos(cam.roll), margin = w * 0.08 + Hd * Z * Math.abs(Math.sin(cam.roll));
      for (let i = 0; i < N; i++) {
        const u0 = i / N, u1 = (i + 1) / N;
        const [x0] = proj(u0 * pageW, 0), [x1] = proj(u1 * pageW, 0), [, , sm] = proj((u0 + u1) / 2 * pageW, 0);
        const sx0 = w / 2 + (x0 - Pf[0]) * Z * cr, sx1 = w / 2 + (x1 - Pf[0]) * Z * cr;
        if (sx1 < -margin || sx0 > w + margin) continue;
        const hh = Hd * sm;
        ctx.drawImage(buf, u0 * bw, 0, (u1 - u0) * bw, bh, x0, -hh / 2, x1 - x0 + 0.7 / Z, hh);
      }
    }
    if (pageA > 0.01) { // połysk
      ctx.save(); quad(); ctx.clip();
      const gx = lerp(xl, xr, lerp(-0.3, 1.3, seg(t, plan.I * 0.6, plan.I * 0.6 + 2.2)));
      const g = ctx.createLinearGradient(gx - Wd * 0.25, -Hd / 2, gx + Wd * 0.25, Hd / 2);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${0.07 * pageA})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(xl, -Hd, xr - xl, Hd * 2);
      ctx.restore();
    }
    ctx.restore();
    // ── przy innych proporcjach materiału: dokładny pełny kadr przenika się z odtwarzaczem
    if (img && kFull > 0.5 && Math.abs(fa - 16 / 9) > 0.03) {
      ctx.save(); ctx.globalAlpha = smoothstep(0.6, 1, kFull);
      ctx.drawImage(img, (w - cw) / 2, (h - chh) / 2, cw, chh);
      ctx.restore();
    }
    // ── kursor (płaski, na wierzchu; jedzie razem ze stroną)
    if (p.cursor && clicks.length) {
      const pos = { sub: () => L._subBtn, bell: () => L._bell, like: () => L._likeBtn, input: () => L._input, post: () => L._post };
      const pts = clicks.map(cl => ({ t: cl.t, ...pos[cl.target]() }));
      // punkt wejścia i wyjścia (poza celem, w prawo-dół)
      const first = pts[0], last = pts[pts.length - 1];
      const off = V ? [260, 420] : [380, 300];
      const wps = [{ t: first.t - 0.95 * plan.k, x: first.x + off[0], y: first.y + off[1] }, ...pts, { t: last.t + 0.9 * plan.k, x: last.x + off[0], y: last.y + off[1] }];
      if (comT) { // podczas pisania kursor odsuwa się z pola
        const i = wps.findIndex(q => Math.abs(q.t - comT.tField) < 1e-6);
        const rx = L.input.fx + L.input.fw * (V ? 0.62 : 0.55), ry = L.cHead.y + L.cHead.size * 0.6;
        if (i >= 0) wps.splice(i + 1, 0, { t: comT.t0 + 0.15, x: rx, y: ry }, { t: comT.t1 - 0.05, x: rx + (V ? 16 : 14), y: ry + (V ? 6 : 4) });
      }
      const vis = seg(t, wps[0].t - 0.25, wps[0].t + 0.15) * (1 - seg(t, wps[wps.length - 1].t - 0.35, wps[wps.length - 1].t));
      if (vis > 0.001) {
        let cx = wps[0].x, cy = wps[0].y;
        for (let i = 1; i < wps.length; i++) {
          const a = wps[i - 1], b = wps[i];
          if (t >= b.t) { cx = b.x; cy = b.y; continue; }
          const mv = Math.min(b.t - a.t, 0.62 * plan.k);
          const k = ease.inOutCubic(seg(t, b.t - mv - 0.06, b.t - 0.06));
          const bend = 0.18 * (i % 2 ? 1 : -1);
          const mx = (a.x + b.x) / 2 + bend * (b.y - a.y), my = (a.y + b.y) / 2 - bend * (b.x - a.x);
          cx = (1 - k) * (1 - k) * a.x + 2 * (1 - k) * k * mx + k * k * b.x; cy = (1 - k) * (1 - k) * a.y + 2 * (1 - k) * k * my + k * k * b.y;
          break;
        }
        const [sx, sy] = toScreen(cx, cy - scroll);
        const pr = Math.max(0, ...clicks.map(cl => press(cl.t)));
        const size = clamp(34 * s0 * Z * (V ? 1.25 : 1), 46 * U, 84 * U);
        ctx.save(); ctx.globalAlpha = vis * pageA; drawCursor(ctx, sx, sy, size, { press: pr }); ctx.restore();
      }
    }
  },
};

export const SOCIAL_TEMPLATES = [counter, subscribe, channelBadge, videoPage];
