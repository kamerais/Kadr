// Kadr – pakiet tytułów i belek (lower thirds) z edytowalnym tekstem, krojem, kolorami i położeniem.
// Wszystkie rysują się deterministycznie od t; tekst edytujesz w zakładce Szablon albo dwuklikiem na podglądzie.
import {
  FONT, SERIF, PALETTE, clamp, lerp, seg, ease, spring, rgba, mixColor, isLight,
  unit, isVertical, roundRect, fillRound, font, ellipsize, wrapText, fitFont,
} from './anim.js';

const A = PALETTE.accent;
const MONO = "'JetBrains Mono', 'Cascadia Mono', Consolas, 'DejaVu Sans Mono', monospace";
const COND = "'Bahnschrift Condensed', 'Arial Narrow', 'Roboto Condensed', 'Liberation Sans Narrow', Inter, sans-serif";
const FAMILIES = { sans: FONT, serif: SERIF, mono: MONO, cond: COND };
const familyOf = p => FAMILIES[p.font] || FONT;

// wspólne parametry
const P_FONT = { key: 'font', label: 'Krój', type: 'select', default: 'sans', options: [
  { value: 'sans', label: 'Bezszeryfowy' }, { value: 'serif', label: 'Szeryfowy' }, { value: 'cond', label: 'Wąski' }, { value: 'mono', label: 'Maszynowy' }] };
const P_SIZE = { key: 'size', label: 'Wielkość (%)', type: 'number', default: 100, min: 50, max: 200 };
const P_SIDE = { key: 'side', label: 'Położenie', type: 'select', default: 'lewo', options: [
  { value: 'lewo', label: 'Lewy dół' }, { value: 'prawo', label: 'Prawy dół' }, { value: 'srodek', label: 'Środek dołu' }, { value: 'gora', label: 'Lewa góra' }] };
const P_TEXTCOL = { key: 'textColor', label: 'Kolor tekstu', type: 'color', default: '#ffffff' };

/** Obwiednia wejścia/wyjścia z kompresją dla krótkich klipów. */
function life(t, duration, inDur = 0.8, outDur = 0.55) {
  const k = Math.min(1, duration / (inDur + outDur + 0.4));
  return { i: t / k, o: seg(t, duration - outDur * k, duration), k };
}
/** Prostokąt bloku belki wg położenia. */
function anchor(side, w, h, bw, bh, U, V) {
  const mx = w * (V ? 0.07 : 0.06), my = h * (V ? 0.22 : 0.1);
  if (side === 'prawo') return { x: w - mx - bw, y: h - my - bh, align: 'right' };
  if (side === 'srodek') return { x: (w - bw) / 2, y: h - my - bh, align: 'center' };
  if (side === 'gora') return { x: mx, y: h * (V ? 0.1 : 0.08), align: 'left' };
  return { x: mx, y: h - my - bh, align: 'left' };
}
const sc = p => clamp((+p.size || 100) / 100, 0.3, 3);
const shadow = (ctx, U, a = 0.45, blur = 22) => { ctx.shadowColor = `rgba(0,0,0,${a})`; ctx.shadowBlur = blur * U; ctx.shadowOffsetY = 4 * U; };
const noShadow = ctx => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; };

// ════════════════════════════ BELKA Z PASKIEM ════════════════════════════
const ltStripe = {
  id: 'lt-pasek', name: 'Belka z paskiem', category: 'Belki', defaultDuration: 5,
  params: [
    { key: 'name', label: 'Imię i nazwisko', type: 'text', default: 'Marta Zielińska' },
    { key: 'role', label: 'Opis', type: 'text', default: 'Fotografka przyrody' },
    { key: 'accent', label: 'Kolor paska', type: 'color', default: A }, P_TEXTCOL, P_FONT, P_SIZE, P_SIDE,
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p);
    const { i, o } = life(t, duration);
    const nS = 58 * U, rS = 30 * U, padX = 30 * U;
    ctx.font = font(750, nS, fam); const nW = ctx.measureText(p.name || '').width;
    ctx.font = font(500, rS, fam); const rW = ctx.measureText(p.role || '').width;
    const maxW = w * (V ? 0.86 : 0.62);
    const bw = Math.min(maxW, Math.max(nW, rW) + padX * 2), bh = nS * 1.55 + (p.role ? rS * 1.7 : 0);
    const a = anchor(p.side, w, h, bw, bh, U, V);
    const outK = ease.inCubic(o);
    // pasek: rośnie od krawędzi, potem tekst wysuwa się spod maski
    const sp = ease.outExpo(seg(i, 0, 0.55)) * (1 - outK);
    const barW = 8 * U;
    const fromRight = a.align === 'right';
    ctx.save();
    shadow(ctx, U, 0.35, 26);
    ctx.fillStyle = 'rgba(12,13,17,0.78)';
    const bgW = bw * ease.outCubic(seg(i, 0.12, 0.7)) * (1 - ease.inCubic(seg(o, 0.3, 1)));
    roundRect(ctx, fromRight ? a.x + bw - bgW : a.x, a.y, bgW, bh, 6 * U); ctx.fill();
    noShadow(ctx);
    ctx.fillStyle = p.accent || A;
    const barH = bh * sp;
    ctx.fillRect(fromRight ? a.x + bw - barW : a.x, a.y + (bh - barH) / 2, barW, barH);
    // tekst
    ctx.beginPath(); ctx.rect(a.x + barW, a.y, bw - barW, bh); ctx.clip();
    const tx = ease.outCubic(seg(i, 0.25, 0.85)), tr = ease.outCubic(seg(i, 0.4, 1));
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = fromRight ? 'right' : 'left';
    const x0 = fromRight ? a.x + bw - barW - padX : a.x + barW + padX;
    const dir = fromRight ? 1 : -1;
    ctx.globalAlpha = 1 - outK;
    ctx.fillStyle = p.textColor || '#fff'; ctx.font = font(750, nS, fam);
    ctx.fillText(ellipsize(ctx, p.name || '', bw - padX * 2), x0 + dir * (1 - tx) * 60 * U, a.y + nS * 1.18);
    if (p.role) {
      ctx.globalAlpha = (1 - outK) * tr;
      ctx.fillStyle = mixColor(p.textColor || '#ffffff', '#8a90a0', 0.35); ctx.font = font(500, rS, fam);
      ctx.fillText(ellipsize(ctx, p.role, bw - padX * 2), x0 + dir * (1 - tr) * 40 * U, a.y + nS * 1.5 + rS * 1.05);
    }
    ctx.restore();
  },
};

