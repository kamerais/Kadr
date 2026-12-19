// Kadr – napisy: model danych (ustawienia projektu, dzielenie słów na plansze, ścieżka napisów, SRT/VTT).
// Napisy to zwykłe klipy szablonu 'subtitle' na ścieżce wideo z track.role === 'subtitles' (najwyżej na osi).
// Czasy słów w klipie (params.words) są względem początku klipu. Wszystko czysty JSON – działa z undo/redo.
import { createClip, createTrack, clipEnd } from '../core/model.js';
import { styleById } from '../templates/t-subtitle.js';

export const SUBS_DEFAULTS = () => ({ enabled: false, engine: 'whisper-turbo', language: 'pl', style: 'czysty', position: 'dol', size: 100, color: '', accent: '', upper: 'styl' });

/** Uzupełnia project.subtitles (napisy są domyślnie WYŁĄCZONE – nic nie rozpoznaje mowy bez kliknięcia). */
export function ensureSubs(p) {
  if (!p) return null;
  p.subtitles = { ...SUBS_DEFAULTS(), ...(p.subtitles || {}) };
  return p.subtitles;
}

export const subtitleTrack = p => p.tracks.find(t => t.role === 'subtitles') || null;
export function ensureSubtitleTrack(p) {
  let tr = subtitleTrack(p);
  if (!tr) {
    tr = createTrack('video', 'Napisy');
    tr.role = 'subtitles';
    p.tracks.unshift(tr); // na samej górze = nad całym obrazem
  }
  return tr;
}
export const subtitleClips = p => (subtitleTrack(p)?.clips || []).filter(c => c.type === 'template' && c.templateId === 'subtitle').sort((a, b) => a.start - b.start);

// ───────────────────────── słowa → plansze ─────────────────────────
const RULES = {
  classic: { maxChars: 84, lineChars: 42, maxWords: 16, maxDur: 6, gap: 0.7 },
  short: { maxChars: 24, maxWords: 4, maxDur: 2.6, gap: 0.45 },
  single: { maxChars: 20, maxWords: 3, maxDur: 1.8, gap: 0.35 },
};
const endsSentence = w => /[.?!…]["”»)]?$/.test(w);
const endsClause = w => /[,;:–—-]["”»)]?$/.test(w);

/**
 * Dzieli słowa (czasy bezwzględne na osi) na plansze wg stylu.
 * @param {{w:string,s:number,e:number}[]} words
 * @returns {{start:number,end:number,text:string,words:{w,s,e}[]}[]} – words względem start
 */
export function wordsToCues(words, styleId) {
  const mode = styleById(styleId).mode;
  const R = RULES[mode] || RULES.classic;
  const ws = words.filter(x => x && String(x.w).trim()).map(x => ({ w: String(x.w).trim(), s: +x.s, e: Math.max(+x.e, +x.s + 0.05) }));
  const groups = []; let cur = [];
  const len = g => g.reduce((n, x) => n + x.w.length + 1, -1);
  for (let i = 0; i < ws.length; i++) {
    const x = ws[i];
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const wouldLen = len(cur) + 1 + x.w.length;
      const tooLong = wouldLen > R.maxChars || cur.length >= R.maxWords || x.e - cur[0].s > R.maxDur;
      const pause = x.s - prev.e > R.gap;
      const clauseBreak = endsClause(prev.w) && len(cur) > R.maxChars * 0.45;
      if (tooLong || pause || endsSentence(prev.w) || clauseBreak) { groups.push(cur); cur = []; }
    }
    cur.push(x);
  }
  if (cur.length) groups.push(cur);
  // klasyczne: unikaj „wiszących” pojedynczych słów – dołącz do poprzedniej planszy, jeśli się zmieści
  const out = [];
  for (const g of groups) {
    const last = out[out.length - 1];
    if (mode === 'classic' && last && g.length === 1 && !endsSentence(last[last.length - 1].w) && len(last) + g[0].w.length + 1 <= R.maxChars && g[0].s - last[last.length - 1].e < R.gap) last.push(g[0]);
    else out.push(g);
  }
  const cues = out.map(g => ({ start: g[0].s, end: g[g.length - 1].e, g }));
  // dłuższe wyświetlanie (czas na przeczytanie), ale bez nachodzenia na kolejną planszę
  const minDur = mode === 'classic' ? 1.0 : 0.5;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], next = cues[i + 1];
    const limit = next ? next.start - 0.02 : Infinity;
    c.end = Math.min(Math.max(c.end + (mode === 'classic' ? 0.3 : 0.12), c.start + minDur), Math.max(limit, c.end));
  }
  return cues.map(c => ({
    start: c.start, end: c.end,
    text: c.g.map(x => x.w).join(' '),
    words: c.g.map(x => ({ w: x.w, s: round3(x.s - c.start), e: round3(x.e - c.start) })),
  }));
}
const round3 = v => Math.round(v * 1000) / 1000;

/** Parametry wyglądu z ustawień projektu (wspólne dla wszystkich plansz). */
export function lookParams(subs) {
  return { style: subs.style, position: subs.position, size: subs.size, color: subs.color || '', accent: subs.accent || '', upper: subs.upper || 'styl' };
}

export function clipFromCue(cue, look) {
  const c = createClip({
    type: 'template', templateId: 'subtitle', start: round3(cue.start), duration: Math.max(0.1, round3(cue.end - cue.start)),
    params: { text: cue.text, words: cue.words || [], ...look }, name: clipName(cue.text),
  });
  return c;
}
export const clipName = text => { const s = String(text || '').replace(/\s+/g, ' ').trim(); return s.length > 40 ? s.slice(0, 39) + '…' : s || 'Napis'; };

