// Kadr – szablony tekstowe: belka z nazwiskiem, tytuł, cytat, lista, pasek rozdziałów, strzałka z opisem, pinezka.
import {
  FONT, SERIF, PALETTE, clamp, lerp, seg, ease, easeOutBack, spring, springAt, rand, rgba, lighten, darken, isLight,
  unit, isVertical, roundRect, fillRound, glassCard, scaleAround, wrapText, ellipsize, font, fitFont, mediaImage,
  drawAvatar, drawCheck, drawCurvedArrow, drawPin, ripple, envelope, storyTime, mixColor,
} from './anim.js';

const A = PALETTE.accent;

// ════════════════════════════ BELKA Z NAZWISKIEM ════════════════════════════
const lowerThird = {
  id: 'lower-third', name: 'Belka z nazwiskiem', category: 'Tekst', defaultDuration: 5,
  params: [
    { key: 'name', label: 'Imię i nazwisko', type: 'text', default: 'Anna Kowalska' },
    { key: 'role', label: 'Funkcja / opis', type: 'text', default: 'Operatorka kamery · Kadr Studio' },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
    { key: 'side', label: 'Położenie', type: 'select', default: 'lewo', options: [{ value: 'lewo', label: 'Lewa' }, { value: 'prawo', label: 'Prawa' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const right = p.side === 'prawo';
    const nameSize = (V ? 60 : 64) * U, roleSize = (V ? 32 : 32) * U;
    ctx.save();
    ctx.font = font(700, nameSize); const nameW0 = ctx.measureText(p.name || '').width;
    ctx.font = font(600, roleSize); const roleW0 = ctx.measureText(p.role || '').width;
    const maxW = w * (V ? 0.84 : 0.6);
    const padX = 40 * U;
    const nameW = Math.min(maxW, nameW0 + padX * 2), roleW = Math.min(maxW, roleW0 + padX * 2);
    const nameH = nameSize * 1.75, roleH = roleSize * 1.9;
    const mx = w * (V ? 0.08 : 0.065);
    const by = V ? h * 0.72 : h - h * 0.13; // dolna krawędź bloku
    const y0 = by - nameH - roleH;
    const barW = 10 * U;
    const x0 = right ? w - mx - Math.max(nameW, roleW) - barW : mx;

    const o = seg(t, duration - 0.55, duration);
    const oe = ease.inCubic(o);
    // pasek akcentu
    const bp = spring(t, 220, 20) * (1 - ease.inQuad(seg(t, duration - 0.25, duration)));
    const barX = right ? w - mx - barW : x0;
    ctx.save();
    const bh = (nameH + roleH) * clamp(bp, 0, 1.2);
    ctx.shadowColor = rgba(accent, 0.55); ctx.shadowBlur = 24 * U;
    fillRound(ctx, barX, y0 + (nameH + roleH - bh) / 2, barW, bh, barW / 2, accent);
    ctx.restore();

    const panelX = right ? barX - 12 * U : barX + barW + 12 * U;
    const reveal = (start, width) => {
      const k = ease.outExpo(seg(t, start, start + 0.75)) * (1 - oe);
      return width * k;
    };
    // panel nazwiska
    const nw = reveal(0.18, nameW);
    if (nw > 1) {
      const px = right ? panelX - nw : panelX;
      ctx.save();
      roundRect(ctx, right ? panelX - nameW : panelX, y0, nameW, nameH, 14 * U);
      ctx.save(); ctx.beginPath(); ctx.rect(px, y0 - 60 * U, nw, nameH + 120 * U); ctx.clip();
      glassCard(ctx, right ? panelX - nameW : panelX, y0, nameW, nameH, 14 * U, U, { fill: 'rgba(18,20,26,0.92)', glow: accent });
      const ty = (1 - ease.outCubic(seg(t, 0.35, 0.95))) * nameH * 0.6;
      ctx.beginPath(); ctx.rect(right ? panelX - nameW : panelX, y0, nameW, nameH); ctx.clip();
      ctx.fillStyle = PALETTE.text0; ctx.font = font(700, nameSize); ctx.textBaseline = 'middle';
      ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(ellipsize(ctx, p.name || '', nameW - padX * 2), right ? panelX - padX : panelX + padX, y0 + nameH / 2 + ty + nameSize * 0.04);
      ctx.restore(); ctx.restore();
    }
    // panel funkcji
    const rw = reveal(0.42, roleW);
    if (rw > 1 && p.role) {
      const ry = y0 + nameH + 8 * U, rx = right ? panelX - roleW : panelX;
      ctx.save(); ctx.beginPath(); ctx.rect(right ? panelX - rw : panelX, ry - 40 * U, rw, roleH + 80 * U); ctx.clip();
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 30 * U; ctx.shadowOffsetY = 10 * U;
      fillRound(ctx, rx, ry, roleW, roleH, 12 * U, accent); ctx.restore();
      const ty = (1 - ease.outCubic(seg(t, 0.55, 1.1))) * roleH * 0.7;
      ctx.beginPath(); ctx.rect(rx, ry, roleW, roleH); ctx.clip();
      ctx.fillStyle = isLight(accent) ? '#14161b' : '#ffffff'; ctx.font = font(600, roleSize); ctx.textBaseline = 'middle';
      ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(ellipsize(ctx, p.role, roleW - padX * 2), right ? panelX - padX : panelX + padX, ry + roleH / 2 + ty + roleSize * 0.04);
      ctx.restore();
    }
    ctx.restore();
  },
};

// ════════════════════════════ TYTUŁ KINETYCZNY ════════════════════════════
function parseAccentWords(text) {
  // *słowa w gwiazdkach* = kolor akcentu
  const out = []; let acc = false;
  for (const part of String(text || '').split(/(\*)/)) {
    if (part === '*') { acc = !acc; continue; }
    for (const token of part.split(/(\n)/)) {
      if (token === '\n') { out.push({ br: true }); continue; }
      for (const word of token.split(/\s+/).filter(Boolean)) out.push({ word, acc });
    }
  }
  return out;
}
function backdrop(ctx, w, h, t, accent, kind) {
  if (kind === 'ciemne') { ctx.fillStyle = PALETTE.bg0; ctx.fillRect(0, 0, w, h); return; }
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#12131a'); g.addColorStop(1, '#0c0e12');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const m = Math.max(w, h);
  const blobs = [[accent, 0.2, 0.25], [PALETTE.accent3, 0.85, 0.3], [PALETTE.accent2, 0.6, 0.95]];
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  blobs.forEach(([c, bx, by], i) => {
    const x = w * bx + Math.sin(t * 0.35 + i * 2) * w * 0.06, y = h * by + Math.cos(t * 0.3 + i) * h * 0.06;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, m * 0.5);
    rg.addColorStop(0, rgba(c, 0.28)); rg.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
  });
  ctx.restore();
  // delikatna siatka punktów
  const U = unit(w, h), step = 54 * U;
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) ctx.fillRect(x, y, 2 * U, 2 * U);
}
const title = {
  id: 'title', name: 'Tytuł kinetyczny', category: 'Tekst', defaultDuration: 5,
  params: [
    { key: 'text', label: 'Tytuł (*gwiazdki* = akcent)', type: 'textarea', default: 'Jak powstaje\n*dobry kadr*' },
    { key: 'subtitle', label: 'Podtytuł', type: 'text', default: 'Odcinek 3 · Światło i kompozycja' },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
    { key: 'align', label: 'Wyrównanie', type: 'select', default: 'środek', options: [{ value: 'środek', label: 'Do środka' }, { value: 'lewo', label: 'Do lewej' }] },
    { key: 'background', label: 'Tło', type: 'select', default: 'przezroczyste', options: [{ value: 'przezroczyste', label: 'Przezroczyste' }, { value: 'gradient', label: 'Gradient Kadr' }, { value: 'ciemne', label: 'Ciemne' }] },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const left = p.align === 'lewo';
    ctx.save();
    const o = seg(t, duration - 0.7, duration);
    if (p.background && p.background !== 'przezroczyste') {
      ctx.globalAlpha = 1; backdrop(ctx, w, h, t, accent, p.background);
    }
    const words = parseAccentWords(p.text);
    const maxW = w * (V ? 0.86 : 0.8);
    let size = (V ? 124 : 150) * U;
    // dopasowanie: najdłuższe słowo musi się zmieścić
    ctx.font = font(800, size);
    for (const wd of words) if (wd.word) { const ww = ctx.measureText(wd.word).width; if (ww > maxW) size *= maxW / ww; }
    ctx.font = font(800, size);
    const space = ctx.measureText(' ').width;
    // układ linii
    const lines = [[]]; let lw = 0;
    for (const wd of words) {
      if (wd.br) { lines.push([]); lw = 0; continue; }
      const ww = ctx.measureText(wd.word).width;
      if (lines[lines.length - 1].length && lw + space + ww > maxW) { lines.push([]); lw = 0; }
      const line = lines[lines.length - 1];
      wd.w = ww; wd.x = line.length ? lw + space : 0; lw = wd.x + ww; line.push(wd);
    }
    const realLines = lines.filter(l => l.length);
    const lineH = size * 1.08;
    const subSize = (V ? 38 : 40) * U;
    const blockH = realLines.length * lineH + (p.subtitle ? subSize * 3 : 0);
    const top = h / 2 - blockH / 2;
    const xL = left ? w * (V ? 0.07 : 0.1) : 0;
    let idx = 0;
    ctx.textBaseline = 'alphabetic';
    realLines.forEach((line, li) => {
      const lineW = line[line.length - 1].x + line[line.length - 1].w;
      const ox = left ? xL : (w - lineW) / 2;
      const by = top + li * lineH + size * 0.86;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, top + li * lineH - size * 0.1, w, lineH + size * 0.2); ctx.clip();
      for (const wd of line) {
        const t0 = 0.15 + idx * 0.09;
        const k = spring(t - t0, 160, 17);
        const outK = ease.inCubic(seg(t, duration - 0.7 + idx * 0.04, duration - 0.25 + idx * 0.04));
        const dy = (1 - k) * lineH * 1.05 - outK * lineH * 1.05;
        ctx.save();
        ctx.translate(ox + wd.x, by + dy);
        ctx.rotate((1 - clamp(k, 0, 1)) * 0.12);
        ctx.globalAlpha = clamp(k * 1.6) * (1 - outK);
        ctx.font = font(800, size);
        if (wd.acc) {
          const g = ctx.createLinearGradient(0, -size, wd.w, 0);
          g.addColorStop(0, accent); g.addColorStop(1, mixColor(accent, PALETTE.accent3, 0.55));
          ctx.fillStyle = g;
        } else ctx.fillStyle = PALETTE.text0;
        if (!p.background || p.background === 'przezroczyste') { ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 30 * U; ctx.shadowOffsetY = 6 * U; }
        ctx.fillText(wd.word, 0, 0);
        ctx.restore();
        idx++;
      }
      ctx.restore();
    });
    // linia akcentu + podtytuł
    const afterWords = 0.15 + idx * 0.09;
    const subY = top + realLines.length * lineH + subSize * 1.3;
    const lp = ease.outExpo(seg(t, afterWords + 0.05, afterWords + 0.8)) * (1 - ease.inCubic(o));
    const lineLen = 120 * U * lp;
    ctx.save(); ctx.shadowColor = rgba(accent, 0.6); ctx.shadowBlur = 16 * U;
    fillRound(ctx, left ? xL : w / 2 - lineLen / 2, subY - subSize * 0.35, lineLen, 7 * U, 4 * U, accent);
    ctx.restore();
    if (p.subtitle) {
      const sp = ease.outCubic(seg(t, afterWords + 0.15, afterWords + 1.0));
      ctx.save();
      ctx.globalAlpha = sp * (1 - ease.inQuad(o));
      ctx.font = font(500, subSize); ctx.fillStyle = PALETTE.text1;
      ctx.letterSpacing = `${lerp(0.35, 0.06, sp) * subSize}px`;
      ctx.textAlign = left ? 'left' : 'center'; ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 18 * U;
      ctx.fillText(ellipsize(ctx, p.subtitle.toUpperCase(), maxW), left ? xL : w / 2, subY + subSize * 0.45 + (1 - sp) * 20 * U);
      ctx.restore();
    }
    ctx.restore();
  },
};

