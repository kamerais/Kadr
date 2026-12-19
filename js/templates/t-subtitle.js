// Kadr – szablon „Napis” (klipy na ścieżce napisów, track.role === 'subtitles').
// Jeden klip = jedna plansza napisu. Czasy słów (params.words) są względem początku klipu.
// Rysowanie zależy tylko od t, w, h i parametrów – działa w kadrze 16:9 i 9:16 (eksport w pionie rysuje napisy
// ponownie w rozdzielczości wyjściowej).
import { FONT, clamp, seg, ease, springAt, rgba, unit, isVertical, roundRect, font } from './anim.js';

/**
 * Gotowe style napisów. size – px przy krótszym boku 1080. mode – sposób dzielenia słów na plansze:
 *  classic: do 2 linii / ~42 znaków, single: 1–3 słowa, z których widać bieżące, short: 2–4 słowa.
 */
export const SUBTITLE_STYLES = [
  { id: 'czysty', label: 'Klasyczne', desc: 'Spokojny biały tekst z cieniem, 2 linie', mode: 'classic',
    weight: 600, size: 46, upper: false, color: '#ffffff', accent: '#ffd166', stroke: 0, shadow: 0.85, box: null, highlight: 'none', anim: 'fade', maxLines: 2 },
  { id: 'impuls', label: 'Impuls', desc: 'Jedno duże słowo naraz, wyskakuje w rytm mowy', mode: 'single',
    weight: 900, size: 118, upper: true, color: '#ffffff', accent: '#ff7a45', stroke: 12, shadow: 0.5, box: null, highlight: 'alt', anim: 'pop', maxLines: 2 },
  { id: 'karaoke', label: 'Karaoke', desc: 'Wypowiedziane słowa zmieniają kolor', mode: 'short',
    weight: 800, size: 74, upper: false, color: '#ffffff', accent: '#3ec7b8', stroke: 8, shadow: 0.45, box: null, highlight: 'sung', anim: 'lift', maxLines: 2 },
  { id: 'pigulka', label: 'Pigułka', desc: 'Tekst na ciemnej plakietce, bieżące słowo na kolorze', mode: 'short',
    weight: 800, size: 64, upper: false, color: '#ffffff', accent: '#8b7cff', stroke: 0, shadow: 0, box: 'pill', highlight: 'chip', anim: 'pop', maxLines: 2 },
  { id: 'kontur', label: 'Kontur', desc: 'Wersaliki z grubym obrysem, aktywne słowo na żółto', mode: 'short',
    weight: 900, size: 86, upper: true, color: '#ffffff', accent: '#ffe14d', stroke: 15, shadow: 0.35, box: null, highlight: 'color', anim: 'tilt', maxLines: 2 },
  { id: 'szept', label: 'Szept', desc: 'Lekki, mały tekst na delikatnym pasie, słowa pojawiają się po kolei', mode: 'classic',
    weight: 400, size: 38, upper: false, color: '#f4f4f6', accent: '#ffffff', stroke: 0, shadow: 0.6, box: 'band', highlight: 'reveal', anim: 'fade', maxLines: 2 },
  { id: 'neon', label: 'Neon', desc: 'Świecące aktywne słowo na ciemnym tle', mode: 'short',
    weight: 700, size: 72, upper: false, color: '#e9fbff', accent: '#ff4fd8', stroke: 0, shadow: 0, box: null, highlight: 'glow', anim: 'pop', maxLines: 2 },
];
export const styleById = id => SUBTITLE_STYLES.find(s => s.id === id) || SUBTITLE_STYLES[0];

/** Słowa planszy z czasami (względem początku klipu). Gdy brak czasów albo tekst zmieniono ręcznie – rozkład równy. */
export function cueWords(params, duration) {
  const tokens = String(params.text ?? '').split(/\s+/).filter(Boolean);
  const ws = Array.isArray(params.words) ? params.words : [];
  if (ws.length && ws.length === tokens.length) return tokens.map((w, i) => ({ w, s: +ws[i].s || 0, e: +ws[i].e || 0 }));
  const n = tokens.length || 1, d = Math.max(0.1, duration) / n;
  return tokens.map((w, i) => ({ w, s: i * d, e: (i + 1) * d }));
}

const POS = { dol: 'Dół', srodek: 'Środek', gora: 'Góra' };

