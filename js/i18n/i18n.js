// Tłumaczenie interfejsu. Kod aplikacji pisze teksty po polsku; dla innych języków tłumacz podmienia
// teksty w DOM (węzły tekstowe + atrybuty title/placeholder/aria-label) według słownika js/i18n/<język>.js.
// Dzięki temu nowe moduły nie muszą nic importować – wystarczy dopisać tłumaczenia do słownika
// (node dev/i18n-extract.mjs en  → lista brakujących). Teksty dynamiczne: wzorce z {0}, {1}… w kluczu.
//
// Nowy język: skopiuj js/i18n/en.js jako js/i18n/<kod>.js, przetłumacz wartości i dopisz go do LANGS niżej.

export const LANGS = [
  { id: 'pl', label: 'Polski', english: 'Polish' },
  { id: 'en', label: 'English', english: 'English' },
];

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'svg', 'CANVAS']);
const HAS_WORD = /\p{L}{2}/u;
const PL_CHARS = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

let lang = 'pl', exact = new Map(), patterns = [], observer = null;
const cache = new Map();
const missing = new Set();
const origText = new WeakMap();   // węzeł tekstowy → oryginał (polski)
const origAttr = new WeakMap();   // element → {atrybut: oryginał}

export const currentLanguage = () => lang;

/** Przetłumacz pojedynczy tekst (dla kodu, który sam składa komunikaty, np. menu Electron). */
export function t(s) {
  if (lang === 'pl' || s == null) return s;
  const str = String(s);
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(str);
  const tr = translateCore(m[2], 0);
  return tr == null ? str : m[1] + tr + m[3];
}

function translateCore(key, depth) {
  if (!key || !HAS_WORD.test(key)) return null;
  if (exact.has(key)) return exact.get(key);
  if (cache.has(key)) return cache.get(key);
  let res = null;
  for (const p of patterns) {
    const m = p.re.exec(key);
    if (!m) continue;
    res = p.out.replace(/\{(\d+)\}/g, (_, i) => {
      const v = m[p.order[i]] ?? '';
      if (depth > 1) return v;
      const mm = /^(\s*)([\s\S]*?)(\s*)$/.exec(v);
      const tv = translateCore(mm[2], depth + 1);
      return tv == null ? v : mm[1] + tv + mm[3];
    });
    break;
  }
  if (res == null && depth === 0 && PL_CHARS.test(key)) missing.add(key);
  if (cache.size > 5000) cache.clear();
  cache.set(key, res);
  return res;
}

function compile(dict) {
  exact = new Map(); patterns = []; cache.clear(); missing.clear();
  for (let [k, v] of Object.entries(dict)) {
    if (v == null) { if (!/\{\d+\}/.test(k)) continue; v = k; } // wzorzec bez zmian – tłumaczymy tylko wstawki
    if (!/\{\d+\}/.test(k)) { exact.set(k, v); continue; }
    // {0}…{n} w kluczu → grupy; kolejność w tłumaczeniu może być inna
    const order = {}; let g = 0;
    const src = k.split(/(\{\d+\})/).map(part => {
      const mm = /^\{(\d+)\}$/.exec(part);
      if (mm) { order[mm[1]] = ++g; return '([\\s\\S]*?)'; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    patterns.push({ re: new RegExp('^' + src + '$'), out: v, order, lit: k.replace(/\{\d+\}/g, '').length });
  }
  patterns.sort((a, b) => b.lit - a.lit); // najpierw wzorce z dłuższym stałym tekstem
}

// ---------- DOM ----------
function translateText(node) {
  const v = node.nodeValue;
  if (!v || !HAS_WORD.test(v)) return;
  const p = node.parentNode;
  if (!p || SKIP_TAGS.has(p.nodeName) || p.closest?.('[data-no-i18n],[contenteditable=""],[contenteditable="true"]')) return;
  const prev = origText.get(node);
  if (prev && prev.out === v) return; // nasze własne tłumaczenie
  const tr = t(v);
  if (tr !== v) { origText.set(node, { src: v, out: tr }); node.nodeValue = tr; }
  else origText.delete(node);
}
function translateAttrs(el) {
  if (el.closest?.('[data-no-i18n]')) return;
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (!v) continue;
    const rec = origAttr.get(el) || {};
    if (rec[a]?.out === v) continue;
    const tr = t(v);
    if (tr !== v) { rec[a] = { src: v, out: tr }; origAttr.set(el, rec); el.setAttribute(a, tr); }
  }
}
function walk(root) {
  if (root.nodeType === 3) { translateText(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  if (root.nodeType === 1) { if (SKIP_TAGS.has(root.nodeName)) return; translateAttrs(root); }
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: n => n.nodeType === 1 && SKIP_TAGS.has(n.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = tw.nextNode(); n; n = tw.nextNode()) n.nodeType === 3 ? translateText(n) : translateAttrs(n);
}
function restore(root) {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = tw.currentNode; n; n = tw.nextNode()) {
    if (n.nodeType === 3) { const o = origText.get(n); if (o && n.nodeValue === o.out) n.nodeValue = o.src; origText.delete(n); }
    else { const rec = origAttr.get(n); if (rec) { for (const [a, o] of Object.entries(rec)) if (n.getAttribute(a) === o.out) n.setAttribute(a, o.src); origAttr.delete(n); } }
  }
}

function observe() {
  observer?.disconnect();
  observer = new MutationObserver(recs => {
    for (const r of recs) {
      if (r.type === 'characterData') translateText(r.target);
      else if (r.type === 'attributes') translateAttrs(r.target);
      else for (const n of r.addedNodes) walk(n);
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

/** Ustawia język interfejsu (można zmieniać w locie). */
export async function setLanguage(id) {
  if (!LANGS.some(l => l.id === id)) id = 'pl';
  if (id === 'pl') {
    observer?.disconnect(); observer = null;
    if (lang !== 'pl') restore(document.documentElement);
    lang = 'pl'; exact = new Map(); patterns = []; cache.clear();
  } else {
    let dict = {};
    try { dict = (await import(`./${id}.js`)).default; } catch (e) { console.warn('[i18n] brak słownika', id, e); }
    if (lang !== 'pl') restore(document.documentElement);
    lang = id; compile(dict);
    walk(document.documentElement);
    observe();
  }
  document.documentElement.lang = id;
  window.kadrDesktop?.setLanguage?.(id);
}

// Narzędzie dla tłumaczy: w konsoli  kadrI18n.missing()  – polskie teksty widziane w tej sesji bez tłumaczenia.
window.kadrI18n = { t, setLanguage, missing: () => [...missing].sort(), get lang() { return lang; } };