// ════════════════════════════ BELKA – KARTA Z INICJAŁAMI ════════════════════════════
const ltCard = {
  id: 'lt-karta', name: 'Belka – karta z inicjałami', category: 'Belki', defaultDuration: 5,
  params: [
    { key: 'name', label: 'Imię i nazwisko', type: 'text', default: 'Tomasz Wrona' },
    { key: 'role', label: 'Opis', type: 'text', default: 'Mechanik, 20 lat w zawodzie' },
    { key: 'handle', label: 'Nick / strona (opcjonalnie)', type: 'text', default: '@tomek.garaz' },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: PALETTE.accent2 }, P_TEXTCOL, P_FONT, P_SIZE, P_SIDE,
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p), acc = p.accent || PALETTE.accent2;
    const { i, o } = life(t, duration, 0.9);
    const nS = 46 * U, rS = 27 * U, hS = 24 * U, av = 92 * U, pad = 22 * U;
    ctx.font = font(700, nS, fam); const nW = ctx.measureText(p.name || '').width;
    ctx.font = font(500, rS, fam); const rW = ctx.measureText(p.role || '').width;
    ctx.font = font(600, hS, fam); const hW = p.handle ? ctx.measureText(p.handle).width + 26 * U : 0;
    const bw = Math.min(w * (V ? 0.88 : 0.6), av + pad * 3 + Math.max(nW, rW, hW)), bh = av + pad * 2;
    const a = anchor(p.side, w, h, bw, bh, U, V);
    const k = spring(i - 0.05, 190, 18), outK = ease.inBack(seg(o, 0, 1), 1.4);
    ctx.save();
    ctx.globalAlpha = clamp(k * 2) * (1 - ease.inQuad(o));
    ctx.translate(a.x + bw / 2, a.y + bh / 2 + (1 - k) * 40 * U + outK * 30 * U);
    ctx.scale(lerp(0.9, 1, clamp(k)), lerp(0.9, 1, clamp(k)));
    ctx.translate(-bw / 2, -bh / 2);
    shadow(ctx, U, 0.4, 34);
    const g = ctx.createLinearGradient(0, 0, bw, bh);
    g.addColorStop(0, 'rgba(30,33,41,0.92)'); g.addColorStop(1, 'rgba(18,20,25,0.92)');
    roundRect(ctx, 0, 0, bw, bh, 18 * U); ctx.fillStyle = g; ctx.fill();
    noShadow(ctx);
    ctx.strokeStyle = rgba(acc, 0.35); ctx.lineWidth = 1.5 * U; ctx.stroke();
    // awatar z inicjałami
    const cx = pad + av / 2, cy = bh / 2, ap = ease.outBack(seg(i, 0.15, 0.7), 2);
    ctx.save(); ctx.translate(cx, cy); ctx.scale(ap, ap);
    const ag = ctx.createLinearGradient(-av / 2, -av / 2, av / 2, av / 2);
    ag.addColorStop(0, acc); ag.addColorStop(1, mixColor(acc, PALETTE.accent3, 0.6));
    ctx.beginPath(); ctx.arc(0, 0, av / 2, 0, Math.PI * 2); ctx.fillStyle = ag; ctx.fill();
    const ini = String(p.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0].toUpperCase()).join('');
    ctx.fillStyle = isLight(acc) ? '#14161b' : '#fff'; ctx.font = font(800, av * 0.38, fam); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(ini, 0, av * 0.02);
    ctx.restore();
    // teksty
    const tx = av + pad * 2, maxT = bw - tx - pad;
    const e1 = ease.outCubic(seg(i, 0.3, 0.8)), e2 = ease.outCubic(seg(i, 0.42, 0.92)), e3 = ease.outCubic(seg(i, 0.55, 1.05));
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const lines = p.handle ? 3 : 2, top = (bh - (nS + rS * 1.4 + (p.handle ? hS * 1.9 : 0))) / 2;
    ctx.globalAlpha *= 1; ctx.fillStyle = p.textColor || '#fff'; ctx.font = font(700, nS, fam);
    ctx.save(); ctx.globalAlpha *= e1; ctx.fillText(ellipsize(ctx, p.name || '', maxT), tx + (1 - e1) * 24 * U, top + nS * 0.9); ctx.restore();
    ctx.save(); ctx.globalAlpha *= e2; ctx.font = font(500, rS, fam); ctx.fillStyle = PALETTE.text1;
    ctx.fillText(ellipsize(ctx, p.role || '', maxT), tx + (1 - e2) * 24 * U, top + nS + rS * 1.25); ctx.restore();
    if (p.handle && lines === 3) {
      ctx.save(); ctx.globalAlpha *= e3; ctx.font = font(600, hS, fam);
      const hw = Math.min(maxT, ctx.measureText(p.handle).width + 26 * U), hy = top + nS + rS * 1.6;
      fillRound(ctx, tx + (1 - e3) * 24 * U, hy, hw, hS * 1.55, hS * 0.78, rgba(acc, 0.18));
      ctx.fillStyle = acc; ctx.textBaseline = 'middle';
      ctx.fillText(ellipsize(ctx, p.handle, hw - 26 * U), tx + 13 * U + (1 - e3) * 24 * U, hy + hS * 0.8);
      ctx.restore();
    }
    ctx.restore();
  },
};

