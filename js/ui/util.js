// Drobne narzędzia UI: tworzenie DOM, timecode, batching rAF, bezpieczne importy modułów innych zespołów.

/** h('div.klasa#id', {attr, on:{click}}, ...dzieci) – minimalny konstruktor DOM. */
export function h(tag, props, ...children) {
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { children.unshift(props); props = null; }
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'class') el.className += ' ' + v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Liczba klatek na sekundę do timecode'u (23.976 → 24, bez drop-frame). */
export const tcBase = fps => Math.round(fps || 30);

/** Sekundy → 'HH:MM:SS:FF'. */
export function timecode(t, fps) {
  const base = tcBase(fps);
  const total = Math.max(0, Math.round((t || 0) * (fps || 30)));
  const ff = total % base, s = Math.floor(total / base);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(ff)}`;
}
/** Krótki zapis długości: 1:05 / 0:07.5 */
export function shortDur(t) {
  if (!isFinite(t)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return t < 10 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}
const pad = n => String(n).padStart(2, '0');

/** Zaokrąglenie czasu do pełnej klatki. */
export const snapFrame = (t, fps) => Math.round(t * fps) / fps;

/** Zwraca funkcję, która zbiera wywołania i wykonuje fn raz na klatkę animacji. */
export function rafBatch(fn) {
  let pending = false;
  return () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; fn(); }); };
}
export function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Dynamiczny import z cache; null gdy moduł jeszcze nie istnieje / ma błąd. */
const modCache = new Map();
export function tryImport(path) {
  if (!modCache.has(path)) {
    modCache.set(path, import(path).catch(e => { console.warn(`[Kadr UI] moduł ${path} niedostępny:`, e.message); return null; }));
  }
  return modCache.get(path);
}
/** Placeholder dla modułu, którego jeszcze nie ma. */
export function placeholder(text = 'Moduł w budowie') {
  return h('div.k-placeholder', h('div.k-placeholder-icon', '⋯'), h('div', text));
}
/** Montuje panel innego modułu: render(el, ...args) z modułu `path` (eksport `name`). */
export async function mountExternal(el, path, name, ...args) {
  const mod = await tryImport(path);
  const fn = mod?.[name];
  el.replaceChildren();
  if (typeof fn !== 'function') { el.append(placeholder()); return false; }
  try { await fn(el, ...args); return true; }
  catch (e) { console.error(`[Kadr UI] ${name}:`, e); el.replaceChildren(placeholder('Błąd modułu: ' + e.message)); return false; }
}

export const deepClone = o => JSON.parse(JSON.stringify(o));
export const fmtNum = (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString();
export const isTyping = (e) => {
  const t = e.target;
  if (!t || !t.tagName) return false;
  if (t.isContentEditable) return true;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (t.tagName === 'INPUT') return !['range', 'checkbox', 'radio', 'button', 'color'].includes(t.type);
  return false;
};