/** Zastępuje plansze w zakresie [from, to) nowymi (wywołuj wewnątrz store.update). */
export function replaceCues(p, cues, from, to, look) {
  const tr = ensureSubtitleTrack(p);
  tr.clips = tr.clips.filter(c => clipEnd(c) <= from + 1e-6 || c.start >= to - 1e-6);
  for (const cue of cues) {
    const s = Math.max(cue.start, from), e = Math.min(cue.end, to);
    if (e - s < 0.05) continue;
    tr.clips.push(clipFromCue({ ...cue, start: s, end: e, words: (cue.words || []).map(w => ({ ...w, s: round3(w.s + cue.start - s), e: round3(w.e + cue.start - s) })) }, look));
  }
  tr.clips.sort((a, b) => a.start - b.start);
  return tr;
}

/**
 * Po cięciu / przycięciu lewej krawędzi klip szablonu ma `in` ≠ 0, a szablon dostaje czas od początku klipu.
 * Przesuwa czasy słów tak, by pasowały do widocznej części (mutuje projekt; zwraca true, jeśli coś zmieniono).
 */
export function normalizeSubtitleClips(p) {
  const tr = subtitleTrack(p); if (!tr) return false;
  let changed = false;
  for (const c of tr.clips) {
    if (c.templateId !== 'subtitle') continue;
    const off = +c.in || 0;
    const ws = Array.isArray(c.params?.words) ? c.params.words : null;
    if (Math.abs(off) < 1e-6) {
      // przycięty koniec: wyrzuć słowa, które już się nie mieszczą
      if (ws && ws.length && ws.some(w => w.s >= c.duration)) {
        const keep = ws.filter(w => w.s < c.duration);
        if (keep.length) { c.params.words = keep; c.params.text = keep.map(w => w.w).join(' '); c.name = clipName(c.params.text); changed = true; }
      }
      continue;
    }
    if (ws && ws.length) {
      const moved = ws.map(w => ({ w: w.w, s: round3(w.s - off), e: round3(w.e - off) })).filter(w => w.e > 0.02 && w.s < c.duration);
      if (moved.length) { moved.forEach(w => { w.s = Math.max(0, w.s); }); c.params.words = moved; c.params.text = moved.map(w => w.w).join(' '); c.name = clipName(c.params.text); }
    }
    c.in = 0; changed = true;
  }
  return changed;
}

/** Nowy tekst planszy → słowa z czasami (zachowuje czasy, gdy liczba słów się zgadza, inaczej rozkłada równo). */
export function retimeWords(oldWords, text, duration) {
  const tokens = String(text || '').split(/\s+/).filter(Boolean);
  const ow = Array.isArray(oldWords) ? oldWords : [];
  if (ow.length === tokens.length) return tokens.map((w, i) => ({ w, s: ow[i].s, e: ow[i].e }));
  const a = ow.length ? Math.max(0, ow[0].s) : 0, b = ow.length ? Math.min(duration, ow[ow.length - 1].e) : duration;
  const span = Math.max(0.1, b - a), n = tokens.length || 1;
  // rozkład proporcjonalny do długości słów (dłuższe słowa mówi się dłużej)
  const tot = tokens.reduce((s, w) => s + w.length + 2, 0) || 1;
  let acc = a;
  return tokens.map(w => { const d = span * (w.length + 2) / tot; const r = { w, s: round3(acc), e: round3(acc + d) }; acc += d; return r; });
}

// ───────────────────────── SRT / VTT ─────────────────────────
const pad = (n, l = 2) => String(n).padStart(l, '0');
function stamp(t, sep) {
  t = Math.max(0, t); const ms = Math.round(t * 1000);
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${sep}${pad(ms % 1000, 3)}`;
}
/** Zawija tekst do ~42 znaków w linii (dla plików napisów). */
function wrapForFile(text, max = 42) {
  const words = String(text).split(/\s+/).filter(Boolean); const lines = []; let cur = '';
  for (const w of words) { if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
  if (cur) lines.push(cur);
  if (lines.length > 2) { const all = words.join(' '); const mid = all.lastIndexOf(' ', Math.ceil(all.length / 2)); return [all.slice(0, mid), all.slice(mid + 1)].join('\n'); }
  return lines.join('\n');
}
export function toSRT(clips) {
  return clips.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(clipEnd(c), ',')}\n${wrapForFile(c.params?.text || '')}\n`).join('\n');
}
export function toVTT(clips) {
  return 'WEBVTT\n\n' + clips.map((c, i) => `${i + 1}\n${stamp(c.start, '.')} --> ${stamp(clipEnd(c), '.')}\n${wrapForFile(c.params?.text || '')}\n`).join('\n');
}
function parseStamp(s) {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/.exec(s);
  if (!m) return NaN;
  return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4].padEnd(3, '0')) / 1000;
}
/** SRT albo VTT → [{start, end, text}] */
export function parseSubtitleFile(text) {
  const out = [];
  const blocks = String(text).replace(/\r/g, '').replace(/^\uFEFF/, '').split(/\n\s*\n/);
  for (const b of blocks) {
    const lines = b.split('\n').filter(l => l.trim() !== '');
    const ti = lines.findIndex(l => l.includes('-->'));
    if (ti < 0) continue;
    const [a, z] = lines[ti].split('-->');
    const start = parseStamp(a), end = parseStamp(z);
    if (!isFinite(start) || !isFinite(end) || end <= start) continue;
    const txt = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
    if (txt) out.push({ start, end, text: txt });
  }
  return out;
}