// ════════════════════════════ BELKA MINIMALISTYCZNA ════════════════════════════
const ltMinimal = {
  id: 'lt-minimal', name: 'Belka minimalistyczna', category: 'Belki', defaultDuration: 5,
  params: [
    { key: 'name', label: 'Imię i nazwisko', type: 'text', default: 'Ola Nowak' },
    { key: 'role', label: 'Opis', type: 'text', default: 'Architektka wnętrz' },
    { key: 'accent', label: 'Kolor linii', type: 'color', default: '#ffffff' }, P_TEXTCOL, P_FONT, P_SIZE, P_SIDE,
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p);
    const { i, o } = life(t, duration, 1.0, 0.6);
    const nS = 54 * U, rS = 26 * U, gap = 22 * U;
    ctx.font = font(300, nS, fam); const nW = ctx.measureText(p.name || '').width;
    ctx.font = font(600, rS, fam); ctx.letterSpacing = `${rS * 0.22}px`; const rW = ctx.measureText((p.role || '').toUpperCase()).width; ctx.letterSpacing = '0px';
    const bw = Math.min(w * 0.8, Math.max(nW, rW) + gap + 4 * U), bh = nS * 1.25 + rS * 1.8;
    const a = anchor(p.side, w, h, bw, bh, U, V);
    const right = a.align === 'right';
    const lp = ease.inOutCubic(seg(i, 0, 0.6)), lo = ease.inOutCubic(seg(o, 0.4, 1));
    const lineX = right ? a.x + bw : a.x;
    ctx.save();
    shadow(ctx, U, 0.5, 18);
    ctx.fillStyle = p.accent || '#fff';
    const lh = bh * lp * (1 - lo);
    ctx.fillRect(lineX - 1.5 * U, a.y + bh - lh, 3 * U, lh);
    // tekst odsłaniany zza linii
    const rev = ease.outQuart(seg(i, 0.45, 1.15)) * (1 - ease.inCubic(seg(o, 0, 0.6)));
    ctx.beginPath();
    if (right) ctx.rect(lineX - gap - bw, a.y - 10 * U, bw, bh + 20 * U); else ctx.rect(lineX + gap / 2, a.y - 10 * U, bw, bh + 20 * U);
    ctx.clip();
    const off = (1 - rev) * (bw * 0.6) * (right ? 1 : -1);
    ctx.textAlign = right ? 'right' : 'left'; ctx.textBaseline = 'alphabetic';
    const tx = right ? lineX - gap : lineX + gap;
    ctx.fillStyle = p.textColor || '#fff'; ctx.font = font(300, nS, fam);
    ctx.fillText(p.name || '', tx + off, a.y + nS);
    ctx.font = font(600, rS, fam); ctx.letterSpacing = `${rS * 0.22}px`;
    ctx.fillStyle = mixColor(p.textColor || '#ffffff', '#9aa0ae', 0.3);
    ctx.fillText((p.role || '').toUpperCase(), tx + off * 1.25, a.y + nS * 1.25 + rS * 1.15);
    ctx.restore();
  },
};

// ════════════════════════════ BELKA DWUKOLOROWA ════════════════════════════
const ltDuo = {
  id: 'lt-dwukolor', name: 'Belka dwukolorowa', category: 'Belki', defaultDuration: 5,
  params: [
    { key: 'name', label: 'Imię i nazwisko', type: 'text', default: 'KUBA LEŚNIAK' },
    { key: 'role', label: 'Opis', type: 'text', default: 'zawodnik enduro · 3. miejsce w PP' },
    { key: 'accent', label: 'Kolor górnego bloku', type: 'color', default: '#ffc857' },
    { key: 'accent2', label: 'Kolor dolnego bloku', type: 'color', default: '#16181d' },
    P_FONT, P_SIZE, P_SIDE,
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p);
    const { i, o } = life(t, duration);
    const nS = 60 * U, rS = 30 * U, px = 26 * U;
    ctx.font = font(900, nS, fam); const nW = ctx.measureText(p.name || '').width + px * 2;
    ctx.font = font(600, rS, fam); const rW = ctx.measureText(p.role || '').width + px * 2;
    const maxW = w * (V ? 0.9 : 0.7);
    const w1 = Math.min(maxW, nW), w2 = Math.min(maxW, rW), h1 = nS * 1.45, h2 = rS * 1.8;
    const bw = Math.max(w1, w2), bh = h1 + h2;
    const a = anchor(p.side, w, h, bw, bh, U, V);
    const right = a.align === 'right', mid = a.align === 'center';
    const xOf = ww => right ? a.x + bw - ww : mid ? a.x + (bw - ww) / 2 : a.x;
    const c1 = p.accent || '#ffc857', c2 = p.accent2 || '#16181d';
    const s1 = ease.outExpo(seg(i, 0, 0.5)) * (1 - ease.inExpo(seg(o, 0.35, 1)));
    const s2 = ease.outExpo(seg(i, 0.15, 0.65)) * (1 - ease.inExpo(seg(o, 0, 0.7)));
    ctx.save();
    shadow(ctx, U, 0.35, 20);
    // blok 1 (skew)
    const draw = (x, y, ww, hh, s, col, text, size, weight, textCol) => {
      if (s <= 0) return;
      ctx.save();
      const cw = ww * s;
      ctx.beginPath();
      const k = 12 * U;
      const x0 = right ? x + ww - cw : mid ? x + (ww - cw) / 2 : x;
      ctx.moveTo(x0 + k, y); ctx.lineTo(x0 + cw, y); ctx.lineTo(x0 + cw - k, y + hh); ctx.lineTo(x0, y + hh); ctx.closePath();
      ctx.fillStyle = col; ctx.fill();
      ctx.clip(); noShadow(ctx);
      ctx.fillStyle = textCol; ctx.font = font(weight, size, fam); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(ellipsize(ctx, text, ww - px * 2), x + px, y + hh / 2 + size * 0.04);
      ctx.restore();
    };
    draw(xOf(w1), a.y, w1, h1, s1, c1, p.name || '', nS, 900, isLight(c1) ? '#111318' : '#fff');
    draw(xOf(w2) + (right ? -10 * U : 10 * U), a.y + h1, w2, h2, s2, c2, p.role || '', rS, 600, isLight(c2) ? '#111318' : '#fff');
    ctx.restore();
  },
};

