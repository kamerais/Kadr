// Kadr – szablony profili społecznościowych: profil ze zdjęciami (układ w stylu Instagrama)
// i karta streamera z rosnącą liczbą obserwujących (styl Twitch / styl Kick).
// Własny wygląd Kadr: układ przypomina dany serwis, ale bez logo, nazw ani znaków towarowych platform.
// Zdjęcia, awatar, nick i liczby podaje użytkownik (własne pliki z biblioteki mediów).
import {
  PALETTE, clamp, lerp, seg, ease, easeOutBack, spring, rgba, lighten, isLight, mixColor,
  unit, isVertical, roundRect, fillRound, scaleAround, font, mediaImage, drawCover, placeholderArt,
  drawCursor, drawCheck, drawHeart, burst, ripple, formatFull, formatShort, storyTime, clampLines, ellipsize,
  drawInitialAvatar,
} from './anim.js';
import { rollingNumber } from './t-social.js';

const FMT_OPTS = [{ value: 'skrócony', label: 'Skrócony (48,2 tys.)' }, { value: 'pełny', label: 'Pełny (48 200)' }];
const POS_OPTS = [{ value: 'dół', label: 'Na dole' }, { value: 'środek', label: 'Na środku' }, { value: 'góra', label: 'Na górze' }];
const fmt = (n, mode) => (mode === 'pełny' ? formatFull(Math.round(n)) : formatShort(n));
const lines = s => String(s ?? '').split(/\n|,/).map(x => x.trim()).filter(Boolean);

// ════════════════════════════ PROFIL ZE ZDJĘCIAMI (styl Instagram) ════════════════════════════
// Rysowany w „przestrzeni projektu” 1000×1900 (ekran telefonu), skalowanej do kadru.
const PW = 1000, PH = 1900, NPH = 9;
const RING = ['#ffc24b', '#ff7a45', '#e0457b', '#9b4dd6'];
const THEMES = {
  jasny: { bg: '#ffffff', text: '#111216', sub: '#6f737c', btn: '#eef0f3', line: '#dfe2e7', icon: '#111216', bar: 'rgba(255,255,255,0.96)' },
  ciemny: { bg: '#0c0d10', text: '#f3f4f6', sub: '#9ea3ad', btn: '#24262c', line: '#2a2d34', icon: '#f3f4f6', bar: 'rgba(12,13,16,0.96)' },
};
const PH_COLORS = [
  ['#ff9a5a', '#e0457b', '#ffd27a'], ['#4fb0c6', '#2b4a7a', '#9ee6d8'], ['#8b7cff', '#e05d8c', '#3ec7b8'],
  ['#ffc857', '#ff7a45', '#7a3cff'], ['#5b8def', '#3ec7b8', '#f7f1e1'], ['#e05d8c', '#5b3a8c', '#ffb36b'],
  ['#6bbf59', '#2e6f5e', '#ffe08a'], ['#d9a441', '#7a4b2a', '#f5d0a9'], ['#4fa3c7', '#1d2a44', '#c7e8ff'],
];