// ════════════════════════════ CYTAT ════════════════════════════
const quote = {
  id: 'quote', name: 'Karta z cytatem', category: 'Tekst', defaultDuration: 7,
  params: [
    { key: 'text', label: 'Cytat', type: 'textarea', default: 'Dobry montaż jest niewidoczny. Widz ma czuć rytm, a nie cięcia.' },
    { key: 'author', label: 'Autor', type: 'text', default: 'Marta Zielińska' },
    { key: 'role', label: 'Podpis', type: 'text', default: 'montażystka filmowa' },
    { key: 'avatar', label: 'Zdjęcie autora', type: 'media', default: '' },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: PALETTE.accent3 },
  ],
  draw(ctx, { t, duration, w, h, params: p, getImage }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || PALETTE.accent3;
    const cardW = Math.min(w * (V ? 0.88 : 0.66), 1400 * U);
    const pad = (V ? 64 : 80) * U;
    const qSize = (V ? 54 : 56) * U;
    ctx.save();
    ctx.font = font('italic 500', qSize, SERIF);
    const lines = wrapText(ctx, p.text, cardW - pad * 2);
    const lineH = qSize * 1.38;
    const authorH = p.author ? 96 * U : 0;
    const cardH = pad * 2 + 70 * U + lines.length * lineH + (authorH ? authorH + 36 * U : 0);
    const cx = w / 2, cy = h / 2;
    const x = cx - cardW / 2, y = cy - cardH / 2;
    const k = spring(t, 150, 15), o = ease.inCubic(seg(t, duration - 0.6, duration));
    ctx.globalAlpha = clamp(k * 2) * (1 - o);
    scaleAround(ctx, cx, cy, lerp(0.9, 1, k) - o * 0.06);
    ctx.translate(0, (1 - k) * 40 * U + o * 30 * U);
    glassCard(ctx, x, y, cardW, cardH, 28 * U, U, { glow: accent });
    // cudzysłów
    const qk = easeOutBack(seg(t, 0.2, 0.75), 2.2);
    ctx.save();
    ctx.translate(x + pad + 30 * U, y + pad + 20 * U); ctx.scale(qk, qk);
    ctx.font = font(800, 190 * U, SERIF); ctx.fillStyle = accent; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.fillText('„', 0, -60 * U);
    ctx.restore();
    // tekst słowo po słowie
    let wi = 0; const ty0 = y + pad + 70 * U;
    ctx.font = font('italic 500', qSize, SERIF); ctx.textBaseline = 'top';
    const totalWords = lines.join(' ').split(/\s+/).length;
    const per = Math.min(0.09, 1.8 / Math.max(1, totalWords));
    lines.forEach((ln, li) => {
      let xx = x + pad;
      for (const word of ln.split(' ')) {
        const wk = ease.outCubic(seg(t, 0.45 + wi * per, 0.95 + wi * per));
        ctx.globalAlpha = wk * (1 - o);
        ctx.fillStyle = PALETTE.text0;
        ctx.fillText(word, xx, ty0 + li * lineH + (1 - wk) * 18 * U);
        xx += ctx.measureText(word + ' ').width; wi++;
      }
    });
    // autor
    if (p.author) {
      const ak = ease.outCubic(seg(t, 0.6 + wi * per, 1.3 + wi * per));
      ctx.globalAlpha = ak * (1 - o);
      const ay = ty0 + lines.length * lineH + 36 * U;
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x + pad, ay - 1 * U, (cardW - pad * 2) * ak, 2 * U);
      const img = mediaImage(getImage, p.avatar);
      let tx = x + pad;
      const ar = 36 * U, acy = ay + 30 * U + ar;
      if (img) { drawAvatar(ctx, tx + ar, acy, ar, img, accent, A); tx += ar * 2 + 24 * U; }
      else { fillRound(ctx, tx, acy - 30 * U, 8 * U, 60 * U, 4 * U, accent); tx += 30 * U; }
      ctx.textBaseline = 'alphabetic'; ctx.fillStyle = PALETTE.text0; ctx.font = font(700, 34 * U);
      ctx.fillText(ellipsize(ctx, p.author, cardW - pad * 2 - (tx - x - pad)), tx + (1 - ak) * 20 * U, acy - 2 * U);
      if (p.role) { ctx.fillStyle = PALETTE.text1; ctx.font = font(500, 26 * U); ctx.fillText(ellipsize(ctx, p.role, cardW - pad * 2 - (tx - x - pad)), tx + (1 - ak) * 20 * U, acy + 32 * U); }
    }
    ctx.restore();
  },
};