function activeIndex(words, t) {
  let a = -1;
  for (let i = 0; i < words.length; i++) if (words[i].s <= t + 1e-4) a = i;
  return a;
}

function layoutLines(ctx, items, maxW, gap) {
  const lines = []; let cur = [], wd = 0;
  for (const it of items) {
    const add = (cur.length ? gap : 0) + it.width;
    if (cur.length && wd + add > maxW) { lines.push({ items: cur, width: wd }); cur = [it]; wd = it.width; }
    else { cur.push(it); wd += add; }
  }
  if (cur.length) lines.push({ items: cur, width: wd });
  return lines;
}

const subtitle = {
  id: 'subtitle', name: 'Napis', category: 'Napisy', defaultDuration: 3, hidden: true,
  params: [
    { key: 'text', label: 'Tekst', type: 'textarea', default: 'Tekst napisu' },
    { key: 'style', label: 'Styl', type: 'select', default: 'czysty', options: SUBTITLE_STYLES.map(s => ({ value: s.id, label: s.label })) },
    { key: 'position', label: 'Położenie', type: 'select', default: 'dol', options: Object.entries(POS).map(([value, label]) => ({ value, label })) },
    { key: 'size', label: 'Wielkość (%)', type: 'number', default: 100, min: 40, max: 250 },
    { key: 'color', label: 'Kolor tekstu', type: 'color', default: '', hidden: true },
    { key: 'accent', label: 'Kolor wyróżnienia', type: 'color', default: '', hidden: true },
    { key: 'upper', label: 'Wersaliki', type: 'select', default: 'styl', options: [{ value: 'styl', label: 'Jak w stylu' }, { value: 'tak', label: 'Tak' }, { value: 'nie', label: 'Nie' }] },
    { key: 'words', label: 'Czasy słów', type: 'text', default: [], hidden: true },
  ],
  draw(ctx, { t, duration, w, h, params: p }) {
    const st = styleById(p.style);
    const U = unit(w, h), V = isVertical(w, h);
    const upper = p.upper === 'tak' || (p.upper !== 'nie' && st.upper);
    const color = p.color || st.color, accent = p.accent || st.accent;
    let words = cueWords(p, duration);
    if (!words.length) return;
    const act = activeIndex(words, t);
    const fadeIn = st.anim === 'fade' ? 0.12 : 0.06, fadeOut = 0.08;
    const alpha = Math.min(seg(t, 0, fadeIn), 1 - seg(t, duration - fadeOut, duration));
    if (alpha <= 0.001) return;

    // Tryb „single”: widać tylko bieżące słowo (przed pierwszym – pierwsze).
    let shown = words.map((x, i) => ({ ...x, i }));
    if (st.mode === 'single') shown = [shown[Math.max(0, act)]];

    // w pionie (Shorts/TikTok/Reels) napisy oglądane na telefonie – wyraźnie większe względem kadru
    let size = st.size * U * (V ? (st.mode === 'classic' ? 1.45 : 1.2) : 1) * clamp((+p.size || 100) / 100, 0.3, 3);
    const maxW = w * (V ? 0.86 : 0.8);
    const txt = x => (upper ? x.w.toLocaleUpperCase('pl-PL') : x.w);
    let lines, gap;
    for (let k = 0; k < 8; k++) {
      ctx.font = font(st.weight, size, FONT);
      gap = size * (st.box === 'pill' || st.highlight === 'chip' ? 0.38 : st.stroke ? 0.36 : 0.3);
      lines = layoutLines(ctx, shown.map(x => ({ ...x, text: txt(x), width: ctx.measureText(txt(x)).width })), maxW, gap);
      const widest = Math.max(...lines.map(l => l.width));
      if (lines.length <= (st.mode === 'single' ? 1 : st.maxLines) && widest <= maxW) break;
      size *= 0.88;
    }
    ctx.font = font(st.weight, size, FONT);
    const lh = size * (st.box === 'pill' ? 1.42 : 1.22);
    const blockH = lines.length * lh;
    const pos = p.position || 'dol';
    let top;
    if (pos === 'gora') top = h * (V ? 0.15 : 0.08);
    else if (pos === 'srodek') top = h * 0.5 - blockH / 2;
    else top = h * (V ? 0.72 : 0.9) - blockH;
    const cx = w / 2;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';

    // tło całego bloku
    if (st.box === 'band') {
      const bw = Math.max(...lines.map(l => l.width)) + size * 2.2, by = top - size * 0.45, bh = blockH + size * 0.9;
      const g = ctx.createLinearGradient(cx - bw / 2, 0, cx + bw / 2, 0);
      g.addColorStop(0, 'rgba(8,9,12,0)'); g.addColorStop(0.18, 'rgba(8,9,12,0.55)'); g.addColorStop(0.82, 'rgba(8,9,12,0.55)'); g.addColorStop(1, 'rgba(8,9,12,0)');
      ctx.fillStyle = g; ctx.fillRect(cx - bw / 2, by, bw, bh);
    }

    lines.forEach((line, li) => {
      const y = top + li * lh + lh / 2;
      let x = cx - line.width / 2;
      if (st.box === 'pill') {
        const padX = size * 0.42, ph = size * 1.28;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 24 * U; ctx.shadowOffsetY = 8 * U;
        roundRect(ctx, x - padX, y - ph / 2, line.width + padX * 2, ph, ph * 0.32);
        ctx.fillStyle = 'rgba(14,15,20,0.82)'; ctx.fill();
        ctx.restore();
      }
      for (const it of line.items) {
        const i = it.i;
        const isAct = i === act, sung = i <= act;
        const age = t - it.s;
        let sc = 1, rot = 0, a = 1, dy = 0, fill = color;
        // animacja słowa
        if (st.anim === 'pop' && isAct) sc = 0.86 + 0.14 * springAt(t, it.s, 320, 18) + (st.mode === 'single' ? 0.06 * (1 - seg(age, 0, 0.25)) : 0);
        if (st.anim === 'lift' && isAct) { dy = -size * 0.07 * ease.outCubic(seg(age, 0, 0.15)); }
        if (st.anim === 'tilt' && isAct) { sc = 1 + 0.12 * (1 - ease.outCubic(seg(age, 0, 0.22))); rot = (i % 2 ? 1 : -1) * 0.035 * (1 - seg(age, 0, 0.3)); }
        // wyróżnienie
        switch (st.highlight) {
          case 'sung': fill = sung ? accent : color; if (!sung) a = 0.92; break;
          case 'color': fill = isAct ? accent : color; break;
          case 'reveal': a = clamp(seg(t, it.s - 0.06, it.s + 0.14)); break;
          case 'alt': fill = (i % 4 === 2 || it.w.length >= 9) ? accent : color; break;
          default: break;
        }
        const wx = x + it.width / 2;
        ctx.save();
        ctx.globalAlpha = alpha * a;
        ctx.translate(wx, y + dy); if (rot) ctx.rotate(rot); if (sc !== 1) ctx.scale(sc, sc);
        if (st.highlight === 'chip' && isAct) {
          const k = ease.outBack(seg(age, 0, 0.18));
          const cw = (it.width + size * 0.34) * (0.7 + 0.3 * k), chh = size * 1.12;
          roundRect(ctx, -cw / 2, -chh / 2, cw, chh, chh * 0.28); ctx.fillStyle = accent; ctx.fill();
        }
        if (st.shadow) { ctx.shadowColor = `rgba(0,0,0,${st.shadow})`; ctx.shadowBlur = size * 0.22; ctx.shadowOffsetY = size * 0.05; }
        if (st.highlight === 'glow' && isAct) { ctx.shadowColor = rgba(accent, 0.95); ctx.shadowBlur = size * 0.55; ctx.shadowOffsetY = 0; fill = '#ffffff'; }
        else if (st.highlight === 'glow') { fill = rgba(color, 0.82); }
        if (st.stroke) {
          ctx.lineWidth = st.stroke * U * (size / (st.size * U));
          ctx.strokeStyle = 'rgba(0,0,0,0.92)';
          ctx.strokeText(it.text, -it.width / 2, 0);
          ctx.shadowColor = 'transparent';
        }
        ctx.fillStyle = fill;
        ctx.fillText(it.text, -it.width / 2, 0);
        if (st.highlight === 'glow' && isAct) { ctx.shadowBlur = size * 0.25; ctx.fillText(it.text, -it.width / 2, 0); }
        ctx.restore();
        x += it.width + gap;
      }
    });
    ctx.restore();
  },
};

export const SUBTITLE_TEMPLATES = [subtitle];