function ringGradient(ctx, cx, cy, r) {
  const g = ctx.createLinearGradient(cx - r, cy + r, cx + r, cy - r);
  RING.forEach((c, i) => g.addColorStop(i / (RING.length - 1), c));
  return g;
}
function verifiedBadge(ctx, cx, cy, r, color) {
  ctx.save(); ctx.beginPath();
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2, rr = r * (i % 2 ? 0.86 : 1);
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.fillStyle = color; ctx.fill();
  drawCheck(ctx, cx, cy + r * 0.02, r * 1.15, { color: '#fff', lineWidth: r * 0.2 });
  ctx.restore();
}
function iconGrid(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.08;
  roundRect(ctx, x - s / 2, y - s / 2, s, s, s * 0.12); ctx.stroke();
  for (const k of [-1 / 6, 1 / 6]) { ctx.beginPath(); ctx.moveTo(x + k * s, y - s / 2); ctx.lineTo(x + k * s, y + s / 2); ctx.moveTo(x - s / 2, y + k * s); ctx.lineTo(x + s / 2, y + k * s); ctx.stroke(); }
  ctx.restore();
}
function iconReel(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = s * 0.08; ctx.lineJoin = 'round';
  roundRect(ctx, x - s / 2, y - s / 2, s, s, s * 0.24); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - s * 0.12, y - s * 0.18); ctx.lineTo(x + s * 0.2, y); ctx.lineTo(x - s * 0.12, y + s * 0.18); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function iconTag(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.08; ctx.lineJoin = 'round';
  roundRect(ctx, x - s / 2, y - s / 2, s, s, s * 0.14); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y - s * 0.08, s * 0.14, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y + s * 0.42, s * 0.28, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  ctx.restore();
}
function iconHome(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.09; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x - s * 0.42, y - s * 0.02); ctx.lineTo(x, y - s * 0.42); ctx.lineTo(x + s * 0.42, y - s * 0.02);
  ctx.lineTo(x + s * 0.42, y + s * 0.42); ctx.lineTo(x - s * 0.42, y + s * 0.42); ctx.closePath(); ctx.stroke(); ctx.restore();
}
function iconSearch(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.09; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(x - s * 0.06, y - s * 0.06, s * 0.32, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + s * 0.18, y + s * 0.18); ctx.lineTo(x + s * 0.42, y + s * 0.42); ctx.stroke(); ctx.restore();
}
function iconPlus(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.09; ctx.lineCap = 'round';
  roundRect(ctx, x - s * 0.42, y - s * 0.42, s * 0.84, s * 0.84, s * 0.22); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x, y - s * 0.2); ctx.lineTo(x, y + s * 0.2); ctx.moveTo(x - s * 0.2, y); ctx.lineTo(x + s * 0.2, y); ctx.stroke(); ctx.restore();
}
function iconMenu(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.09; ctx.lineCap = 'round';
  for (const k of [-0.3, 0, 0.3]) { ctx.beginPath(); ctx.moveTo(x - s * 0.4, y + k * s); ctx.lineTo(x + s * 0.4, y + k * s); ctx.stroke(); }
  ctx.restore();
}
function iconAddUser(ctx, x, y, s, c) {
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = s * 0.09; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(x - s * 0.1, y - s * 0.16, s * 0.18, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(x - s * 0.1, y + s * 0.42, s * 0.34, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + s * 0.36, y - s * 0.2); ctx.lineTo(x + s * 0.36, y + s * 0.08); ctx.moveTo(x + s * 0.22, y - s * 0.06); ctx.lineTo(x + s * 0.5, y - s * 0.06); ctx.stroke();
  ctx.restore();
}
function statusBar(ctx, th) {
  ctx.save(); ctx.fillStyle = th.text; ctx.font = font(700, 34); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText('9:41', 70, 52);
  // zasięg + bateria
  for (let i = 0; i < 4; i++) fillRound(ctx, 790 + i * 16, 62 - (i + 1) * 7, 10, (i + 1) * 7, 2, th.text);
  ctx.strokeStyle = th.text; ctx.lineWidth = 3; roundRect(ctx, 864, 38, 62, 30, 9); ctx.stroke();
  fillRound(ctx, 869, 43, 46, 20, 5, th.text); fillRound(ctx, 929, 47, 5, 12, 2, th.text);
  ctx.restore();
}

const photoProfile = {
  id: 'photo-profile', name: 'Profil ze zdjęciami (styl Instagram)', category: 'Społeczność', defaultDuration: 9,
  params: [
    { key: 'nick', label: 'Nazwa profilu (nick)', type: 'text', default: 'kadr.studio' },
    { key: 'name', label: 'Imię / nazwa', type: 'text', default: 'Kadr Studio' },
    { key: 'bio', label: 'Opis profilu', type: 'textarea', default: 'Montaż, kolor i dźwięk ✦ kulisy nagrań\nNowy film co piątek' },
    { key: 'avatar', label: 'Zdjęcie profilowe', type: 'media', default: '' },
    { key: 'verified', label: 'Znaczek weryfikacji', type: 'bool', default: true },
    { key: 'posts', label: 'Posty', type: 'number', default: 214 },
    { key: 'followers', label: 'Obserwujący', type: 'number', default: 48200 },
    { key: 'following', label: 'Obserwowani', type: 'number', default: 312 },
    { key: 'format', label: 'Format liczb', type: 'select', default: 'skrócony', options: FMT_OPTS },
    ...Array.from({ length: NPH }, (_, i) => ({ key: 'photo' + (i + 1), label: i ? `Zdjęcie ${i + 1}` : 'Zdjęcie 1 (najnowsze)', type: 'media', default: '' })),
    { key: 'follow', label: 'Kliknięcie „Obserwuj”', type: 'bool', default: true },
    { key: 'zoom', label: 'Najazd na najnowsze zdjęcie + serduszko', type: 'bool', default: true },
    { key: 'theme', label: 'Motyw', type: 'select', default: 'jasny', options: [{ value: 'jasny', label: 'Jasny' }, { value: 'ciemny', label: 'Ciemny' }] },
    { key: 'accent', label: 'Kolor przycisku', type: 'color', default: '#3d7bfd' },
  ],
  draw(ctx, { t: rt, duration, w, h, params: p, getImage }) {
    const t = storyTime(rt, duration, 9);
    const th = THEMES[p.theme] || THEMES.jasny;
    const accent = p.accent || '#3d7bfd';
    const V = isVertical(w, h);
    const S = Math.min((h * (V ? 0.9 : 0.93)) / PH, (w * 0.92) / PW);
    const outK = ease.inCubic(seg(rt, duration - 0.7, duration));
    const inK = spring(t, 120, 15);
    if (inK <= 0.001) return;

    // układ komórek siatki
    const GY = 900, gap = 5, cell = (PW - gap * 2) / 3;
    const cellXY = i => [(i % 3) * (cell + gap), GY + Math.floor(i / 3) * (cell + gap)];
    // kamera: najazd na zdjęcie 1 (lewy górny róg siatki)
    const zoomOn = !!p.zoom;
    const zIn = zoomOn ? ease.inOutCubic(seg(t, 4.7, 5.6)) : 0;
    const zOut = zoomOn ? ease.inOutCubic(seg(rt, duration - 1.6, duration - 0.75)) : 0;
    const zk = zIn * (1 - zOut);
    const [fx, fy] = cellXY(0);
    const fcx = fx + cell / 2, fcy = fy + cell / 2;
    const zoomS = Math.max(1, Math.min(h * 0.8, w * 0.9) / (cell * S * lerp(0.94, 1, inK))); // zdjęcie na ~80% kadru

    ctx.save();
    ctx.globalAlpha = clamp(inK * 1.5) * (1 - outK);
    ctx.translate(w / 2, h / 2 + (1 - inK) * h * 0.35 + outK * h * 0.2);
    ctx.scale(S, S);
    ctx.scale(lerp(0.94, 1, inK), lerp(0.94, 1, inK));
    // przesunięcie kamery w układzie projektu
    const camS = lerp(1, zoomS, zk);
    ctx.scale(camS, camS);
    ctx.translate(-lerp(PW / 2, fcx, zk), -lerp(PH / 2, fcy, zk));

    // obudowa telefonu
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 80; ctx.shadowOffsetY = 30;
    fillRound(ctx, -22, -22, PW + 44, PH + 44, 104, '#0a0b0d');
    ctx.restore();
    ctx.save();
    roundRect(ctx, 0, 0, PW, PH, 84); ctx.clip();
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, PW, PH);
    statusBar(ctx, th);

    const el = i => ease.outCubic(seg(t, 0.25 + i * 0.08, 0.75 + i * 0.08));
    const fadeUp = (i, fn) => { const k = el(i); if (k <= 0) return; ctx.save(); ctx.globalAlpha *= k; ctx.translate(0, (1 - k) * 24); fn(); ctx.restore(); };

    // pasek górny: nick + znaczek
    fadeUp(0, () => {
      ctx.fillStyle = th.text; ctx.font = font(800, 46); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const nick = ellipsize(ctx, p.nick || '', 560);
      ctx.fillText(nick, 56, 140);
      let nx = 56 + ctx.measureText(nick).width + 14;
      if (p.verified) { verifiedBadge(ctx, nx + 18, 140, 18, accent); nx += 46; }
      ctx.strokeStyle = th.text; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(nx + 2, 134); ctx.lineTo(nx + 12, 145); ctx.lineTo(nx + 22, 134); ctx.stroke();
      iconPlus(ctx, 818, 140, 52, th.icon); iconMenu(ctx, 914, 140, 52, th.icon);
    });

    // awatar z pierścieniem
    const ak = easeOutBack(seg(t, 0.35, 0.95), 2.2);
    const acx = 150, acy = 330, ar = 104;
    if (ak > 0) {
      ctx.save(); scaleAround(ctx, acx, acy, ak);
      const spin = t * 0.6;
      ctx.save(); ctx.translate(acx, acy); ctx.rotate(spin); ctx.translate(-acx, -acy);
      ctx.beginPath(); ctx.arc(acx, acy, ar + 14, 0, Math.PI * 2); ctx.lineWidth = 9; ctx.strokeStyle = ringGradient(ctx, acx, acy, ar + 14); ctx.stroke();
      ctx.restore();
      ctx.beginPath(); ctx.arc(acx, acy, ar + 4, 0, Math.PI * 2); ctx.fillStyle = th.bg; ctx.fill();
      drawInitialAvatar(ctx, acx, acy, ar, p.name || p.nick, mediaImage(getImage, p.avatar));
      ctx.restore();
    }

    // statystyki
    const fol = Number(p.followers) || 0;
    const clickT = 3.05;
    const followed = !!p.follow && t >= clickT;
    const bump = followed ? easeOutBack(seg(t, clickT, clickT + 0.35), 3) : 0;
    const stats = [
      [Number(p.posts) || 0, 'posty'],
      [fol + (followed ? 1 : 0), 'obserwujący'],
      [Number(p.following) || 0, 'obserwowani'],
    ];
    stats.forEach(([n, lab], i) => {
      const k = el(1 + i); if (k <= 0) return;
      const sx = 425 + i * 215;
      const cnt = lerp(0, n, ease.outExpo(seg(t, 0.6 + i * 0.1, 2.3 + i * 0.1)));
      ctx.save(); ctx.globalAlpha *= k; ctx.translate(0, (1 - k) * 24);
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = th.text; ctx.font = font(800, 46);
      if (i === 1 && bump > 0) { scaleAround(ctx, sx, 318, 1 + 0.18 * Math.sin(Math.PI * seg(t, clickT, clickT + 0.45))); }
      ctx.fillText(fmt(i === 1 && followed ? n : cnt, p.format), sx, 335);
      ctx.fillStyle = th.text; ctx.font = font(500, 30);
      ctx.fillText(lab, sx, 382);
      ctx.restore();
    });

    // imię + opis
    fadeUp(4, () => {
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = th.text; ctx.font = font(700, 36); ctx.fillText(ellipsize(ctx, p.name || '', 880), 56, 512);
      ctx.font = font(400, 34);
      const bioLines = [];
      for (const para of String(p.bio || '').split('\n')) bioLines.push(...clampLines(ctx, para, 880, 2));
      bioLines.slice(0, 3).forEach((ln, i) => ctx.fillText(ln, 56, 560 + i * 46));
    });

    // przyciski
    const BY = 700, BH = 86;
    const press = p.follow ? Math.sin(Math.PI * seg(t, clickT - 0.08, clickT + 0.16)) : 0;
    fadeUp(5, () => {
      const fw = 380, mw = 380;
      const fill = followed ? th.btn : accent;
      ctx.save(); scaleAround(ctx, 56 + fw / 2, BY + BH / 2, 1 - press * 0.05);
      fillRound(ctx, 56, BY, fw, BH, 20, fill);
      ctx.fillStyle = followed ? th.text : (isLight(accent) ? '#111216' : '#fff');
      ctx.font = font(700, 34); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(followed ? 'Obserwujesz ✓' : 'Obserwuj', 56 + fw / 2, BY + BH / 2 + 2);
      ctx.restore();
      ripple(ctx, 56 + fw / 2, BY + BH / 2, 240, seg(t, clickT, clickT + 0.55), rgba(accent, 0.9), 6);
      fillRound(ctx, 56 + fw + 16, BY, mw, BH, 20, th.btn);
      ctx.fillStyle = th.text; ctx.font = font(700, 34); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Wiadomość', 56 + fw + 16 + mw / 2, BY + BH / 2 + 2);
      fillRound(ctx, PW - 56 - 104, BY, 104, BH, 20, th.btn);
      iconAddUser(ctx, PW - 56 - 52, BY + BH / 2, 50, th.icon);
    });

    // zakładki
    fadeUp(6, () => {
      const TY = 838;
      ctx.fillStyle = th.line; ctx.fillRect(0, TY + 52, PW, 2);
      iconGrid(ctx, PW / 6, TY, 48, th.icon); iconReel(ctx, PW / 2, TY, 48, th.sub); iconTag(ctx, (PW * 5) / 6, TY, 48, th.sub);
      ctx.fillStyle = th.icon; ctx.fillRect(PW / 6 - 110, TY + 49, 220, 5);
    });

    // siatka zdjęć
    for (let i = 0; i < NPH; i++) {
      const k = easeOutBack(seg(t, 1.0 + i * 0.07, 1.55 + i * 0.07), 1.4);
      if (k <= 0) continue;
      const [x, y] = cellXY(i);
      ctx.save();
      ctx.globalAlpha *= clamp(k * 1.4);
      scaleAround(ctx, x + cell / 2, y + cell / 2, lerp(0.8, 1, k));
      ctx.beginPath(); ctx.rect(x, y, cell, cell); ctx.clip();
      const img = mediaImage(getImage, p['photo' + (i + 1)]);
      if (!img || !drawCover(ctx, img, x, y, cell, cell)) placeholderArt(ctx, x, y, cell, cell, t + i, PH_COLORS[i], i + 2);
      ctx.restore();
    }

    // podwójne stuknięcie: serduszko na najnowszym zdjęciu
    if (zoomOn) {
      const hk = seg(t, 5.75, 6.6);
      if (hk > 0 && hk < 1 && zOut < 0.3) {
        const s = easeOutBack(seg(t, 5.75, 6.05), 3) * (1 - ease.inCubic(seg(t, 6.3, 6.6)));
        ctx.save(); ctx.globalAlpha *= clamp(s * 1.5);
        ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 24;
        drawHeart(ctx, fcx, fcy, cell * 0.5 * s, '#ffffff');
        ctx.restore();
        burst(ctx, fcx, fcy, cell * 0.42, seg(t, 5.8, 6.5), { size: 7, count: 12, colors: RING, seed: 4 });
      }
    }

    // dolna nawigacja
    ctx.fillStyle = th.bar; ctx.fillRect(0, PH - 128, PW, 128);
    ctx.fillStyle = th.line; ctx.fillRect(0, PH - 128, PW, 2);
    const ny = PH - 70;
    iconHome(ctx, 100, ny, 50, th.icon); iconSearch(ctx, 300, ny, 50, th.icon); iconPlus(ctx, 500, ny, 54, th.icon); iconReel(ctx, 700, ny, 50, th.icon);
    ctx.beginPath(); ctx.arc(900, ny, 29, 0, Math.PI * 2); ctx.lineWidth = 4; ctx.strokeStyle = th.icon; ctx.stroke();
    drawInitialAvatar(ctx, 900, ny, 24, p.name || p.nick, mediaImage(getImage, p.avatar));
    fillRound(ctx, PW / 2 - 140, PH - 22, 280, 9, 5, th.icon);
    ctx.restore(); // clip ekranu

    // kursor klikający „Obserwuj”
    if (p.follow) {
      const tx = 56 + 190 + 40, ty = BY + BH / 2 + 10;
      const vis = seg(t, 2.1, 2.4) * (1 - seg(t, 3.6, 3.9));
      if (vis > 0) {
        const mk = ease.inOutCubic(seg(t, 2.15, 2.95));
        const px = lerp(PW * 0.95, tx, mk), py = lerp(PH * 0.75, ty, mk) + Math.sin(mk * Math.PI) * -60;
        ctx.save(); ctx.globalAlpha *= vis; drawCursor(ctx, px, py, 92, { press }); ctx.restore();
      }
    }
    ctx.restore();
  },
};

