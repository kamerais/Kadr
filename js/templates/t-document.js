// Kadr – szablon „Dokument z zakreśleniem”: artykuł wyskakuje, kamera zbliża się do akapitu,
// marker zakreśla cytat, a dymek z ciekawostką wyjaśnia, o co chodzi.
import {
  FONT, SERIF, PALETTE, clamp, lerp, seg, ease, easeOutBack, spring, rgba, lighten, darken, mixColor,
  unit, isVertical, roundRect, fillRound, glassCard, wrapText, ellipsize, font, mediaImage, drawCover, placeholderArt,
  drawBulb, storyTime, rand, imgSize,
} from './anim.js';

const DOC_W = 1000, PAD = 72, COL = DOC_W - PAD * 2;
const BODY = 27, BODY_LH = 46, PARA_GAP = 24;

function normalize(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

/** Układ artykułu w jednostkach dokumentu (szerokość 1000). Słowa znają swoje pozycje i przynależność do cytatu. */
function layoutDoc(ctx, p, hasImage, frag) {
  let body = String(p.body || '').replace(/\r/g, '');
  const quote = normalize(p.quote);
  // cytat musi występować w treści – jeśli go nie ma, dopisz jako osobny akapit po pierwszym
  if (quote && !normalize(body).toLowerCase().includes(quote.toLowerCase())) {
    const paras = body.split(/\n\s*\n|\n/);
    paras.splice(Math.min(1, paras.length), 0, quote);
    body = paras.join('\n');
  }
  const paras = body.split(/\n+/).map(normalize).filter(Boolean);
  let y = 0;
  const L = { meta: 0, title: [], words: [], lines: [], image: null };
  y = 64;
  L.metaY = y; y += 52;
  ctx.font = font(700, 52, SERIF);
  L.title = wrapText(ctx, p.title || '', COL).slice(0, 3);
  L.titleY = y; y += L.title.length * 62 + 8;
  L.bylineY = y; y += 40;
  L.ruleY = y; y += 36;
  if (frag) return layoutPhoto(L, y, p, frag);
  if (hasImage) { L.image = { x: PAD, y, w: COL, h: Math.round(COL * 0.42) }; y += L.image.h + 18; L.captionY = y; y += 44; }
  // treść
  ctx.font = font(400, BODY, SERIF);
  const space = ctx.measureText(' ').width;
  const qLow = quote.toLowerCase();
  // znajdź cytat w znormalizowanym tekście akapitów
  for (const para of paras) {
    const low = para.toLowerCase();
    const qi = qLow ? low.indexOf(qLow) : -1;
    const qEnd = qi >= 0 ? qi + qLow.length : -1;
    const words = [];
    for (const m of para.matchAll(/\S+/g)) words.push({ text: m[0], s: m.index, e: m.index + m[0].length });
    let x = 0;
    L.lines.push({ y, words: [] });
    for (const wd of words) {
      const ww = ctx.measureText(wd.text).width;
      if (x > 0 && x + ww > COL) { y += BODY_LH; x = 0; L.lines.push({ y, words: [] }); }
      const inQ = qi >= 0 && !L._qDone && wd.e > qi && wd.s < qEnd;
      const item = { text: wd.text, x: PAD + x, y, w: ww, q: inQ, line: L.lines.length - 1 };
      L.words.push(item); L.lines[L.lines.length - 1].words.push(item);
      x += ww + space;
    }
    if (qi >= 0) L._qDone = true;
    y += BODY_LH + PARA_GAP;
  }
  L.height = y - PARA_GAP + PAD - 10;
  // odcinki zakreślenia (po liniach)
  L.marks = [];
  for (const ln of L.lines) {
    const q = ln.words.filter(w => w.q);
    if (!q.length) continue;
    const x0 = q[0].x - 6, x1 = q[q.length - 1].x + q[q.length - 1].w + 6;
    L.marks.push({ x0, x1, y: ln.y, yTop: ln.y - BODY * 0.78, hh: BODY * 1.08, len: x1 - x0 });
  }
  L.markLen = L.marks.reduce((s, m) => s + m.len, 0);
  if (L.marks.length) {
    L.qTop = L.marks[0].y - BODY * 0.95; L.qBottom = L.marks[L.marks.length - 1].y + BODY * 0.45;
    L.qLeft = Math.min(...L.marks.map(m => m.x0)); L.qRight = Math.max(...L.marks.map(m => m.x1));
  }
  return L;
}

/** Tryb „własne zdjęcie fragmentu”: zamiast treści – zrzut/zdjęcie, a zakreślenie idzie po wskazanym obszarze. */
function layoutPhoto(L, y, p, frag) {
  const ar = frag.width && frag.height ? frag.height / frag.width : 0.5625;
  const fh = Math.round(Math.min(COL * ar, COL * 1.6));
  L.frag = { x: PAD, y, w: COL, h: fh };
  const pc = (v, d) => clamp((Number.isFinite(+v) ? +v : d) / 100, 0, 1);
  const rx = pc(p.fragX, 4), ry = pc(p.fragY, 40), rw = pc(p.fragW, 92), rh = pc(p.fragH, 14);
  const x0 = PAD + rx * COL, x1 = PAD + Math.min(1, rx + rw) * COL;
  const y0 = y + ry * fh, y1 = y + Math.min(1, ry + rh) * fh;
  const rows = Math.max(1, Math.round((y1 - y0) / BODY_LH));
  const rowH = (y1 - y0) / rows;
  L.marks = [];
  for (let i = 0; i < rows; i++) L.marks.push({ x0, x1, y: y0 + rowH * (i + 0.8), yTop: y0 + rowH * i + rowH * 0.05, hh: rowH * 0.9, len: x1 - x0 });
  L.markLen = L.marks.reduce((s, m) => s + m.len, 0);
  L.qTop = y0; L.qBottom = y1; L.qLeft = x0; L.qRight = x1;
  L.region = { x0, y0, x1, y1 };
  L.height = y + fh + PAD;
  return L;
}

const documentHighlight = {
  id: 'document-highlight', name: 'Dokument z zakreśleniem', category: 'Dokumenty', defaultDuration: 9,
  params: [
    { key: 'title', label: 'Tytuł artykułu', type: 'text', default: 'Sen porządkuje pamięć – nowe badanie pokazuje, jak to działa' },
    { key: 'kicker', label: 'Dział', type: 'text', default: 'Nauka' },
    { key: 'source', label: 'Źródło / autor', type: 'text', default: 'Tygodnik Odkrycia · Ewa Nowak · 6 min czytania' },
    { key: 'body', label: 'Treść (akapity w liniach)', type: 'textarea', hideIf: 'fragment', default: 'Naukowcy od lat podejrzewali, że sen odgrywa ważną rolę w utrwalaniu wspomnień. Dopiero teraz udało się to zaobserwować w czasie rzeczywistym u ponad dwustu ochotników.\nW trakcie głębokiego snu mózg odtwarza wydarzenia z całego dnia, ale robi to nawet dwadzieścia razy szybciej niż w rzeczywistości. Badacze porównują ten proces do przewijania nagrania przed archiwizacją.\nCo ciekawe, osoby, które drzemały po nauce, zapamiętywały o jedną trzecią więcej słówek niż grupa kontrolna. Efekt utrzymywał się jeszcze tydzień po eksperymencie.\nAutorzy podkreślają jednak, że krótka drzemka nie zastąpi pełnej nocy snu.' },
    { key: 'quote', label: 'Zakreślony fragment (z treści)', type: 'text', hideIf: 'fragment', default: 'mózg odtwarza wydarzenia z całego dnia, ale robi to nawet dwadzieścia razy szybciej niż w rzeczywistości' },
    { key: 'fragment', label: 'Własne zdjęcie fragmentu (zamiast treści)', type: 'media', default: '' },
    { key: 'fragRegion', label: 'Obszar do zakreślenia', type: 'region', mediaKey: 'fragment', keys: ['fragX', 'fragY', 'fragW', 'fragH'], showIf: 'fragment' },
    { key: 'fragX', type: 'number', default: 4, hidden: true },
    { key: 'fragY', type: 'number', default: 40, hidden: true },
    { key: 'fragW', type: 'number', default: 92, hidden: true },
    { key: 'fragH', type: 'number', default: 14, hidden: true },
    { key: 'showNote', label: 'Pokaż ciekawostkę', type: 'bool', default: false },
    { key: 'noteLabel', label: 'Etykieta dymka', type: 'text', showIf: 'showNote', default: 'Ciekawostka' },
    { key: 'note', label: 'Treść dymka', type: 'textarea', showIf: 'showNote', default: 'To dlatego po nocy z dobrym snem rzeczy „same się układają” – mózg zrobił powtórkę za nas.' },
    { key: 'image', label: 'Zdjęcie w artykule', type: 'media', hideIf: 'fragment', default: '' },
    { key: 'imagePlaceholder', label: 'Ilustracja zastępcza bez zdjęcia', type: 'bool', hideIf: 'fragment', default: true },
    { key: 'paper', label: 'Papier', type: 'select', default: 'jasny', options: [{ value: 'jasny', label: 'Jasny' }, { value: 'ciemny', label: 'Ciemny' }] },
    { key: 'marker', label: 'Kolor markera', type: 'color', default: '#ffd84d' },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: PALETTE.accent },
  ],
  draw(ctx, { t: rt, duration, w, h, params: p, getImage }) {
    const U = unit(w, h), V = isVertical(w, h);
    const accent = p.accent || PALETTE.accent, marker = p.marker || '#ffd84d';
    const dark = p.paper === 'ciemny';
    const t = storyTime(rt, Math.max(0, duration - 0.8), 8.2);
    const img = mediaImage(getImage, p.image);
    const fragImg = p.fragment ? mediaImage(getImage, p.fragment) : null;
    const frag = p.fragment ? (fragImg ? { img: fragImg, width: imgSize(fragImg)[0], height: imgSize(fragImg)[1] } : { img: null }) : null;
    const hasImage = !frag && (!!img || !!p.imagePlaceholder);
    ctx.save();
    const L = layoutDoc(ctx, p, hasImage, frag);
    const hasQ = L.marks.length > 0;
    // ── kamera ──
    const s0 = (V ? w * 0.9 : Math.min(w * 0.5, h * 0.95)) / DOC_W;
    const topMargin = h * (V ? 0.1 : 0.08);
    const F0 = [DOC_W / 2, (h / 2 - topMargin) / s0];
    const qcx = hasQ ? (L.qLeft + L.qRight) / 2 : DOC_W / 2, qcy = hasQ ? (L.qTop + L.qBottom) / 2 : F0[1];
    const Z1 = Math.max(V ? 1.22 : 1.4, Math.min(2.1, (w * (V ? 0.94 : 0.8)) / (COL * s0)));
    const qScreenY = h * (V ? 0.34 : 0.36);
    const F1 = [lerp(DOC_W / 2, qcx, 0.6), qcy + (h / 2 - qScreenY) / (s0 * Z1)];
    // papier musi wypełniać kadr po zbliżeniu (ważne w pionie)
    const paperH = hasQ ? Math.max(L.height, F1[1] + h / 2 / (s0 * Z1) + 80) : L.height;
    const zk = hasQ ? ease.inOutCubic(seg(t, 1.1, 2.5)) : 0;
    const zoom = lerp(1, Z1, zk) * (1 + 0.035 * seg(t, 2.5, 8.2));
    const F = [lerp(F0[0], F1[0], zk), lerp(F0[1], F1[1], zk)];
    const S = s0 * zoom;
    const toScreen = (x, y) => [w / 2 + (x - F[0]) * S, h / 2 + (y - F[1]) * S];
    // ── wejście / wyjście ──
    const pk = spring(t, 120, 13);
    const out = ease.inCubic(seg(rt, duration - 0.75, duration));
    ctx.globalAlpha = clamp(pk * 2) * (1 - out);
    const [pcx, pcy] = [w / 2, h / 2];
    ctx.translate(pcx, pcy);
    ctx.scale(lerp(0.82, 1, pk) * (1 - out * 0.12), lerp(0.82, 1, pk) * (1 - out * 0.12));
    ctx.rotate((1 - clamp(pk, 0, 1.1)) * -0.05);
    ctx.translate(-pcx, -pcy + (1 - pk) * 120 * U);

    // ── papier ──
    ctx.save();
    ctx.translate(w / 2 - F[0] * S, h / 2 - F[1] * S);
    ctx.scale(S, S);
    const paperFill = dark ? '#1b1e25' : '#fbfaf6';
    const ink = dark ? '#e6e8ee' : '#22252c', inkSoft = dark ? '#9aa1af' : '#6c707a';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 60 * U; ctx.shadowOffsetY = 24 * U;
    fillRound(ctx, 0, 0, DOC_W, paperH, 18, paperFill);
    ctx.restore();
    // delikatna faktura papieru
    if (!dark) {
      const g = ctx.createLinearGradient(0, 0, DOC_W, paperH);
      g.addColorStop(0, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(230,226,215,0.35)');
      roundRect(ctx, 0, 0, DOC_W, paperH, 18); ctx.fillStyle = g; ctx.fill();
    }
    // dział + źródło
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.font = font(800, 17); ctx.letterSpacing = '2px';
    const kick = (p.kicker || '').toUpperCase();
    const kw = kick ? ctx.measureText(kick).width + 28 : 0;
    if (kick) { fillRound(ctx, PAD, L.metaY - 24, kw, 34, 17, accent); ctx.fillStyle = '#fff'; ctx.fillText(kick, PAD + 14, L.metaY - 1); }
    ctx.letterSpacing = '0px';
    ctx.fillStyle = inkSoft; ctx.font = font(500, 19);
    ctx.fillText('kadr.example / artykuły', PAD + kw + (kick ? 16 : 0), L.metaY - 1);
    // tytuł
    ctx.fillStyle = ink; ctx.font = font(700, 52, SERIF);
    L.title.forEach((ln, i) => ctx.fillText(ln, PAD, L.titleY + 46 + i * 62));
    ctx.fillStyle = inkSoft; ctx.font = font(500, 20);
    ctx.fillText(ellipsize(ctx, p.source || '', COL), PAD, L.bylineY + 22);
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'; ctx.fillRect(PAD, L.ruleY + 8, COL, 2);
    // zdjęcie
    if (L.image) {
      const { x, y, w: iw, h: ih } = L.image;
      ctx.save(); roundRect(ctx, x, y, iw, ih, 12); ctx.clip();
      if (!img || !drawCover(ctx, img, x, y, iw, ih)) placeholderArt(ctx, x, y, iw, ih, rt, [PALETTE.accent3, accent, PALETTE.accent2], 4);
      ctx.restore();
      ctx.fillStyle = inkSoft; ctx.font = font('italic 400', 18, SERIF);
      ctx.fillText('Fot. materiały prasowe', x, L.captionY + 8);
    }
    // własne zdjęcie fragmentu + przyciemnienie poza zakreślonym obszarem
    if (L.frag) {
      const { x, y, w: iw, h: ih } = L.frag;
      ctx.save(); roundRect(ctx, x, y, iw, ih, 10); ctx.clip();
      if (frag.img) ctx.drawImage(frag.img, x, y, iw, ih);
      else placeholderArt(ctx, x, y, iw, ih, rt, [PALETTE.accent3, accent, PALETTE.accent2], 4);
      const dk = hasQ ? ease.inOutQuad(seg(t, 1.6, 2.6)) : 0;
      if (dk > 0 && L.region) {
        const r = L.region;
        ctx.beginPath(); ctx.rect(x, y, iw, ih); ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        ctx.fillStyle = rgba(paperFill, 0.55 * dk); ctx.fill('evenodd');
      }
      ctx.restore();
    }
    // zakreślenie (pod tekstem, efekt „multiply”)
    const hp = ease.inOutQuad(seg(t, 2.55, 3.75));
    if (hasQ && hp > 0) {
      let remain = hp * L.markLen;
      ctx.save();
      ctx.globalCompositeOperation = dark ? 'source-over' : 'multiply';
      ctx.fillStyle = rgba(marker, dark ? 0.42 : 0.85);
      L.marks.forEach((m, i) => {
        if (remain <= 0) return;
        const len = Math.min(m.len, remain); remain -= len;
        const yTop = m.yTop, hh = m.hh, j = (rand(i, 2) - 0.5) * 4;
        ctx.beginPath();
        ctx.moveTo(m.x0 + 3, yTop + j);
        ctx.lineTo(m.x0 + len, yTop + 1 - j * 0.5);
        ctx.quadraticCurveTo(m.x0 + len + 5, yTop + hh / 2, m.x0 + len - 1, yTop + hh + j * 0.3);
        ctx.lineTo(m.x0 - 1, yTop + hh - j * 0.4);
        ctx.quadraticCurveTo(m.x0 - 5, yTop + hh / 2, m.x0 + 3, yTop + j);
        ctx.fill();
      });
      ctx.restore();
    }
    // dalsza część artykułu (szkielet linii), gdy papier jest dłuższy niż treść
    for (let yy = L.height - PAD + 30, i = 0; yy < paperH - PAD; yy += BODY_LH, i++) {
      if (i % 4 === 3) continue;
      fillRound(ctx, PAD, yy - BODY * 0.55, COL * (i % 4 === 2 ? 0.55 : 0.92 - rand(i, 6) * 0.08), BODY * 0.42, BODY * 0.21, dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)');
    }
    // treść
    const dim = hasQ ? ease.inOutQuad(seg(t, 1.6, 2.6)) : 0;
    ctx.font = font(400, BODY, SERIF);
    for (const wd of L.words) {
      ctx.fillStyle = ink;
      ctx.globalAlpha = (wd.q ? 1 : 1 - dim * 0.6);
      ctx.fillText(wd.text, wd.x, wd.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // ── dymek z ciekawostką ──
    if (hasQ && p.showNote && (p.note || p.noteLabel)) {
      const bk = spring(t - 3.85, 190, 15);
      if (bk > 0.001) {
        const [qx0, qy0] = toScreen(L.qLeft, L.qTop), [qx1, qy1] = toScreen(L.qRight, L.qBottom);
        const bw = V ? w * 0.86 : Math.min(w * 0.46, 860 * U);
        const pad = 40 * U, ns = (V ? 38 : 34) * U, ls = 26 * U;
        ctx.font = font(500, ns);
        const lines = wrapText(ctx, p.note || '', bw - pad * 2).slice(0, 5);
        const headH = p.noteLabel ? 64 * U : 0;
        const bh = pad * 2 + headH + lines.length * ns * 1.38 - ns * 0.3;
        const lastMark = L.marks[L.marks.length - 1];
        const [mx] = toScreen((lastMark.x0 + lastMark.x0 + lastMark.len) / 2, lastMark.y);
        let bx = V ? (w - bw) / 2 : clamp(mx - bw * 0.35, w * 0.06, w * 0.94 - bw);
        let by = qy1 + 56 * U, below = true;
        if (by + bh > h - 40 * U) { by = qy0 - 56 * U - bh; below = false; }
        const tailX = clamp(mx, bx + 70 * U, bx + bw - 70 * U);
        ctx.save();
        ctx.globalAlpha *= clamp(bk * 2);
        const ox = tailX, oy = below ? by : by + bh;
        ctx.translate(ox, oy); ctx.scale(lerp(0.5, 1, bk), lerp(0.5, 1, bk)); ctx.translate(-ox, -oy);
        // ogon
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 30 * U;
        ctx.beginPath();
        const tw = 34 * U, th = 30 * U;
        if (below) { ctx.moveTo(tailX - tw, by + 2); ctx.lineTo(tailX, by - th); ctx.lineTo(tailX + tw, by + 2); }
        else { ctx.moveTo(tailX - tw, by + bh - 2); ctx.lineTo(tailX, by + bh + th); ctx.lineTo(tailX + tw, by + bh - 2); }
        ctx.closePath(); ctx.fillStyle = 'rgba(22,24,30,0.96)'; ctx.fill();
        ctx.restore();
        glassCard(ctx, bx, by, bw, bh, 26 * U, U, { fill: 'rgba(22,24,30,0.96)', glow: accent });
        let yy = by + pad;
        if (p.noteLabel) {
          const ik = easeOutBack(seg(t, 4.0, 4.4), 2.5);
          ctx.save(); ctx.translate(bx + pad + 24 * U, yy + 22 * U); ctx.scale(ik, ik);
          ctx.beginPath(); ctx.arc(0, 0, 24 * U, 0, Math.PI * 2); ctx.fillStyle = accent; ctx.fill();
          drawBulb(ctx, 0, 0, 34 * U, '#fff');
          ctx.restore();
          ctx.fillStyle = accent; ctx.font = font(800, ls); ctx.letterSpacing = `${ls * 0.12}px`; ctx.textBaseline = 'middle';
          ctx.fillText(p.noteLabel.toUpperCase(), bx + pad + 64 * U, yy + 23 * U);
          ctx.letterSpacing = '0px';
          yy += headH;
        }
        ctx.font = font(500, ns); ctx.fillStyle = PALETTE.text0; ctx.textBaseline = 'top';
        lines.forEach((ln, i) => {
          const lk = ease.outCubic(seg(t, 4.05 + i * 0.08, 4.5 + i * 0.08));
          ctx.globalAlpha = clamp(bk * 2) * lk * (1 - out);
          ctx.fillText(ln, bx + pad, yy + i * ns * 1.38 + (1 - lk) * 14 * U);
        });
        ctx.restore();
      }
    }
    ctx.restore();
  },
};

export const DOC_TEMPLATES = [documentHighlight];