// ════════════════════════════ LISTA ════════════════════════════
const list = {
  id: 'list', name: 'Lista punktów', category: 'Tekst', defaultDuration: 7,
  params: [
    { key: 'title', label: 'Nagłówek', type: 'text', default: 'Czego się dziś nauczysz' },
    { key: 'items', label: 'Punkty (jeden na linię)', type: 'textarea', default: 'Ustawianie światła w małym pokoju\nKompozycja i reguła trójpodziału\nKorekcja koloru krok po kroku\nCzysty dźwięk bez studia' },
    { key: 'style', label: 'Znacznik', type: 'select', default: 'numery', options: [{ value: 'numery', label: 'Numery' }, { value: 'ptaszki', label: 'Ptaszki' }, { value: 'kropki', label: 'Kropki' }] },
    { key: 'spread', label: 'Rozłóż punkty na cały klip', type: 'bool', default: false },
    { key: 'side', label: 'Położenie', type: 'select', default: 'lewo', options: [{ value: 'lewo', label: 'Po lewej' }, { value: 'środek', label: 'Na środku' }, { value: 'prawo', label: 'Po prawej' }] },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: PALETTE.accent2 },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || PALETTE.accent2;
    const items = String(p.items || '').split('\n').map(s => s.trim()).filter(Boolean);
    const cardW = V ? w * 0.86 : Math.min(w * 0.46, 960 * U);
    const pad = 56 * U, titleSize = 46 * U, itemSize = 36 * U, icon = 54 * U;
    ctx.save();
    ctx.font = font(500, itemSize);
    const textW = cardW - pad * 2 - icon - 26 * U;
    const wrapped = items.map(it => wrapText(ctx, it, textW).slice(0, 3));
    const itemLineH = itemSize * 1.3, gap = 30 * U;
    const itemsH = wrapped.reduce((s, l) => s + Math.max(icon, l.length * itemLineH), 0) + gap * Math.max(0, items.length - 1);
    const headH = p.title ? titleSize * 1.3 + 62 * U : 0;
    const cardH = pad * 2 + headH + itemsH;
    const x = p.side === 'środek' || V ? (w - cardW) / 2 : p.side === 'prawo' ? w - w * 0.07 - cardW : w * 0.07;
    const y = (h - cardH) / 2;
    const k = spring(t, 170, 18), o = ease.inCubic(seg(t, duration - 0.6, duration));
    ctx.globalAlpha = clamp(k * 2) * (1 - o);
    ctx.translate((1 - k) * -60 * U * (p.side === 'prawo' ? -1 : 1), o * 24 * U);
    glassCard(ctx, x, y, cardW, cardH, 28 * U, U, { glow: accent });
    let yy = y + pad;
    if (p.title) {
      const hk = ease.outCubic(seg(t, 0.15, 0.7));
      ctx.globalAlpha = hk * (1 - o);
      fillRound(ctx, x + pad, yy + 4 * U, 48 * U * hk, 7 * U, 4 * U, accent);
      ctx.font = font(800, titleSize); ctx.fillStyle = PALETTE.text0; ctx.textBaseline = 'top';
      ctx.fillText(ellipsize(ctx, p.title, cardW - pad * 2), x + pad, yy + 26 * U);
      yy += headH;
    }
    const n = items.length;
    const start = 0.55, each = p.spread ? Math.max(0.3, (duration * 0.72 - start) / Math.max(1, n)) : 0.28;
    wrapped.forEach((lines, i) => {
      const t0 = start + i * each;
      const ik = spring(t - t0, 200, 18);
      const rowH = Math.max(icon, lines.length * itemLineH);
      ctx.save();
      ctx.globalAlpha = clamp(ik * 2) * (1 - o);
      const icx = x + pad + icon / 2, icy = yy + icon / 2;
      // znacznik
      ctx.save(); scaleAround(ctx, icx, icy, clamp(easeOutBack(seg(t, t0, t0 + 0.45), 2.4), 0, 2));
      if (p.style === 'kropki') {
        ctx.beginPath(); ctx.arc(icx, icy, icon * 0.16, 0, Math.PI * 2); ctx.fillStyle = accent; ctx.fill();
        ctx.beginPath(); ctx.arc(icx, icy, icon * 0.32, 0, Math.PI * 2); ctx.strokeStyle = rgba(accent, 0.4); ctx.lineWidth = 3 * U; ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(icx, icy, icon / 2, 0, Math.PI * 2); ctx.fillStyle = rgba(accent, 0.16); ctx.fill();
        ctx.lineWidth = 3 * U; ctx.strokeStyle = rgba(accent, 0.65); ctx.stroke();
        if (p.style === 'ptaszki') drawCheck(ctx, icx, icy, icon * 0.62, { color: accent, p: seg(t, t0 + 0.15, t0 + 0.5) });
        else { ctx.fillStyle = accent; ctx.font = font(800, icon * 0.46); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), icx, icy + icon * 0.03); }
      }
      ctx.restore();
      // tekst
      const tx = x + pad + icon + 26 * U;
      ctx.beginPath(); ctx.rect(tx - 4 * U, yy - 10 * U, textW + 8 * U, rowH + 20 * U); ctx.clip();
      ctx.font = font(500, itemSize); ctx.fillStyle = PALETTE.text0; ctx.textBaseline = 'middle';
      const off = (1 - ease.outCubic(seg(t, t0 + 0.05, t0 + 0.6))) * -40 * U;
      const textTop = yy + (rowH - lines.length * itemLineH) / 2;
      lines.forEach((ln, li) => ctx.fillText(ln, tx + off, textTop + itemLineH * (li + 0.5)));
      ctx.restore();
      yy += rowH + gap;
    });
    ctx.restore();
  },
};