// ════════════════════════════ KARTA STREAMERA (styl Twitch / Kick) ════════════════════════════
const LOOKS = {
  fiolet: { card: '#17151f', card2: '#211c31', radius: 30, live: '#e8243c', liveText: '#ffffff', tagRadius: 8, edge: 0.16, font: 800 },
  neon: { card: '#0b0e0f', card2: '#121719', radius: 14, live: null, liveText: '#0b0e0f', tagRadius: 4, edge: 0.55, font: 900 },
};
const FOLLOW_NAMES = 'ania_k\nmarek.gra\nolka_99\nkuba_tv\nzosia.art\npiotrek_pl\nmaja.live';

function streamParams(look, accent, nick) {
  return [
    { key: 'nick', label: 'Nick', type: 'text', default: nick },
    { key: 'avatar', label: 'Awatar', type: 'media', default: '' },
    { key: 'title', label: 'Tytuł transmisji', type: 'text', default: 'Montujemy na żywo – pytania i odpowiedzi' },
    { key: 'category', label: 'Kategoria', type: 'text', default: 'Rozmowy na żywo' },
    { key: 'from', label: 'Obserwujący na starcie', type: 'number', default: 12840 },
    { key: 'to', label: 'Obserwujący na końcu', type: 'number', default: 13500 },
    { key: 'format', label: 'Format liczby', type: 'select', default: 'pełny', options: FMT_OPTS },
    { key: 'label', label: 'Podpis liczby', type: 'text', default: 'obserwujących' },
    { key: 'live', label: 'Plakietka „NA ŻYWO”', type: 'bool', default: true },
    { key: 'viewers', label: 'Widzowie (0 = ukryj)', type: 'number', default: 1284 },
    { key: 'names', label: 'Nowi obserwujący (po jednym w linii)', type: 'textarea', default: FOLLOW_NAMES },
    { key: 'position', label: 'Położenie', type: 'select', default: 'środek', options: POS_OPTS },
    { key: 'look', label: 'Styl karty', type: 'select', default: look, options: [{ value: 'fiolet', label: 'Zaokrąglona (styl Twitch)' }, { value: 'neon', label: 'Neonowa (styl Kick)' }] },
    { key: 'accent', label: 'Kolor akcentu', type: 'color', default: accent },
  ];
}

