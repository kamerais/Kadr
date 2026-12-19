// Kadr – rejestr animowanych szablonów B-roll (moduł D).
// TEMPLATES[id] = {id, name, category, defaultDuration, params:[…], draw(ctx, {t, duration, w, h, params, getImage})}
// draw() rysuje Canvas 2D w rozdzielczości projektu, deterministycznie od t (bez stanu między klatkami).
import { DOC_TEMPLATES } from './t-document.js';
import { SOCIAL_TEMPLATES } from './t-social.js';
import { PROFILE_TEMPLATES } from './t-profiles.js';
import { TEXT_TEMPLATES } from './t-text.js';
import { SUBTITLE_TEMPLATES } from './t-subtitle.js';
import { MAP_TEMPLATES } from './t-map.js';

const ORDER = ['document-highlight', 'counter', 'subscribe', 'video-page', 'channel-badge', 'photo-profile', 'stream-follow', 'stream-follow-neon', 'title', 'lower-third', 'quote', 'list', 'progress-bar', 'arrow-callout', 'map-pin', 'travel-map'];
const all = [...DOC_TEMPLATES, ...SOCIAL_TEMPLATES, ...PROFILE_TEMPLATES, ...TEXT_TEMPLATES, ...SUBTITLE_TEMPLATES, ...MAP_TEMPLATES].sort((a, b) => (ORDER.indexOf(a.id) + 1 || 99) - (ORDER.indexOf(b.id) + 1 || 99));

/** Wrapper: uzupełnia brakujące parametry wartościami domyślnymi i izoluje stan kontekstu. */
function wrap(tpl) {
  const raw = tpl.draw;
  return {
    ...tpl,
    draw(ctx, o = {}) {
      const params = { ...templateDefaults(tpl.id), ...(o.params || {}) };
      const duration = Math.max(0.1, Number(o.duration) || tpl.defaultDuration);
      const t = Math.max(0, Math.min(duration, Number(o.t) || 0));
      ctx.save();
      try { raw.call(this, ctx, { ...o, t, duration, params, w: o.w || ctx.canvas.width, h: o.h || ctx.canvas.height, getImage: o.getImage || (() => null) }); }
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