// ════════════════════════════ PODPIS ROZMÓWCY (WYWIAD / PODCAST) ════════════════════════════
const ltInterview = {
  id: 'lt-wywiad', name: 'Podpis rozmówcy (wywiad)', category: 'Belki', defaultDuration: 6,
  params: [
    { key: 'name', label: 'Imię i nazwisko', type: 'text', default: 'dr Anna Maj' },
    { key: 'role', label: 'Funkcja', type: 'text', default: 'ekonomistka, Uniwersytet Gdański' },
    { key: 'topic', label: 'Temat (plakietka)', type: 'text', default: 'CENY MIESZKAŃ' },
    { key: 'live', label: 'Kropka „na żywo”', type: 'bool', default: false },
    { key: 'accent', label: 'Kolor plakietki', type: 'color', default: PALETTE.danger }, P_TEXTCOL, P_FONT, P_SIZE, P_SIDE,
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p), acc = p.accent || PALETTE.danger;
    const { i, o } = life(t, duration, 1.0);
    const nS = 50 * U, rS = 28 * U, tS = 24 * U, pad = 26 * U;
    ctx.font = font(700, nS, fam); const nW = ctx.measureText(p.name || '').width;
    ctx.font = font(500, rS, fam); const rW = ctx.measureText(p.role || '').width;
    ctx.font = font(800, tS, fam); const tW = p.topic ? ctx.measureText(p.topic).width + (p.live ? 34 * U : 0) + 28 * U : 0;
    const bw = Math.min(w * (V ? 0.9 : 0.66), Math.max(nW, rW) + pad * 2), bh = nS * 1.4 + rS * 1.6;
    const th = p.topic ? tS * 1.7 : 0;
    const a = anchor(p.side, w, h, Math.max(bw, tW), bh + th, U, V);
    const right = a.align === 'right';
    const bx = right ? a.x + Math.max(bw, tW) - bw : a.x;
    const s = ease.outQuint(seg(i, 0.1, 0.7)), out = ease.inExpo(seg(o, 0, 1));
    ctx.save();
    ctx.globalAlpha = 1 - out;
    // plakietka tematu
    if (p.topic) {
      const tp = ease.outBack(seg(i, 0, 0.45), 1.6);
      const tx = right ? a.x + Math.max(bw, tW) - tW : a.x;
      ctx.save(); ctx.translate(tx, a.y); ctx.scale(1, clamp(tp, 0, 1.2));
      fillRound(ctx, 0, 0, tW, th, 4 * U, acc);
      ctx.fillStyle = isLight(acc) ? '#111318' : '#fff'; ctx.font = font(800, tS, fam); ctx.textBaseline = 'middle';
      let x = 14 * U;
      if (p.live) { const pulse = 0.55 + 0.45 * Math.sin(t * 6); ctx.globalAlpha *= 1; ctx.beginPath(); ctx.arc(x + 8 * U, th / 2, 7 * U, 0, Math.PI * 2); ctx.fillStyle = `rgba(255,255,255,${pulse})`; ctx.fill(); x += 34 * U; ctx.fillStyle = isLight(acc) ? '#111318' : '#fff'; }
      ctx.fillText(p.topic, x, th / 2 + tS * 0.05);
      ctx.restore();
    }
    // główny blok
    const y = a.y + th;
    ctx.save();
    ctx.beginPath(); ctx.rect(bx, y, bw * s, bh); ctx.clip();
    shadow(ctx, U, 0.3, 24);
    ctx.fillStyle = 'rgba(250,250,252,0.96)'; ctx.fillRect(bx, y, bw, bh);
    noShadow(ctx);
    ctx.fillStyle = acc; ctx.fillRect(bx, y + bh - 5 * U, bw, 5 * U);
    const tc = p.textColor && p.textColor.toLowerCase() !== '#ffffff' ? p.textColor : '#14161b';
    ctx.fillStyle = tc; ctx.font = font(700, nS, fam); ctx.textBaseline = 'alphabetic';
    const tp = ease.outCubic(seg(i, 0.35, 0.95));
    ctx.fillText(ellipsize(ctx, p.name || '', bw - pad * 2), bx + pad + (1 - tp) * 30 * U, y + nS * 1.12);
    ctx.fillStyle = mixColor(tc, '#ffffff', 0.35); ctx.font = font(500, rS, fam);
    ctx.fillText(ellipsize(ctx, p.role || '', bw - pad * 2), bx + pad + (1 - tp) * 50 * U, y + nS * 1.3 + rS * 1.05);
    ctx.restore();
    ctx.restore();
  },
};

