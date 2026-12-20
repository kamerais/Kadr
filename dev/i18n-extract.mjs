// Wyciąga teksty interfejsu (polskie) z kodu i porównuje ze słownikiem tłumaczenia.
// Użycie:  node dev/i18n-extract.mjs [en]          – lista brakujących tłumaczeń (JSON na stdout)
//          node dev/i18n-extract.mjs en --all      – wszystkie znalezione teksty
// Teksty dynamiczne (`Klatka ${i} / ${n}`) trafiają jako wzorce z {0}, {1}…
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['i18n', 'vendor', 'node_modules']);

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(n)) walk(p, out); }
    else if (/\.(m?js)$/.test(n) && !n.endsWith('.worker.js')) out.push(p);
  }
  return out;
}

/** Skaner literałów: '…', "…", `…${…}…` (z zagnieżdżeniem), pomija komentarze i wyrażenia regularne. */
export function literals(src) {
  const out = [];
  let i = 0, prevSig = '';
  const regexOk = () => !prevSig || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prevSig) || /\b(return|typeof|case|in|of|delete|void|throw|new)$/.test(prevSig);
  function readQuoted(q) { let s = ''; i++; while (i < src.length && src[i] !== q) { if (src[i] === '\\') { s += src[i + 1] === 'n' ? '\n' : src[i + 1]; i += 2; continue; } if (src[i] === '\n') break; s += src[i++]; } i++; return s; }
  function readTemplate() { // zwraca tekst z {n} w miejscu wyrażeń
    let s = '', n = 0; i++;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { i += 2; scan(true); s += `{${n++}}`; continue; }
      s += src[i++];
    }
    i++; return s;
  }
  function scan(inExpr) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? src.length : i + 2; continue; }
      if (c === '\'' || c === '"') { out.push(readQuoted(c)); prevSig = 'x'; continue; }
      if (c === '`') { out.push(readTemplate()); prevSig = 'x'; continue; }
      if (c === '/' && regexOk()) { i++; let cls = false; while (i < src.length && src[i] !== '\n') { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '/' && !cls) break; i++; } i++; while (/[a-z]/i.test(src[i] || '')) i++; prevSig = 'x'; continue; }
      if (inExpr) { if (c === '{') depth++; else if (c === '}') { if (!depth) { i++; return; } depth--; } }
      if (!/\s/.test(c)) { const m = /^[\w$]+/.exec(src.slice(i, i + 40)); if (m) { prevSig = m[0]; i += m[0].length; continue; } prevSig = c; }
      i++;
    }
  }
  scan(false);
  return out;
}

const PL = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
/** Czy fragment wygląda na tekst dla człowieka (a nie identyfikator, selektor, ścieżkę…). */
export function isUiText(s) {
  const t = s.trim();
  if (t.length < 2 || !/\p{L}{2}/u.test(t)) return false;
  if (/^[.#\/]|^\.\.?\/|=>|^https?:|^data:|^#[0-9a-f]{3,8}$/i.test(t)) return false;
  if (/^[a-z][\w-]*(\.[\w-]+)+$/i.test(t) && !/\s/.test(t)) return false;        // div.klasa, a.b.c
  if (/^[a-z][\w-]*:[\w:-]+$/i.test(t)) return false;                              // zdarzenia 'project:changed'
  if (/^[a-z0-9_$-]+$/.test(t) && !PL.test(t)) return false;                       // pojedyncze słowo kodu
  if (/^[A-Z0-9_]+$/.test(t) && !PL.test(t) && t.length > 4) return false;         // STAŁE
  if (/^[\w-]+(\s[\w-]+)*$/.test(t) && /^[a-z]/.test(t) && !PL.test(t) && !/\s/.test(t)) return false;
  if (/[{};]\s*$|^\s*[@:]|var\(--|\bpx\b.*\bpx\b|^\d|rgba?\(|translate\(|cubic-bezier|^(?:[\w-]+\s*:\s*[^;]+;\s*)+$/.test(t)) return false; // CSS
  if (/^(?:[a-z]+[A-Z]\w*)$/.test(t)) return false;                                // camelCase
  if (/^\[|^(?:div|span|link|button|input)[.\[]|gradient\(|^(?:hsl|rgb|rotate|blur|translate|scale|saturate)\(|^[a-z]+\/[\w.+-]+$|[a-z-]+:[^;]+;|^[A-Z][a-z]+[A-Z]\w*$|^(?:Escape|Enter|NFD|AbortError|ExportError)$/.test(t)) return false; // selektory, CSS, MIME, nazwy API
  if (/^[a-z-]+(\s[a-z-]+)+$/.test(t) && !PL.test(t) && !/\b(i|w|z|na|do|nie|się|lub|oraz|dla|od|po)\b/.test(t)) return false; // 'k-btn k-btn-primary'
  return true;
}

/** Rozbija literał (także HTML) na teksty: segmenty między znacznikami + atrybuty title/placeholder/aria-label. */
export function segments(lit) {
  const res = [];
  if (/<[a-z][^>]*>/i.test(lit)) {
    for (const m of lit.matchAll(/\b(?:title|placeholder|aria-label|alt)="([^"]*)"/g)) res.push(m[1]);
    for (const part of lit.split(/<[^>]*>/)) res.push(part);
  } else res.push(lit);
  return res.map(s => s.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()).filter(isUiText).map(renumber);
}
/** Po rozbiciu numeracja {n} zaczyna się od 0 w każdym fragmencie. */
function renumber(s) { let n = 0; const map = {}; return s.replace(/\{(\d+)\}/g, (_, d) => `{${map[d] ??= n++}}`); }

/** Komunikaty w konsoli nie są interfejsem – pomijamy je. */
const stripConsole = src => src.replace(/console\.(log|warn|error|info|debug)\((?:[^()\n]|\([^()\n]*\))*\)/g, '0');

export function collect() {
  const found = new Map(); // tekst → pierwszy plik
  for (const f of walk(join(ROOT, 'js'))) {
    for (const lit of literals(stripConsole(readFileSync(f, 'utf8')))) for (const s of segments(lit)) if (!found.has(s)) found.set(s, f.slice(ROOT.length + 1));
  }
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  for (const s of segments(html)) if (!found.has(s)) found.set(s, 'index.html');
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lang = process.argv[2] || 'en';
  const all = process.argv.includes('--all');
  const found = collect();
  let dict = {};
  try { dict = (await import(pathToFileURL(join(ROOT, 'js', 'i18n', `${lang}.js`)).href)).default; } catch { /* brak słownika */ }
  const out = {};
  for (const [s, f] of found) if (all || !(s in dict)) (out[f] ||= []).push(s);
  const n = Object.values(out).reduce((a, b) => a + b.length, 0);
  console.log(JSON.stringify(out, null, 1));
  console.error(`${all ? 'Wszystkie teksty' : 'Brakujące tłumaczenia'} (${lang}): ${n} z ${found.size}`);
}