// ════════════════════════════ PASEK ROZDZIAŁÓW ════════════════════════════
const progressBar = {
  id: 'progress-bar', name: 'Pasek rozdziałów', category: 'Nawigacja', defaultDuration: 6,
  params: [
    { key: 'chapters', label: 'Rozdziały (jeden na linię)', type: 'textarea', default: 'Wstęp\nSprzęt\nŚwiatło\nKompozycja\nPodsumowanie' },
    { key: 'current', label: 'Bieżący rozdział (nr)', type: 'number', default: 3, min: 1, max: 20 },
    { key: 'position', label: 'Położenie', type: 'select', default: 'dół', options: [{ value: 'dół', label: 'Na dole' }, { value: 'góra', label: 'Na górze' }] },
    { key: 'showLabels', label: 'Podpisy pod paskiem', type: 'bool', default: true },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const ch = String(p.chapters || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (!ch.length) return;
    const cur = clamp(Math.round(Number(p.current) || 1), 1, ch.length) - 1;
    const top = p.position === 'góra';
    const bw = w * (V ? 0.86 : 0.84), bx = (w - bw) / 2;
    const barH = 12 * U, gap = 10 * U;
    const labels = p.showLabels && !V;
    const by = top ? h * 0.1 + 90 * U : h - h * (V ? 0.16 : 0.09) - (labels ? 44 * U : 0);
    const segW = (bw - gap * (ch.length - 1)) / ch.length;
    const k = spring(t, 160, 18), o = ease.inCubic(seg(t, duration - 0.6, duration));
    ctx.save();
    ctx.globalAlpha = clamp(k * 2) * (1 - o);
    ctx.translate(0, ((1 - k) * 50 * U + o * 30 * U) * (top ? -1 : 1));
    const fill = ease.inOutCubic(seg(t, 0.6, duration - 0.6));
    ch.forEach((name, i) => {
      const sx = bx + i * (segW + gap);
      const sk = ease.outCubic(seg(t, 0.1 + i * 0.06, 0.6 + i * 0.06));
      ctx.save();
      ctx.globalAlpha *= sk;
      ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 16 * U; ctx.shadowOffsetY = 4 * U;
      fillRound(ctx, sx, by, segW, barH, barH / 2, 'rgba(255,255,255,0.22)');
      ctx.restore();
      ctx.save(); ctx.globalAlpha *= sk;
      const f = i < cur ? 1 : i === cur ? fill : 0;
      if (f > 0) {
        ctx.shadowColor = rgba(accent, i === cur ? 0.8 : 0.3); ctx.shadowBlur = 14 * U;
        fillRound(ctx, sx, by, Math.max(barH, segW * f), barH, barH / 2, i === cur ? accent : lighten(accent, 0.25));
      }
      if (i === cur) { // znacznik pozycji
        const kx = sx + Math.max(barH / 2, segW * f);
        ctx.beginPath(); ctx.arc(kx, by + barH / 2, barH * 1.05, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 10 * U; ctx.fill();
      }
      if (labels) {
        ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 10 * U;
        ctx.font = font(i === cur ? 700 : 500, 26 * U); ctx.textBaseline = 'top'; ctx.textAlign = 'left';
        ctx.fillStyle = i === cur ? '#ffffff' : 'rgba(255,255,255,0.62)';
        ctx.fillText(ellipsize(ctx, name, segW - 4 * U), sx, by + barH + 18 * U);
      }
      ctx.restore();
    });
    // pigułka z bieżącym rozdziałem
    const pk = easeOutBack(seg(t, 0.35, 0.85), 1.6);
    const tag = `${cur + 1}/${ch.length}`;
    ctx.font = font(800, 28 * U); const tagW = ctx.measureText(tag).width + 36 * U;
    ctx.font = font(700, 36 * U); const nameW = Math.min(bw - tagW - 80 * U, ctx.measureText(ch[cur]).width);
    const pillH = 68 * U, pillW = tagW + nameW + 64 * U;
    const curX = bx + cur * (segW + gap);
    const px = clamp(V ? bx : curX, bx, bx + bw - pillW);
    const py = top ? by + barH + (labels ? 64 : 26) * U : by - pillH - 26 * U;
    ctx.save();
    ctx.globalAlpha *= clamp(pk * 1.5);
    scaleAround(ctx, px + 20 * U, py + pillH / 2, lerp(0.7, 1, pk));
    glassCard(ctx, px, py, pillW, pillH, pillH / 2, U);
    fillRound(ctx, px + 12 * U, py + 12 * U, tagW, pillH - 24 * U, (pillH - 24 * U) / 2, accent);
    ctx.fillStyle = isLight(accent) ? '#14161b' : '#fff'; ctx.font = font(800, 28 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(tag, px + 12 * U + tagW / 2, py + pillH / 2 + 1 * U);
    ctx.fillStyle = PALETTE.text0; ctx.font = font(700, 36 * U); ctx.textAlign = 'left';
    ctx.fillText(ellipsize(ctx, ch[cur], nameW + 1), px + 12 * U + tagW + 22 * U, py + pillH / 2 + 2 * U);
    ctx.restore();
    ctx.restore();
  },
};

// ════════════════════════════ STRZAŁKA Z OPISEM ════════════════════════════
const arrowCallout = {
  id: 'arrow-callout', name: 'Strzałka z opisem', category: 'Wskazanie', defaultDuration: 5,
  params: [
    { key: 'label', label: 'Opis', type: 'textarea', default: 'Tu ustawiasz ostrość' },
    { key: 'x', label: 'Cel X (% szerokości)', type: 'number', default: 68, min: 0, max: 100 },
    { key: 'y', label: 'Cel Y (% wysokości)', type: 'number', default: 42, min: 0, max: 100 },
    { key: 'side', label: 'Opis po stronie', type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Automatycznie' }, { value: 'lewo', label: 'Lewej' }, { value: 'prawo', label: 'Prawej' }, { value: 'góra', label: 'Górnej' }, { value: 'dół', label: 'Dolnej' }] },
    { key: 'pulse', label: 'Pulsujący cel', type: 'bool', default: true },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const tx = clamp(Number(p.x ?? 50) / 100) * w, ty = clamp(Number(p.y ?? 50) / 100) * h;
    let side = p.side || 'auto';
    if (side === 'auto') side = V ? (ty > h * 0.5 ? 'góra' : 'dół') : (tx > w * 0.5 ? 'lewo' : 'prawo');
    const o = ease.inCubic(seg(t, duration - 0.5, duration));
    ctx.save();
    ctx.globalAlpha = 1 - o;
    // cel
    const rk = easeOutBack(seg(t, 0, 0.45), 2);
    const R = 34 * U;
    ctx.save();
    if (p.pulse) for (let i = 0; i < 2; i++) { const ph = ((t * 0.9 + i * 0.5) % 1); ripple(ctx, tx, ty, R * 2.6, ph, accent, 5 * U); }
    ctx.beginPath(); ctx.arc(tx, ty, R * rk, 0, Math.PI * 2); ctx.lineWidth = 6 * U; ctx.strokeStyle = accent;
    ctx.shadowColor = rgba(accent, 0.8); ctx.shadowBlur = 18 * U; ctx.stroke();
    ctx.beginPath(); ctx.arc(tx, ty, R * 0.3 * rk, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.restore();
    // etykieta
    const size = 38 * U, pad = 30 * U;
    ctx.font = font(700, size);
    const lines = wrapText(ctx, p.label, (V ? 0.7 * w : 560 * U)).slice(0, 4);
    const lw = Math.max(...lines.map(l => ctx.measureText(l).width)) + pad * 2 + 22 * U;
    const lh = lines.length * size * 1.3 + pad * 1.6;
    const dist = (V ? 300 : 340) * U;
    let lx, ly;
    if (side === 'lewo') { lx = tx - dist - lw; ly = ty - dist * 0.55 - lh / 2; }
    else if (side === 'prawo') { lx = tx + dist; ly = ty - dist * 0.55 - lh / 2; }
    else if (side === 'góra') { lx = tx - lw / 2 - dist * 0.25; ly = ty - dist - lh; }
    else { lx = tx - lw / 2 + dist * 0.25; ly = ty + dist; }
    const m = 30 * U;
    lx = clamp(lx, m, w - lw - m); ly = clamp(ly, m, h - lh - m);
    // strzałka: z krawędzi etykiety do celu
    const lcx = lx + lw / 2, lcy = ly + lh / 2;
    let sx, sy;
    if (side === 'lewo') { sx = lx + lw + 14 * U; sy = lcy; } else if (side === 'prawo') { sx = lx - 14 * U; sy = lcy; }
    else if (side === 'góra') { sx = lcx; sy = ly + lh + 14 * U; } else { sx = lcx; sy = ly - 14 * U; }
    const ang = Math.atan2(sy - ty, sx - tx);
    const ex = tx + Math.cos(ang) * (R + 16 * U), ey = ty + Math.sin(ang) * (R + 16 * U);
    const mx = (sx + ex) / 2, my = (sy + ey) / 2, nx = -(ey - sy), ny = ex - sx, nl = Math.hypot(nx, ny) || 1;
    const bend = 0.22 * (side === 'lewo' || side === 'dół' ? 1 : -1);
    const ap = ease.inOutCubic(seg(t, 0.5, 1.15));
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 12 * U;
    drawCurvedArrow(ctx, sx, sy, mx + nx / nl * Math.hypot(nx, ny) * bend, my + ny / nl * Math.hypot(nx, ny) * bend, ex, ey, { color: '#fff', width: 7 * U, head: 30 * U, p: ap });
    ctx.restore();
    const lk = spring(t - 0.2, 200, 16);
    ctx.save();
    ctx.globalAlpha *= clamp(lk * 2);
    scaleAround(ctx, lcx, lcy, lerp(0.6, 1, lk));
    glassCard(ctx, lx, ly, lw, lh, 22 * U, U, { glow: accent });
    fillRound(ctx, lx + pad, ly + pad * 0.8 + size * 0.15, 8 * U, lines.length * size * 1.3 - size * 0.3, 4 * U, accent);
    ctx.fillStyle = PALETTE.text0; ctx.textBaseline = 'top'; ctx.font = font(700, size);
    lines.forEach((ln, i) => ctx.fillText(ln, lx + pad + 22 * U, ly + pad * 0.8 + i * size * 1.3 + size * 0.06));
    ctx.restore();
    ctx.restore();
  },
};

// ════════════════════════════ PINEZKA NA MAPIE ════════════════════════════
function streetMap(ctx, w, h, t, accent, U) {
  ctx.fillStyle = '#121419'; ctx.fillRect(0, 0, w, h);
  const m = Math.max(w, h);
  // parki
  for (let i = 0; i < 7; i++) {
    const x = rand(i, 4) * w, y = rand(i + 3, 4) * h, r = (0.06 + rand(i, 9) * 0.08) * m;
    ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.6, rand(i, 2) * 3, 0, Math.PI * 2); ctx.fillStyle = 'rgba(62,199,184,0.07)'; ctx.fill();
  }
  // rzeka
  ctx.beginPath(); ctx.moveTo(-0.1 * w, h * 0.78);
  ctx.bezierCurveTo(w * 0.25, h * 0.55, w * 0.55, h * 1.05, w * 1.1, h * 0.7);
  ctx.lineWidth = 0.045 * m; ctx.strokeStyle = 'rgba(80,120,200,0.18)'; ctx.stroke();
  // ulice – siatka z lekkim obrotem
  ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-0.18);
  for (let i = -14; i <= 14; i++) {
    const major = i % 4 === 0;
    ctx.lineWidth = (major ? 7 : 2.5) * U; ctx.strokeStyle = major ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.06)';
    const off = i * 0.075 * m + (rand(i, 7) - 0.5) * 0.02 * m;
    ctx.beginPath(); ctx.moveTo(-m, off); ctx.lineTo(m, off + (rand(i, 3) - 0.5) * 0.1 * m); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(off, -m); ctx.lineTo(off + (rand(i, 5) - 0.5) * 0.1 * m, m); ctx.stroke();
  }
  ctx.lineWidth = 10 * U; ctx.strokeStyle = rgba(PALETTE.warn, 0.16);
  ctx.beginPath(); ctx.moveTo(-m, -m * 0.3); ctx.lineTo(m, m * 0.25); ctx.stroke();
  ctx.restore();
  const vg = ctx.createRadialGradient(w / 2, h / 2, m * 0.2, w / 2, h / 2, m * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.65)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
}
const mapPin = {
  id: 'map-pin', name: 'Pinezka na mapie', category: 'Wskazanie', defaultDuration: 5,
  params: [
    { key: 'place', label: 'Miejsce', type: 'text', default: 'Kraków' },
    { key: 'detail', label: 'Szczegół', type: 'text', default: 'Rynek Główny · 50,06° N' },
    { key: 'map', label: 'Stylizowana mapa w tle', type: 'bool', default: true },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: A },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || A;
    const o = ease.inCubic(seg(t, duration - 0.6, duration));
    ctx.save();
    if (p.map) {
      ctx.save(); ctx.globalAlpha = 1 - o * 0; scaleAround(ctx, w / 2, h / 2, lerp(1.25, 1.05, ease.outCubic(seg(t, 0, duration))));
      streetMap(ctx, w, h, t, accent, U); ctx.restore();
    }
    ctx.globalAlpha = 1 - o;
    const px = w / 2, py = h * (V ? 0.5 : 0.56);
    const drop = spring(t - 0.2, 180, 11);
    const ps = 150 * U;
    // cień i pulsy
    ctx.save();
    const sk = clamp(drop);
    ctx.beginPath(); ctx.ellipse(px, py, ps * 0.32 * sk, ps * 0.1 * sk, 0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
    for (let i = 0; i < 2; i++) {
      const ph = ((t - 0.55) * 0.7 + i * 0.5); if (ph > 0) {
        const f = ph % 1; ctx.save(); ctx.translate(px, py); ctx.scale(1, 0.38); ripple(ctx, 0, 0, ps * 1.6, f, accent, 6 * U); ctx.restore();
      }
    }
    ctx.restore();
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 24 * U; ctx.shadowOffsetY = 10 * U;
    const yOff = (1 - drop) * -h * 0.35;
    ctx.globalAlpha *= clamp(drop * 3);
    drawPin(ctx, px, py + yOff, ps, accent, '#fff');
    ctx.restore();
    // etykieta
    const lk = spring(t - 0.75, 190, 17);
    const nameSize = 56 * U, detSize = 28 * U;
    ctx.font = font(800, nameSize); const nw = ctx.measureText(p.place || '').width;
    ctx.font = font(500, detSize); const dw = ctx.measureText(p.detail || '').width;
    const cw = Math.min(w * 0.8, Math.max(nw, dw) + 80 * U), chh = p.detail ? 150 * U : 104 * U;
    const cx = V ? px - cw / 2 : px + ps * 0.62, cy = V ? py + 60 * U : py - ps * 0.66 - chh / 2;
    ctx.save(); ctx.globalAlpha *= clamp(lk * 2);
    scaleAround(ctx, V ? px : cx, cy + chh / 2, lerp(0.6, 1, lk));
    ctx.translate((1 - lk) * (V ? 0 : -30 * U), 0);
    glassCard(ctx, cx, cy, cw, chh, 24 * U, U, { glow: accent });
    ctx.fillStyle = PALETTE.text0; ctx.font = font(800, nameSize); ctx.textBaseline = 'alphabetic';
    ctx.fillText(ellipsize(ctx, p.place, cw - 80 * U), cx + 40 * U, cy + (p.detail ? 78 : 72) * U);
    if (p.detail) { ctx.fillStyle = PALETTE.text1; ctx.font = font(500, detSize); ctx.fillText(ellipsize(ctx, p.detail, cw - 80 * U), cx + 40 * U, cy + 122 * U); }
    ctx.restore();
    ctx.restore();
  },
};

export const TEXT_TEMPLATES = [title, lowerThird, quote, list, progressBar, arrowCallout, mapPin];
