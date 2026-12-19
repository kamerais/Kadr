// Znaczniki osi czasu → rozdziały YouTube (lista „0:00 Tytuł” do opisu filmu).
// Czyste funkcje (bez DOM) – używa ich panel Znaczniki i okno eksportu.
//
// Zasady YouTube dla rozdziałów: pierwszy zaczyna się od 0:00, co najmniej 3 rozdziały,
// każdy trwa co najmniej 10 s, czasy rosnąco.

export const MARKER_COLORS = [
  { id: 'yellow', label: 'Żółty', hex: '#ffc857' },
  { id: 'red', label: 'Czerwony', hex: '#ff6b6b' },
  { id: 'green', label: 'Zielony', hex: '#5fd39a' },
  { id: 'blue', label: 'Niebieski', hex: '#5aa9ff' },
  { id: 'purple', label: 'Fioletowy', hex: '#b48cff' },
  { id: 'pink', label: 'Różowy', hex: '#ff8fc7' },
];
export const markerHex = m => (MARKER_COLORS.find(c => c.id === m?.color) || MARKER_COLORS[0]).hex;
export const isChapter = m => m?.chapter !== false && m?.kind !== 'beat'; // znaczniki rytmu (kind:'beat') nigdy nie są rozdziałami

export const MIN_CHAPTERS = 3;
export const MIN_CHAPTER_LEN = 10;
export const INTRO_LABEL = 'Wstęp';

/** Czas rozdziału: M:SS, a od godziny H:MM:SS (gdy cały film ma ≥ 1 h, wszystkie wiersze w tym formacie). */
export function formatChapterTime(t, hours = false) {
  const s = Math.max(0, Math.floor(t + 1e-6));
  const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  const p2 = n => String(n).padStart(2, '0');
  return hours || hh ? `${hh}:${p2(mm)}:${p2(ss)}` : `${Math.floor(s / 60)}:${p2(ss)}`;
}

/**
 * @param {Array<{t,label,chapter?}>} markers
 * @param {{from?:number, to:number, autoIntro?:boolean, introLabel?:string}} opts – to = koniec filmu (lub zakresu eksportu)
 * @returns {{chapters:Array<{t,label,len,virtual?,markerId?}>, text:string, problems:Array<{level:'error'|'info', text}>, ok:boolean}}
 */
export function buildChapters(markers, { from = 0, to, autoIntro = true, introLabel = INTRO_LABEL } = {}) {
  const end = Math.max(0, (to ?? Infinity) - from);
  const problems = [];
  // czasy w całych sekundach (tak czyta je YouTube), względem początku eksportu
  let list = (markers || []).filter(isChapter)
    .filter(m => m.t >= from - 1e-6 && m.t < from + end - 1e-6)
    .map(m => ({ t: Math.floor(m.t - from + 1e-6), label: (m.label || '').trim() || 'Rozdział', markerId: m.id }))
    .sort((a, b) => a.t - b.t);
  // rozdział, który trwa już w chwili `from` (eksport zakresu) – zaczyna listę od 0:00 pod swoją nazwą
  const before = (markers || []).filter(m => isChapter(m) && m.t < from - 1e-6).sort((a, b) => a.t - b.t).pop();
  let carried = 0;
  if (before && (!list.length || list[0].t >= MIN_CHAPTER_LEN)) { list.unshift({ t: 0, label: (before.label || '').trim() || 'Rozdział', markerId: before.id }); carried = 1; }
  const skipped = (markers || []).filter(isChapter).length - list.length; // przeniesiony rozdział nie jest pominięty
  if (skipped > 0 && from + end < Infinity) problems.push({ level: 'info', text: `${skipped} ${plural(skipped, 'znacznik leży', 'znaczniki leżą', 'znaczników leży')} poza zakresem eksportu – ${skipped === 1 ? 'pominięty' : 'pominięte'}.` });
  // te same sekundy – zostaje ostatni (późniejszy znacznik nadpisuje)
  const dedup = [];
  for (const c of list) {
    if (dedup.length && dedup[dedup.length - 1].t === c.t) { dedup[dedup.length - 1] = c; problems.push({ level: 'info', text: `Dwa znaczniki w tej samej sekundzie (${formatChapterTime(c.t)}) – użyto „${c.label}”.` }); }
    else dedup.push(c);
  }
  list = dedup;
  if (!list.length) {
    problems.push({ level: 'error', text: 'Brak znaczników rozdziałów. Dodaj znaczniki (klawisz M) w miejscach, gdzie zaczynają się kolejne części filmu.' });
    return { chapters: [], text: '', problems, ok: false };
  }
  if (list[0].t > 0 && list[0].t < MIN_CHAPTER_LEN) {
    // pierwszy znacznik tuż po starcie – za krótki „Wstęp”, więc to on zaczyna się od 0:00
    problems.push({ level: 'info', text: `„${list[0].label}” zaczyna się w ${formatChapterTime(list[0].t)} – w rozdziałach liczy się od 0:00.` });
    list[0].t = 0;
  }
  if (list[0].t > 0) {
    if (autoIntro) { list.unshift({ t: 0, label: introLabel, virtual: true }); problems.push({ level: 'info', text: `Pierwszy rozdział musi zaczynać się od 0:00 – dodano „${introLabel}” na początku.` }); }
    else problems.push({ level: 'error', text: `Pierwszy rozdział musi zaczynać się od 0:00 (teraz: ${formatChapterTime(list[0].t)}). Dodaj znacznik na początku filmu.` });
  }
  for (let i = 0; i < list.length; i++) list[i].len = (i + 1 < list.length ? list[i + 1].t : end) - list[i].t;
  if (list.length < MIN_CHAPTERS) problems.push({ level: 'error', text: `YouTube wymaga co najmniej ${MIN_CHAPTERS} rozdziałów (teraz: ${list.length}).` });
  const short = list.filter(c => c.len < MIN_CHAPTER_LEN);
  for (const c of short) problems.push({ level: 'error', text: `Rozdział „${c.label}” (${formatChapterTime(c.t)}) trwa ${isFinite(c.len) ? Math.max(0, Math.round(c.len)) + ' s' : '?'} – minimum to ${MIN_CHAPTER_LEN} s.` });
  const hours = end >= 3600 || list[list.length - 1].t >= 3600;
  const text = list.map(c => `${formatChapterTime(c.t, hours)} ${c.label}`).join('\n');
  return { chapters: list, text, problems, ok: !problems.some(p => p.level === 'error') };
}

function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? few : many;
}