// ════════════════════════════ TYTUŁ KINOWY ════════════════════════════
const ttCinema = {
  id: 'tt-kinowy', name: 'Tytuł kinowy', category: 'Tytuły', defaultDuration: 6,
  params: [
    { key: 'text', label: 'Tytuł', type: 'text', default: 'OSTATNI ZJAZD' },
    { key: 'sub', label: 'Nad tytułem', type: 'text', default: 'film dokumentalny' },
    { key: 'credit', label: 'Pod tytułem', type: 'text', default: 'reż. Kadr Studio · 2026' },
    P_TEXTCOL, { ...P_FONT, default: 'serif' }, P_SIZE,
    { key: 'background', label: 'Tło', type: 'select', default: 'brak', options: [{ value: 'brak', label: 'Przezroczyste' }, { value: 'czern', label: 'Czerń z winietą' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p), col = p.textColor || '#fff';
    const { i, o } = life(t, duration, 2.2, 1.1);
    ctx.save();
    if (p.background === 'czern') {
      ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.6);
      g.addColorStop(0, 'rgba(40,42,50,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    const fade = ease.inOutQuad(seg(i, 0, 1.4)) * (1 - ease.inOutQuad(o));
    const track = lerp(0.55, 0.22, ease.outCubic(seg(i, 0, 2.6)));
    let size = (V ? 96 : 120) * U;
    ctx.font = font(400, size, fam); ctx.letterSpacing = `${size * track}px`;
    const tw = ctx.measureText(p.text || '').width, maxW = w * 0.88;
    if (tw > maxW) { size *= maxW / tw; ctx.font = font(400, size, fam); ctx.letterSpacing = `${size * track}px`; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = fade; ctx.fillStyle = col;
    if (p.background !== 'czern') shadow(ctx, U, 0.6, 30);
    // letterSpacing dodaje odstęp po ostatniej literze – kompensujemy połową
    ctx.fillText(p.text || '', w / 2 + size * track / 2, h / 2);
    noShadow(ctx);
    // cienkie linie
    const lp = ease.inOutCubic(seg(i, 0.8, 2.0)) * (1 - ease.inOutQuad(o));
    const L = Math.min(w * 0.3, 300 * U) * lp;
    ctx.fillStyle = rgba(col, 0.75);
    ctx.fillRect(w / 2 - L, h / 2 - size * 0.85, L * 2, Math.max(1, 1.5 * U));
    ctx.fillRect(w / 2 - L, h / 2 + size * 0.85, L * 2, Math.max(1, 1.5 * U));
    const sp = ease.outCubic(seg(i, 1.1, 2.2)) * (1 - ease.inOutQuad(o));
    ctx.globalAlpha = sp;
    const s2 = 28 * U;
    ctx.font = font(500, s2, FONT); ctx.letterSpacing = `${s2 * 0.4}px`; ctx.fillStyle = rgba(col, 0.85);
    if (p.sub) ctx.fillText(p.sub.toUpperCase(), w / 2 + s2 * 0.2, h / 2 - size * 0.85 - s2 * 1.4);
    ctx.font = font(400, s2 * 0.9, FONT); ctx.letterSpacing = `${s2 * 0.15}px`;
    if (p.credit) ctx.fillText(p.credit, w / 2, h / 2 + size * 0.85 + s2 * 1.5);
    ctx.restore();
  },
};

// ════════════════════════════ TYTUŁ W BLOKU ════════════════════════════
const ttBlock = {
  id: 'tt-blok', name: 'Tytuł w bloku', category: 'Tytuły', defaultDuration: 5,
  params: [
    { key: 'kicker', label: 'Nadtytuł', type: 'text', default: 'TEST NA TORZE' },
    { key: 'text', label: 'Tytuł', type: 'textarea', default: 'Czy 300 KM\nwystarczy?' },
    { key: 'accent', label: 'Kolor bloku', type: 'color', default: A }, P_TEXTCOL, P_FONT, P_SIZE,
    { key: 'align', label: 'Wyrównanie', type: 'select', default: 'lewo', options: [{ value: 'lewo', label: 'Do lewej' }, { value: 'srodek', label: 'Do środka' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p), acc = p.accent || A;
    const { i, o } = life(t, duration, 1.0, 0.6);
    const size = (V ? 92 : 110) * U, ks = 30 * U, pad = 26 * U;
    ctx.font = font(900, size, fam);
    const maxW = w * (V ? 0.86 : 0.7);
    const lines = wrapText(ctx, p.text || '', maxW).slice(0, 4);
    const lw = lines.map(l => ctx.measureText(l).width);
    const lh = size * 1.12;
    const mid = p.align === 'srodek';
    const total = lines.length * lh + ks * 2.2;
    const y0 = (h - total) / 2 + ks * 2.2;
    const x0 = mid ? w / 2 : w * (V ? 0.07 : 0.09);
    ctx.save();
    // nadtytuł
    const kp = ease.outCubic(seg(i, 0, 0.5)) * (1 - ease.inCubic(seg(o, 0.5, 1)));
    ctx.globalAlpha = kp; ctx.font = font(800, ks, fam); ctx.letterSpacing = `${ks * 0.25}px`;
    ctx.fillStyle = acc; ctx.textAlign = mid ? 'center' : 'left'; ctx.textBaseline = 'alphabetic';
    shadow(ctx, U, 0.5, 16);
    ctx.fillText((p.kicker || '').toUpperCase(), x0 + (mid ? ks * 0.12 : 0) + (1 - kp) * -20 * U, y0 - ks * 0.9);
    noShadow(ctx); ctx.letterSpacing = '0px'; ctx.globalAlpha = 1;
    lines.forEach((l, li) => {
      const bw = lw[li] + pad * 2, by = y0 + li * lh;
      const bx = mid ? w / 2 - bw / 2 : x0 - pad;
      const a0 = 0.15 + li * 0.12;
      const grow = ease.inOutExpo(seg(i, a0, a0 + 0.55)), shrink = ease.inOutExpo(seg(o, li * 0.08, 0.7 + li * 0.08));
      // blok wjeżdża, potem odsłania tekst (ucieka na prawo)
      const left = shrink > 0 ? bx + bw * shrink : bx, right = bx + bw * grow;
      const reveal = seg(i, a0 + 0.45, a0 + 0.46);
      ctx.save();
      ctx.beginPath(); ctx.rect(bx, by - size * 0.95, bw, lh); ctx.clip();
      if (reveal > 0 && shrink < 1) {
        ctx.fillStyle = 'rgba(14,15,19,0.88)'; ctx.fillRect(left, by - size * 0.95, right - left, lh);
        ctx.fillStyle = p.textColor || '#fff'; ctx.font = font(900, size, fam); ctx.textAlign = 'left';
        ctx.fillText(l, bx + pad, by);
      }
      const sweep = ease.inOutExpo(seg(i, a0 + 0.45, a0 + 0.9));
      ctx.fillStyle = acc;
      if (reveal <= 0) ctx.fillRect(bx, by - size * 0.95, bw * grow, lh);
      else if (sweep < 1) ctx.fillRect(bx + bw * sweep, by - size * 0.95, bw * (1 - sweep), lh);
      ctx.restore();
    });
    ctx.restore();
  },
};

// ════════════════════════════ ROZDZIAŁ ════════════════════════════
const ttChapter = {
  id: 'tt-rozdzial', name: 'Plansza rozdziału', category: 'Tytuły', defaultDuration: 4,
  params: [
    { key: 'num', label: 'Numer', type: 'text', default: '02' },
    { key: 'text', label: 'Tytuł rozdziału', type: 'text', default: 'Pierwsze jazdy' },
    { key: 'note', label: 'Dopisek', type: 'text', default: 'czyli jak nie wpaść do rowu' },
    { key: 'accent', label: 'Kolor numeru', type: 'color', default: PALETTE.accent3 }, P_TEXTCOL, P_FONT, P_SIZE,
    { key: 'background', label: 'Tło', type: 'select', default: 'przyciemnienie', options: [{ value: 'brak', label: 'Przezroczyste' }, { value: 'przyciemnienie', label: 'Przyciemnienie' }, { value: 'pelne', label: 'Pełne (ciemne)' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p), acc = p.accent || PALETTE.accent3;
    const { i, o } = life(t, duration, 1.2, 0.6);
    const env = ease.outCubic(seg(i, 0, 0.5)) * (1 - ease.inCubic(o));
    ctx.save();
    if (p.background === 'przyciemnienie') { ctx.fillStyle = `rgba(6,7,9,${0.55 * env})`; ctx.fillRect(0, 0, w, h); }
    if (p.background === 'pelne') { ctx.globalAlpha = env; ctx.fillStyle = '#101115'; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1; }
    const ns = (V ? 220 : 260) * U, ts = (V ? 70 : 78) * U, ss = 32 * U;
    const cx = V ? w / 2 : w * 0.12, cy = h / 2;
    const numK = spring(i - 0.05, 120, 15);
    ctx.globalAlpha = clamp(numK * 1.5) * (1 - ease.inCubic(o));
    ctx.font = font(900, ns, fam); ctx.textBaseline = 'alphabetic';
    ctx.textAlign = V ? 'center' : 'left';
    const g = ctx.createLinearGradient(0, cy - ns, 0, cy);
    g.addColorStop(0, acc); g.addColorStop(1, mixColor(acc, '#000000', 0.45));
    ctx.fillStyle = g;
    const ny = V ? cy - ts * 0.6 : cy + ns * 0.34;
    ctx.fillText(p.num || '', cx, ny + (1 - numK) * 80 * U);
    // tytuł obok (poziomo) albo pod spodem (pion)
    ctx.font = font(800, ts, fam); ctx.fillStyle = p.textColor || '#fff';
    const nw = V ? 0 : (ctx.font = font(900, ns, fam), ctx.measureText(p.num || '').width) + 40 * U;
    ctx.font = font(800, ts, fam);
    const tx = V ? w / 2 : cx + nw, ty = V ? ny + ts * 1.4 : cy - ts * 0.05;
    const tp = ease.outCubic(seg(i, 0.35, 0.95));
    ctx.save();
    ctx.beginPath(); ctx.rect(V ? 0 : tx - 4 * U, ty - ts * 1.1, w, ts * 1.4); ctx.clip();
    ctx.globalAlpha = 1 - ease.inCubic(o);
    shadow(ctx, U, 0.45, 20);
    ctx.fillText(ellipsize(ctx, p.text || '', V ? w * 0.9 : w - tx - w * 0.06), tx, ty + (1 - tp) * ts * 1.2);
    ctx.restore();
    if (p.note) {
      const np = ease.outCubic(seg(i, 0.6, 1.2));
      ctx.globalAlpha = np * (1 - ease.inCubic(o));
      ctx.font = font(500, ss, fam); ctx.fillStyle = PALETTE.text1;
      ctx.fillText(ellipsize(ctx, p.note, V ? w * 0.9 : w - tx - w * 0.06), tx, ty + ss * 1.7);
      ctx.fillStyle = acc; ctx.globalAlpha *= 1;
      const lw = 90 * U * ease.outExpo(seg(i, 0.5, 1.2));
      ctx.fillRect(V ? w / 2 - lw / 2 : tx, ty + ss * 2.4, lw, 5 * U);
    }
    ctx.restore();
  },
};

// ════════════════════════════ MASZYNA DO PISANIA ════════════════════════════
const ttType = {
  id: 'tt-maszyna', name: 'Tekst pisany na żywo', category: 'Tytuły', defaultDuration: 5,
  params: [
    { key: 'text', label: 'Tekst', type: 'textarea', default: 'Dzień 4.\nBrak zasięgu, zero planu.' },
    { key: 'speed', label: 'Znaków na sekundę', type: 'number', default: 18, min: 4, max: 60 },
    { key: 'accent', label: 'Kolor kursora', type: 'color', default: PALETTE.accent2 }, P_TEXTCOL, { ...P_FONT, default: 'mono' }, P_SIZE,
    { key: 'box', label: 'Ramka pod tekstem', type: 'bool', default: true },
    { key: 'pos', label: 'Położenie', type: 'select', default: 'srodek', options: [{ value: 'srodek', label: 'Środek' }, { value: 'dol', label: 'Dół' }, { value: 'gora', label: 'Góra' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p);
    const size = (V ? 58 : 64) * U, pad = 30 * U;
    ctx.font = font(500, size, fam);
    const full = wrapText(ctx, p.text || '', w * (V ? 0.84 : 0.7));
    const total = full.join('\n').length;
    const shown = Math.floor(Math.max(0, t - 0.2) * clamp(+p.speed || 18, 1, 200));
    const o = seg(t, duration - 0.4, duration);
    const lh = size * 1.3;
    const widths = full.map(l => ctx.measureText(l).width);
    const bw = Math.max(...widths, size) + pad * 2, bh = full.length * lh + pad * 1.6;
    const x = (w - bw) / 2, y = p.pos === 'dol' ? h * 0.82 - bh : p.pos === 'gora' ? h * 0.12 : (h - bh) / 2;
    ctx.save();
    ctx.globalAlpha = 1 - ease.inQuad(o);
    if (p.box) {
      const bp = ease.outCubic(seg(t, 0, 0.3));
      ctx.globalAlpha *= bp;
      fillRound(ctx, x, y, bw, bh, 10 * U, 'rgba(10,11,14,0.78)');
      ctx.globalAlpha = 1 - ease.inQuad(o);
    } else shadow(ctx, U, 0.7, 14);
    ctx.fillStyle = p.textColor || '#fff'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    let left = shown, cx = x + pad, cy = y + pad * 0.8 + size;
    for (let li = 0; li < full.length; li++) {
      const l = full[li];
      const part = l.slice(0, Math.max(0, left));
      ctx.fillText(part, x + pad, y + pad * 0.8 + size + li * lh);
      if (left >= 0) { cx = x + pad + ctx.measureText(part).width; cy = y + pad * 0.8 + size + li * lh; }
      left -= l.length + 1;
      if (left < 0) break;
    }
    // kursor: miga po skończeniu, świeci w trakcie pisania
    const typing = shown < total;
    const blink = typing || Math.floor(t * 2.2) % 2 === 0;
    if (blink) { noShadow(ctx); ctx.fillStyle = p.accent || PALETTE.accent2; ctx.fillRect(cx + 4 * U, cy - size * 0.82, size * 0.5, size * 0.98); }
    ctx.restore();
  },
};

// ════════════════════════════ SŁOWO KLUCZOWE Z ZAKREŚLENIEM ════════════════════════════
const ttHighlight = {
  id: 'tt-zakreslenie', name: 'Hasło z zakreśleniem', category: 'Tytuły', defaultDuration: 4,
  params: [
    { key: 'text', label: 'Tekst (*gwiazdki* = zakreślone)', type: 'textarea', default: 'To był *najlepszy* dzień\nna całym wyjeździe' },
    { key: 'accent', label: 'Kolor zakreślacza', type: 'color', default: '#ffd84a' }, { ...P_TEXTCOL, default: '#ffffff' }, P_FONT, P_SIZE,
    { key: 'pos', label: 'Położenie', type: 'select', default: 'srodek', options: [{ value: 'srodek', label: 'Środek' }, { value: 'dol', label: 'Dół' }, { value: 'gora', label: 'Góra' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), V = isVertical(w, h), fam = familyOf(p), acc = p.accent || '#ffd84a';
    const size = (V ? 80 : 92) * U;
    const { i, o } = life(t, duration, 0.8, 0.5);
    ctx.font = font(800, size, fam);
    // słowa z flagą zakreślenia
    const raw = String(p.text || '');
    const lines = raw.split('\n').map(line => {
      const out = []; let hi = false;
      let sp = false;
      for (const part of line.split(/(\*)/)) {
        if (part === '*') { hi = !hi; continue; }
        for (const tok of part.split(/(\s+)/)) {
          if (!tok) continue;
          if (/^\s+$/.test(tok)) { sp = true; continue; }
          out.push({ w: tok, hi, sp: sp && out.length > 0 }); sp = false;
        }
      }
      return out;
    });
    const lh = size * 1.25, space = size * 0.28;
    const lws = lines.map(l => l.reduce((s, x) => s + ctx.measureText(x.w).width + (x.sp ? space : 0), 0));
    const scaleF = Math.min(1, (w * 0.9) / Math.max(1, ...lws));
    const S = size * scaleF; ctx.font = font(800, S, fam);
    const top = p.pos === 'dol' ? h * 0.8 - lines.length * lh * scaleF : p.pos === 'gora' ? h * 0.12 : h / 2 - lines.length * lh * scaleF / 2;
    ctx.save();
    ctx.globalAlpha = ease.outCubic(seg(i, 0, 0.4)) * (1 - ease.inCubic(o));
    let hiIdx = 0;
    lines.forEach((l, li) => {
      const spS = space * scaleF;
      const lw = l.reduce((s, x) => s + ctx.measureText(x.w).width + (x.sp ? spS : 0), 0);
      let x = (w - lw) / 2; const by = top + li * lh * scaleF + S;
      for (const wd of l) {
        if (wd.sp) x += spS;
        const ww = ctx.measureText(wd.w).width;
        if (wd.hi && wd.w.trim()) {
          const k = ease.inOutCubic(seg(i, 0.45 + hiIdx * 0.18, 0.85 + hiIdx * 0.18));
          ctx.save(); noShadow(ctx);
          ctx.fillStyle = acc; ctx.globalAlpha *= 0.92;
          const hx = x - 6 * U, hw = (ww + 12 * U) * k, hy = by - S * 0.62, hh = S * 0.62;
          ctx.beginPath(); ctx.moveTo(hx, hy + 4 * U); ctx.lineTo(hx + hw, hy); ctx.lineTo(hx + hw, hy + hh); ctx.lineTo(hx, hy + hh + 3 * U); ctx.closePath(); ctx.fill();
          ctx.restore();
          hiIdx++;
        }
        ctx.save();
        if (!wd.hi) shadow(ctx, U, 0.55, 18);
        ctx.fillStyle = wd.hi ? (isLight(acc) ? '#121317' : '#fff') : (p.textColor || '#fff');
        ctx.fillText(wd.w, x, by);
        ctx.restore();
        x += ww;
      }
    });
    ctx.restore();
  },
};

// ════════════════════════════ ETYKIETA PRZY OBIEKCIE (do śledzenia ruchu) ════════════════════════════
const followTag = {
  id: 'tag-podazajacy', name: 'Etykieta przy obiekcie', category: 'Wskazanie', defaultDuration: 4,
  params: [
    { key: 'text', label: 'Tekst', type: 'text', default: 'To on!' },
    { key: 'accent', label: 'Kolor', type: 'color', default: A }, P_TEXTCOL, P_FONT, P_SIZE,
    { key: 'dot', label: 'Kropka na obiekcie', type: 'bool', default: true },
  ],
  // Rysuje względem ŚRODKA kadru: kropka w środku, dymek nad nią. Przesuwasz ją ramką albo podpinasz do śledzenia.
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h) * sc(p), fam = familyOf(p), acc = p.accent || A;
    const { i, o } = life(t, duration, 0.6, 0.4);
    const cx = w / 2, cy = h / 2, s = 40 * U;
    ctx.font = font(700, s, fam);
    const tw = ctx.measureText(p.text || '').width + s * 1.2, th = s * 1.7, stem = 60 * U;
    const k = spring(i, 200, 16), out = ease.inBack(o, 1.5);
    ctx.save();
    ctx.globalAlpha = clamp(k * 2) * (1 - ease.inQuad(o));
    if (p.dot) {
      ctx.beginPath(); ctx.arc(cx, cy, 9 * U * clamp(k * 1.2), 0, Math.PI * 2); ctx.fillStyle = acc; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * U; ctx.stroke();
      const r = 9 * U + 26 * U * seg((t * 0.9) % 1.2, 0, 1); ctx.globalAlpha *= 0.6 * (1 - seg((t * 0.9) % 1.2, 0, 1));
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.strokeStyle = acc; ctx.lineWidth = 2.5 * U; ctx.stroke();
      ctx.globalAlpha = clamp(k * 2) * (1 - ease.inQuad(o));
    }
    const sp = ease.outCubic(seg(i, 0.1, 0.45));
    ctx.strokeStyle = acc; ctx.lineWidth = 3 * U;
    ctx.beginPath(); ctx.moveTo(cx, cy - 14 * U); ctx.lineTo(cx, cy - 14 * U - stem * sp); ctx.stroke();
    ctx.translate(cx, cy - 14 * U - stem - th / 2);
    const bk = clamp(spring(i - 0.25, 220, 15), 0, 1.3) * (1 - out);
    ctx.scale(bk, bk);
    shadow(ctx, U, 0.4, 18);
    fillRound(ctx, -tw / 2, -th / 2, tw, th, th / 2, acc);
    noShadow(ctx);
    ctx.fillStyle = isLight(acc) ? '#111318' : (p.textColor || '#fff'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.text || '', 0, s * 0.04);
    ctx.restore();
  },
};

export const TITLE_TEMPLATES = [ltStripe, ltCard, ltMinimal, ltDuo, ltInterview, ttCinema, ttBlock, ttChapter, ttType, ttHighlight, followTag];