function liveDot(ctx, x, y, r, t) {
  const pulse = 0.5 + 0.5 * Math.sin(t * 5);
  ctx.save(); ctx.beginPath(); ctx.arc(x, y, r * (1.6 + pulse * 0.6), 0, Math.PI * 2); ctx.fillStyle = `rgba(255,70,80,${0.25 * (1 - pulse)})`; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = '#ff4650'; ctx.fill(); ctx.restore();
}

function drawStreamCard(ctx, { t: rt, duration, w, h, params: p, getImage }) {
  const U = unit(w, h), V = isVertical(w, h);
  const L = LOOKS[p.look] || LOOKS.fiolet;
  const accent = p.accent || '#9b5cff';
  const t = storyTime(rt, duration, 8);
  const outK = seg(rt, duration - 0.7, duration);
  const from = Number(p.from) || 0, to = Math.max(from, Number(p.to) || 0);
  const names = lines(p.names);

  // przebieg liczby: szybki wzrost, potem powolne „dokapywanie” do końca
  const c0 = 0.9, c1 = 2.4, c2 = Math.max(c1 + 0.5, Math.max(8, duration) - 1.2); // koniec w czasie „scenariusza”
  const curve = tt => 0.72 * ease.outExpo(seg(tt, c0, c1)) + 0.28 * ease.outQuad(seg(tt, c1, c2));
  const valAt = tt => lerp(from, to, curve(tt));
  const val = valAt(t), speed = (valAt(t + 0.02) - valAt(t - 0.02)) / 0.04;

  // wymiary (w jednostkach U, z wartości końcowej – stabilny układ)
  const CH = 300 * U, AR = 104 * U, pad = 40 * U;
  const numSize = 104 * U;
  ctx.save();
  ctx.font = font(L.font, numSize);
  let digitW = 0; for (let d = 0; d < 10; d++) digitW = Math.max(digitW, ctx.measureText(String(d)).width);
  const finalStr = p.format === 'pełny' ? formatFull(to) : formatShort(to);
  const numW = p.format === 'pełny' ? [...finalStr].reduce((s, ch) => s + (/\d/.test(ch) ? digitW : numSize * 0.22), 0) : ctx.measureText(finalStr).width;
  ctx.font = font(600, 32 * U); const labW = ctx.measureText(p.label || '').width;
  const rightW = Math.max(numW, labW, 260 * U);
  ctx.font = font(L.font, 58 * U); const nickW = Math.min(620 * U, ctx.measureText(p.nick || '').width + 60 * U);
  ctx.font = font(500, 32 * U); const titleW = ctx.measureText(p.title || '').width;
  const midW = Math.max(nickW, Math.min(titleW + 10 * U, 720 * U), 460 * U);
  const CW = pad + AR * 2 + 44 * U + midW + 60 * U + rightW + pad;
  const S = Math.min(1, (w * 0.94) / CW);
  const cx = w / 2, cy = p.position === 'góra' ? h * (V ? 0.2 : 0.22) : p.position === 'dół' ? h * (V ? 0.72 : 0.76) : h / 2;
  ctx.translate(cx, cy); ctx.scale(S, S); ctx.translate(-cx, -cy);

  const inK = spring(t, 160, 15);
  if (inK <= 0.001) { ctx.restore(); return; }
  const open = ease.outExpo(seg(t, 0.25, 1.15)) * (1 - ease.inOutCubic(seg(outK, 0.2, 0.75)));
  const x0 = cx - CW / 2, y0 = cy - CH / 2;
  const curW = lerp(CH, CW, open);
  ctx.globalAlpha = clamp(inK * 2) * (1 - ease.inCubic(seg(outK, 0.55, 1)));
  scaleAround(ctx, cx, cy, lerp(0.85, 1, inK));

  // karta
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 50 * U; ctx.shadowOffsetY = 18 * U;
  const r = Math.min(L.radius * U, CH / 2);
  const bg = ctx.createLinearGradient(x0, y0, x0 + curW, y0 + CH); bg.addColorStop(0, L.card2); bg.addColorStop(1, L.card);
  roundRect(ctx, x0, y0, curW, CH, open < 0.05 ? CH / 2 : r); ctx.fillStyle = bg; ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, x0, y0, curW, CH, open < 0.05 ? CH / 2 : r); ctx.clip();
  // poświata akcentu od lewej
  const rg = ctx.createRadialGradient(x0 + pad + AR, cy, 0, x0 + pad + AR, cy, CH * 1.6);
  rg.addColorStop(0, rgba(accent, 0.28)); rg.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = rg; ctx.fillRect(x0, y0, curW, CH);
  if (p.look === 'neon') { // ukośne paski w tle
    ctx.globalAlpha *= 0.06; ctx.fillStyle = accent;
    for (let i = -4; i < CW / (60 * U) + 4; i++) { ctx.beginPath(); const bx = x0 + i * 60 * U + (t * 30 * U) % (60 * U); ctx.moveTo(bx, y0 + CH); ctx.lineTo(bx + 24 * U, y0 + CH); ctx.lineTo(bx + 24 * U + CH * 0.6, y0); ctx.lineTo(bx + CH * 0.6, y0); ctx.fill(); }
    ctx.globalAlpha /= 0.06;
  }
  ctx.restore();
  // krawędź
  ctx.save();
  roundRect(ctx, x0 + U, y0 + U, curW - 2 * U, CH - 2 * U, open < 0.05 ? CH / 2 : r);
  ctx.lineWidth = (p.look === 'neon' ? 3 : 2) * U; ctx.strokeStyle = rgba(accent, L.edge);
  if (p.look === 'neon') { ctx.shadowColor = rgba(accent, 0.8); ctx.shadowBlur = 22 * U; }
  ctx.stroke();
  ctx.restore();

  // awatar
  const acx = x0 + pad + AR, acy = cy - (p.live ? 10 * U : 0);
  const ak = easeOutBack(seg(t, 0.15, 0.7), 2);
  ctx.save(); scaleAround(ctx, acx, acy, ak);
  ctx.beginPath(); ctx.arc(acx, acy, AR + 8 * U, 0, Math.PI * 2);
  ctx.lineWidth = 7 * U; ctx.strokeStyle = p.live ? (L.live || accent) : accent;
  if (p.look === 'neon') { ctx.shadowColor = rgba(accent, 0.9); ctx.shadowBlur = 24 * U; }
  ctx.stroke(); ctx.shadowColor = 'transparent';
  drawInitialAvatar(ctx, acx, acy, AR, p.nick, mediaImage(getImage, p.avatar));
  ctx.restore();
  if (p.live) {
    const lk = easeOutBack(seg(t, 0.55, 0.95), 2.5);
    if (lk > 0) {
      ctx.save(); ctx.font = font(900, 26 * U);
      const txt = 'NA ŻYWO', tw = ctx.measureText(txt).width + 26 * U, thh = 40 * U;
      const lx = acx, ly = acy + AR + 4 * U;
      scaleAround(ctx, lx, ly, lk);
      fillRound(ctx, lx - tw / 2, ly - thh / 2, tw, thh, L.tagRadius * U, L.live || accent);
      ctx.fillStyle = L.live ? L.liveText : (isLight(accent) ? '#0b0e0f' : '#fff');
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, lx, ly + 1.5 * U);
      ctx.restore();
    }
  }

  // środek: nick, tytuł, kategoria
  ctx.save();
  roundRect(ctx, x0, y0, curW, CH, r); ctx.clip();
  const mx = x0 + pad + AR * 2 + 44 * U;
  const item = i => ease.outCubic(seg(t, 0.6 + i * 0.1, 1.15 + i * 0.1)) * (1 - seg(outK, 0, 0.3));
  const row = (i, fn) => { const k = item(i); if (k <= 0) return; ctx.save(); ctx.globalAlpha *= k; ctx.translate((1 - k) * 34 * U, 0); fn(); ctx.restore(); };
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  row(0, () => {
    ctx.fillStyle = PALETTE.text0; ctx.font = font(L.font, 58 * U);
    const nick = ellipsize(ctx, p.nick || '', midW - 60 * U);
    ctx.fillText(nick, mx, cy - 46 * U);
    const bx = mx + ctx.measureText(nick).width + 30 * U;
    ctx.beginPath(); ctx.arc(bx, cy - 66 * U, 17 * U, 0, Math.PI * 2); ctx.fillStyle = accent; ctx.fill();
    drawCheck(ctx, bx, cy - 65 * U, 20 * U, { color: isLight(accent) ? '#0b0e0f' : '#fff', lineWidth: 4 * U });
  });
  row(1, () => { ctx.fillStyle = PALETTE.text1; ctx.font = font(500, 32 * U); ctx.fillText(ellipsize(ctx, p.title || '', midW), mx, cy + 8 * U); });
  row(2, () => {
    ctx.font = font(700, 30 * U); let xx = mx;
    if (p.category) { ctx.fillStyle = accent; const c = ellipsize(ctx, p.category, midW * 0.6); ctx.fillText(c, xx, cy + 62 * U); xx += ctx.measureText(c).width + 30 * U; }
    const vw = Number(p.viewers) || 0;
    if (vw > 0) {
      liveDot(ctx, xx + 8 * U, cy + 51 * U, 8 * U, t); xx += 26 * U;
      ctx.fillStyle = PALETTE.text0; ctx.font = font(600, 30 * U);
      const vNow = Math.round(vw + Math.sin(t * 1.7) * vw * 0.004 + Math.sin(t * 4.1) * vw * 0.002);
      ctx.fillText(`${formatFull(vNow)} widzów`, xx, cy + 62 * U);
    }
  });

  // prawa strona: rosnąca liczba
  const rx = x0 + CW - pad - rightW;
  ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(rx - 30 * U, cy - CH * 0.32, 2 * U, CH * 0.64);
  row(3, () => {
    const pop = Math.sin(Math.PI * seg(t, c1 - 0.05, c1 + 0.35)) * 0.06;
    ctx.save(); scaleAround(ctx, rx + rightW / 2, cy - 18 * U, 1 + pop);
    if (p.look === 'neon') { ctx.shadowColor = rgba(accent, 0.7); ctx.shadowBlur = 26 * U; }
    else { ctx.shadowColor = rgba(accent, 0.45); ctx.shadowBlur = 30 * U; }
    if (p.format === 'pełny') {
      // wyrównanie do prawej krawędzi: szerokość bieżąca ~ końcowa (te same pozycje cyfr)
      rollingNumber(ctx, { value: val, speed, decimals: 0, maxValue: to, x: rx + rightW - numW, y: cy - 18 * U, size: numSize, color: p.look === 'neon' ? accent : PALETTE.text0 });
    } else {
      ctx.fillStyle = p.look === 'neon' ? accent : PALETTE.text0; ctx.font = font(L.font, numSize); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(formatShort(val), rx + rightW, cy - 18 * U);
    }
    ctx.restore();
    ctx.fillStyle = PALETTE.text1; ctx.font = font(600, 32 * U); ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(p.label || '', rx + rightW, cy + 74 * U);
    // strzałka wzrostu
    const gk = ease.outCubic(seg(t, 1.0, 1.5));
    if (gk > 0 && p.label) {
      ctx.font = font(600, 32 * U); const lw = ctx.measureText(p.label).width;
      const ax = rx + rightW - lw - 34 * U, ay = cy + 62 * U;
      ctx.save(); ctx.globalAlpha *= gk; ctx.strokeStyle = accent; ctx.lineWidth = 5 * U; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(ax - 12 * U, ay + 8 * U); ctx.lineTo(ax, ay - 8 * U); ctx.lineTo(ax + 12 * U, ay + 8 * U); ctx.stroke(); ctx.restore();
    }
  });
  ctx.restore(); // clip karty

  // wybuch po szybkim wzroście
  burst(ctx, rx + rightW * 0.6, cy - 18 * U, 200 * U, seg(t, c1 - 0.1, c1 + 0.7), { size: 9 * U, count: 16, colors: [accent, lighten(accent, 0.4), '#ffffff', mixColor(accent, '#ffc857', 0.5)], seed: 7 });

  // powiadomienia o nowych obserwujących
  if (names.length && open > 0.9) {
    const first = 2.6, every = 0.95, life = 2.3, thh = 62 * U, step = thh + 14 * U;
    const tEnd = c2 + 0.6;
    const starts = [];
    for (let i = 0; first + i * every < tEnd && i < 40; i++) starts.push(first + i * every);
    starts.forEach((ts, i) => {
      const k = seg(t, ts, ts + life);
      if (k <= 0 || k >= 1) return;
      // stos: każde nowsze powiadomienie wypycha starsze w górę
      let j = 0;
      for (let n = i + 1; n < starts.length; n++) j += ease.outCubic(seg(t, starts[n], starts[n] + 0.3));
      const nm = names[i % names.length];
      const a = ease.outCubic(seg(t, ts, ts + 0.3)) * (1 - ease.inCubic(seg(k, 0.75, 1)));
      ctx.save(); ctx.globalAlpha *= a;
      ctx.font = font(700, 30 * U);
      const txt = `${nm} obserwuje`, tw = ctx.measureText(txt).width + 110 * U;
      const px = x0 + CW - tw - pad * 0.5 + (1 - ease.outCubic(seg(t, ts, ts + 0.35))) * 60 * U;
      const py = y0 - 22 * U - thh - j * step;
      const rr = p.look === 'neon' ? 8 * U : thh / 2;
      fillRound(ctx, px, py, tw, thh, rr, p.look === 'neon' ? '#0b0e0f' : L.card2);
      ctx.lineWidth = 2 * U; ctx.strokeStyle = rgba(accent, 0.6); roundRect(ctx, px, py, tw, thh, rr); ctx.stroke();
      ctx.beginPath(); ctx.arc(px + 34 * U, py + thh / 2, 20 * U, 0, Math.PI * 2); ctx.fillStyle = accent; ctx.fill();
      ctx.fillStyle = isLight(accent) ? '#0b0e0f' : '#fff'; ctx.font = font(900, 26 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('+1', px + 34 * U, py + thh / 2 + U);
      ctx.fillStyle = PALETTE.text0; ctx.font = font(700, 30 * U); ctx.textAlign = 'left';
      ctx.fillText(txt, px + 68 * U, py + thh / 2 + U);
      ctx.restore();
    });
  }
  ctx.restore();
}

const streamTwitch = {
  id: 'stream-follow', name: 'Karta streamera (styl Twitch)', category: 'Społeczność', defaultDuration: 8,
  params: streamParams('fiolet', '#9b5cff', 'kadr_live'),
  draw: drawStreamCard,
};
const streamKick = {
  id: 'stream-follow-neon', name: 'Karta streamera (styl Kick)', category: 'Społeczność', defaultDuration: 8,
  params: streamParams('neon', '#5cf02a', 'kadr_live'),
  draw: drawStreamCard,
};

export const PROFILE_TEMPLATES = [photoProfile, streamTwitch, streamKick];