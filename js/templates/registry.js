// Kadr – rejestr animowanych szablonów B-roll (moduł D).
// TEMPLATES[id] = {id, name, category, defaultDuration, params:[…], draw(ctx, {t, duration, w, h, params, getImage})}
// draw() rysuje Canvas 2D w rozdzielczości projektu, deterministycznie od t (bez stanu między klatkami).
import { DOC_TEMPLATES } from './t-document.js';
import { SOCIAL_TEMPLATES } from './t-social.js';
import { PROFILE_TEMPLATES } from './t-profiles.js';
import { TEXT_TEMPLATES } from './t-text.js';
import { SUBTITLE_TEMPLATES } from './t-subtitle.js';
import { TITLE_TEMPLATES } from './t-titles.js';
import { MAP_TEMPLATES } from './t-map.js';
import { withFont } from './anim.js';

const ORDER = ['document-highlight', 'counter', 'subscribe', 'video-page', 'channel-badge', 'photo-profile', 'stream-follow', 'stream-follow-neon', 'title', 'lower-third', 'quote', 'list', 'progress-bar', 'arrow-callout', 'map-pin', 'travel-map'];
const all = [...DOC_TEMPLATES, ...SOCIAL_TEMPLATES, ...PROFILE_TEMPLATES, ...TEXT_TEMPLATES, ...TITLE_TEMPLATES, ...SUBTITLE_TEMPLATES, ...MAP_TEMPLATES].sort((a, b) => (ORDER.indexOf(a.id) + 1 || 99) - (ORDER.indexOf(b.id) + 1 || 99));

// Wspólny parametr każdego widocznego szablonu: czcionka (pusta = domyślna Kadru). Pobrane z Google Fonts – js/fonts.
const FONT_PARAM = { key: 'fontFamily', label: 'Czcionka', type: 'font', default: '' };

/** Wrapper: uzupełnia brakujące parametry wartościami domyślnymi i izoluje stan kontekstu. */
function wrap(tpl) {
  const raw = tpl.draw;
  const params = tpl.hidden || tpl.params.some(p => p.key === 'fontFamily') ? tpl.params : [...tpl.params, FONT_PARAM];
  const prep = tpl.prepare;
  return {
    ...tpl,
    params,
    /** Przed dokładnym renderem: czcionka klipu musi być wczytana (eksport), potem własne przygotowanie szablonu. */
    async prepare(p = {}) {
      if (p.fontFamily) { try { const F = await import('../fonts/fonts.js'); await F.ensureFont(p.fontFamily); } catch (e) { console.warn('[szablon] czcionka', e); } }
      if (prep) await prep.call(this, p);
    },
    draw(ctx, o = {}) {
      const params = { ...templateDefaults(tpl.id), ...(o.params || {}) };
      const duration = Math.max(0.1, Number(o.duration) || tpl.defaultDuration);
      const t = Math.max(0, Math.min(duration, Number(o.t) || 0));
      ctx.save();
      try { withFont(params.fontFamily, () => raw.call(this, ctx, { ...o, t, duration, params, w: o.w || ctx.canvas.width, h: o.h || ctx.canvas.height, getImage: o.getImage || (() => null) })); }
      catch (e) { console.error(`[szablon ${tpl.id}]`, e); }
      finally { ctx.restore(); }
    },
  };
}

export const TEMPLATES = {};
for (const t of all) TEMPLATES[t.id] = wrap(t);

// hidden: szablony wewnętrzne (np. napisy) – nie pokazujemy ich w bibliotece
export const TEMPLATE_CATEGORIES = [...new Set(all.filter(t => !t.hidden).map(t => t.category))];

/** Domyślne wartości parametrów szablonu (nowy obiekt). */
export function templateDefaults(id) {
  const t = TEMPLATES[id] || all.find(x => x.id === id);
  if (!t) return {};
  const out = {};
  for (const p of t.params) out[p.key] = Array.isArray(p.default) ? [...p.default] : p.default;
  return out;
}

/** Dla wtyczek (js/plugins): dodaje szablon do biblioteki (z tym samym opakowaniem co wbudowane). */
export function registerTemplate(tpl) {
  if (!tpl?.id || typeof tpl.draw !== 'function') throw new Error('Szablon musi mieć id i draw()');
  tpl = { category: 'Wtyczki', defaultDuration: 4, params: [], name: tpl.id, ...tpl };
  all.push(tpl);
  TEMPLATES[tpl.id] = wrap(tpl);
  if (!tpl.hidden && !TEMPLATE_CATEGORIES.includes(tpl.category)) TEMPLATE_CATEGORIES.push(tpl.category);
  return TEMPLATES[tpl.id];
}
