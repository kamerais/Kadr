// Edycja tekstu szablonu prosto na podglądzie: dwuklik w tytuł/belkę otwiera dymek z polami tekstowymi
// tuż przy grafice. Zmiany widać od razu (store.live), jeden wpis w historii cofania na całe pisanie.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { h } from '../ui/util.js';
import { TEMPLATES } from './registry.js';

let open = null;

export function closeInlineEditor() {
  if (!open) return;
  const o = open; open = null;
  o.el.remove(); removeEventListener('pointerdown', o.outside, true); o.offs.forEach(f => f());
  if (o.dirty) { store.commitGesture(); bus.emit('project:changed', { reason: 'template-text' }); }
}

/** anchor: DOMRect ramki klipu na ekranie. Zwraca false, gdy szablon nie ma pól tekstowych. */
export function openInlineEditor(clipId, anchor) {
  closeInlineEditor();
  const clip = store.findClip(clipId)?.clip;
  const def = clip?.type === 'template' && TEMPLATES[clip.templateId];
  const fields = def ? def.params.filter(p => p.type === 'text' || p.type === 'textarea') : [];
  if (!fields.length) return false;
  const o = { dirty: false, offs: [] };
  const set = (key, v) => {
    if (!o.dirty) { store.beginGesture(); o.dirty = true; }
    store.live(() => { const c = store.findClip(clipId)?.clip; if (c) (c.params ||= {})[key] = v; });
  };
  const inputs = fields.map((p, i) => {
    const val = clip.params?.[p.key] ?? p.default ?? '';
    const multi = p.type === 'textarea' || String(val).includes('\n');
    const inp = multi ? h('textarea.ie-input', { rows: Math.min(5, String(val).split('\n').length + 1), spellcheck: true }) : h('input.ie-input', { type: 'text', spellcheck: true });
    inp.value = val;
    inp.addEventListener('input', () => set(p.key, inp.value));
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closeInlineEditor(); }
      if (e.key === 'Enter' && (!multi || e.ctrlKey)) { e.preventDefault(); const nx = inputs[i + 1]; if (nx) { nx.focus(); nx.select?.(); } else closeInlineEditor(); }
    });
    return inp;
  });
  const el = h('div.ie-pop', { role: 'dialog', 'aria-label': 'Edycja tekstu' },
    h('div.ie-head', h('span', def.name), h('button.ie-x', { type: 'button', title: 'Gotowe (Esc)', onclick: closeInlineEditor }, '✓')),
    ...fields.map((p, i) => h('label.ie-field', h('span', p.label.replace(/\s*\(.*\)$/, '')), inputs[i])),
    h('div.ie-foot', 'Enter – następne pole · Esc – zamknij · reszta ustawień w zakładce Szablon'));
  document.body.append(el);
  ensureCss();
  // pozycja: pod ramką, a gdy brak miejsca – nad nią; w granicach okna
  const r = el.getBoundingClientRect();
  let x = Math.min(Math.max(8, anchor.left + anchor.width / 2 - r.width / 2), innerWidth - r.width - 8);
  let y = anchor.bottom + 10;
  if (y + r.height > innerHeight - 8) y = Math.max(8, anchor.top - r.height - 10);
  Object.assign(el.style, { left: x + 'px', top: y + 'px' });
  o.el = el;
  o.outside = e => { if (!el.contains(e.target)) closeInlineEditor(); };
  setTimeout(() => addEventListener('pointerdown', o.outside, true));
  o.offs.push(bus.on('selection:changed', ({ clipIds }) => { if (!clipIds?.includes(clipId)) closeInlineEditor(); }));
  open = o;
  inputs[0].focus(); inputs[0].select?.();
  return true;
}

let cssDone = false;
function ensureCss() {
  if (cssDone) return; cssDone = true;
  if (!document.querySelector('link[href$="css/pro.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../css/pro.css', import.meta.url).href }));
}
