// Kadr – biblioteka szablonów (lewy panel) i formularz parametrów szablonu (inspektor).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { createClip, createTrack, clipEnd } from '../core/model.js';
import { TEMPLATES, TEMPLATE_CATEGORIES, templateDefaults } from './registry.js';
import { mediaRegistry } from '../core/media.js';

let cssDone = false;
function ensureCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  const href = new URL('../../css/templates.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel=stylesheet]')].some(l => l.href === href)) return;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = href;
  document.head.appendChild(link);
}
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c);
  return el;
};

/** Dodaje klip szablonu na górną ścieżkę wideo (nowa ścieżka na górze, gdy miejsce jest zajęte). Zwraca id klipu. */
export function addTemplateClip(templateId, { start = store.playhead, trackId = null } = {}) {
  const tpl = TEMPLATES[templateId]; if (!tpl) return null;
  const duration = tpl.defaultDuration;
  let id = null;
  store.update(p => {
    const vids = p.tracks.filter(tr => tr.kind === 'video' && tr.role !== 'subtitles'); // ścieżka napisów jest tylko na napisy
    let track = trackId ? p.tracks.find(tr => tr.id === trackId) : vids[0];
    const busy = tr => !tr || tr.locked || tr.clips.some(c => c.start < start + duration - 1e-6 && clipEnd(c) > start + 1e-6);
    if (busy(track)) {
      track = createTrack('video', `V${vids.length + 1}`);
      const firstVid = p.tracks.findIndex(tr => tr.kind === 'video' && tr.role !== 'subtitles');
      p.tracks.splice(Math.max(0, firstVid), 0, track);
    }
    const clip = createClip({ type: 'template', templateId, duration, start, params: templateDefaults(templateId), name: tpl.name });
    track.clips.push(clip); track.clips.sort((a, b) => a.start - b.start);
    id = clip.id;
  }, 'add-template');
  if (id) store.select([id]);
  return id;
}

// ───────────────────────── biblioteka ─────────────────────────
const PREVIEW_W = 384, PREVIEW_H = 216;
function drawPreview(canvas, tpl, k) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // tło „materiału”, by przezroczyste szablony były widoczne
  const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  g.addColorStop(0, '#243040'); g.addColorStop(1, '#1a1c24');
  ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
  tpl.draw(ctx, { t: k * tpl.defaultDuration, duration: tpl.defaultDuration, w: canvas.width, h: canvas.height, params: templateDefaults(tpl.id), getImage: () => null });
}

export function renderTemplateLibrary(el) {
  ensureCss();
  el.replaceChildren();
  el.classList.add('kt-lib');
  let filter = 'all';
  const chips = h('div', { class: 'kt-chips' });
  const grid = h('div', { class: 'kt-grid' });
  const hint = h('div', { class: 'kt-hint' }, 'Kliknij, aby wstawić w miejscu głowicy, lub przeciągnij na oś czasu.');
  el.append(chips, grid, hint);
  const cats = ['all', ...TEMPLATE_CATEGORIES];
  const renderChips = () => chips.replaceChildren(...cats.map(c => h('button', {
    class: 'kt-chip' + (c === filter ? ' is-on' : ''), type: 'button',
    onclick: () => { filter = c; renderChips(); renderGrid(); },
  }, c === 'all' ? 'Wszystkie' : c)));
  const renderGrid = () => {
    grid.replaceChildren();
    for (const tpl of Object.values(TEMPLATES)) {
      if (tpl.hidden || (filter !== 'all' && tpl.category !== filter)) continue;
      const cv = h('canvas', { class: 'kt-thumb', width: PREVIEW_W, height: PREVIEW_H });
      const card = h('div', { class: 'kt-card', draggable: true, tabIndex: 0, title: `${tpl.name} – kliknij, aby dodać` },
        h('div', { class: 'kt-thumb-wrap' }, cv, h('span', { class: 'kt-dur' }, `${tpl.defaultDuration} s`)),
        h('div', { class: 'kt-meta' }, h('span', { class: 'kt-name' }, tpl.name), h('span', { class: 'kt-cat' }, tpl.category)));
      let raf = 0, t0 = 0;
      const still = () => drawPreview(cv, tpl, 0.6);
      const loop = now => {
        const d = tpl.defaultDuration;
        const tt = ((now - t0) / 1000) % (d + 0.4);
        drawPreview(cv, tpl, Math.min(1, tt / d));
        raf = requestAnimationFrame(loop);
      };
      card.addEventListener('mouseenter', () => { t0 = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); });
      card.addEventListener('mouseleave', () => { cancelAnimationFrame(raf); raf = 0; still(); });
      card.addEventListener('dragstart', e => {
        e.dataTransfer.setData('application/x-kadr-template', tpl.id);
        e.dataTransfer.setData('text/plain', tpl.name);
        e.dataTransfer.effectAllowed = 'copy';
        card.classList.add('is-drag');
      });
      card.addEventListener('dragend', () => card.classList.remove('is-drag'));
      card.addEventListener('click', () => addTemplateClip(tpl.id));
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addTemplateClip(tpl.id); } });
      grid.append(card);
      // statyczna klatka po wyrenderowaniu układu (nie blokuje startu)
      (window.requestIdleCallback || setTimeout)(still);
    }
  };
  renderChips(); renderGrid();
}

// ───────────────────────── formularz parametrów ─────────────────────────
function mediaOptions(kindFilter = ['image', 'video']) {
  return (store.project.media || []).filter(m => kindFilter.includes(m.kind));
}

export function renderTemplatePanel(el, clip) {
  ensureCss();
  el.replaceChildren();
  el.classList.add('kt-panel');
  if (!clip || clip.type !== 'template') { el.append(h('div', { class: 'kt-empty' }, 'Zaznacz klip szablonu na osi czasu, aby edytować jego treść.')); return; }
  const tpl = TEMPLATES[clip.templateId];
  if (!tpl) { el.append(h('div', { class: 'kt-empty' }, `Nieznany szablon: ${clip.templateId}`)); return; }
  const clipId = clip.id;
  const cur = () => store.findClip(clipId)?.clip;
  const val = key => (clip.params && key in clip.params ? clip.params[key] : templateDefaults(tpl.id)[key]);
  let gesture = false;
  const begin = () => { if (!gesture) { store.beginGesture(); gesture = true; } };
  const live = (key, v) => { begin(); store.live(() => { const c = cur(); if (c) { c.params = c.params || {}; c.params[key] = v; } }); };
  const commit = () => { if (gesture) { store.commitGesture(); gesture = false; bus.emit('render:request'); } };
  const set = (key, v) => store.update(() => { const c = cur(); if (c) { c.params = c.params || {}; c.params[key] = v; } }, 'template-param');

  el.append(h('div', { class: 'kt-head' },
    h('div', {}, h('div', { class: 'kt-title' }, tpl.name), h('div', { class: 'kt-sub' }, `${tpl.category} · domyślnie ${tpl.defaultDuration} s`)),
    h('button', { class: 'kt-btn', type: 'button', title: 'Przywróć wartości domyślne', onclick: () => store.update(() => { const c = cur(); if (c) c.params = templateDefaults(tpl.id); }, 'template-reset') }, 'Domyślne')));

  const form = h('div', { class: 'kt-form' });
  for (const pd of tpl.params) {
    if (pd.hidden) continue;
    if (pd.showIf && !(pd.showIfValue === undefined ? !!val(pd.showIf) : val(pd.showIf) === pd.showIfValue)) continue;
    if (pd.hideIf && val(pd.hideIf)) continue;
    const id = `kt-${clipId}-${pd.key}`;
    const v = val(pd.key);
    let control;
    const textHandlers = (inp, parse = x => x) => {
      inp.addEventListener('focus', begin);
      inp.addEventListener('input', () => live(pd.key, parse(inp.value)));
      inp.addEventListener('change', commit);
      inp.addEventListener('blur', commit);
      return inp;
    };
    switch (pd.type) {
      case 'textarea':
        control = textHandlers(h('textarea', { id, class: 'kt-input', rows: Math.min(8, Math.max(2, String(v ?? '').split('\n').length + 1)), value: v ?? '' }));
        break;
      case 'number': {
        const parse = s => { let n = parseFloat(String(s).replace(',', '.')); if (!isFinite(n)) n = 0; if (pd.min != null) n = Math.max(pd.min, n); if (pd.max != null) n = Math.min(pd.max, n); return n; };
        control = textHandlers(h('input', { id, class: 'kt-input kt-num', type: 'number', value: v ?? 0, min: pd.min, max: pd.max, step: pd.step ?? 'any' }), parse);
        break;
      }
      case 'color': {
        const hex = h('input', { class: 'kt-input kt-hex', type: 'text', value: v || '#000000', maxLength: 7, spellcheck: false });
        const pick = h('input', { id, class: 'kt-color', type: 'color', value: /^#[0-9a-f]{6}$/i.test(v) ? v : '#000000' });
        pick.addEventListener('input', () => { hex.value = pick.value; live(pd.key, pick.value); });
        pick.addEventListener('change', commit);
        hex.addEventListener('change', () => { const s = hex.value.trim(); if (/^#?[0-9a-f]{6}$/i.test(s)) { const c = s.startsWith('#') ? s : '#' + s; pick.value = c; set(pd.key, c); } else hex.value = pick.value; });
        control = h('div', { class: 'kt-colorrow' }, pick, hex);
        break;
      }
      case 'select':
        control = h('select', { id, class: 'kt-input', onchange: e => set(pd.key, e.target.value) },
          (pd.options || []).map(o => { const ov = typeof o === 'object' ? o.value : o, ol = typeof o === 'object' ? o.label : o; return h('option', { value: ov, selected: ov === v }, ol); }));
        break;
      case 'bool':
        control = h('label', { class: 'kt-switch' }, h('input', { id, type: 'checkbox', checked: !!v, onchange: e => set(pd.key, e.target.checked) }), h('span', { class: 'kt-knob' }));
        break;
      case 'region': {
        // Prostokąt rysowany myszą na obrazie z parametru pd.mediaKey; zapis w % do pd.keys [x, y, w, hgt].
        const [kx, ky, kw, kh] = pd.keys;
        const url = mediaRegistry.url(val(pd.mediaKey));
        const rect = h('div', { class: 'kt-region-rect' });
        const img = h('img', { class: 'kt-region-img', src: url || '', draggable: false, alt: '' });
        const wrap = h('div', { class: 'kt-region' }, img, rect);
        const show = () => { Object.assign(rect.style, { left: val(kx) + '%', top: val(ky) + '%', width: val(kw) + '%', height: val(kh) + '%' }); };
        show();
        wrap.addEventListener('pointerdown', e => {
          e.preventDefault(); wrap.setPointerCapture(e.pointerId);
          const r = wrap.getBoundingClientRect();
          const pt = ev => [Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100)), Math.max(0, Math.min(100, (ev.clientY - r.top) / r.height * 100))];
          const [sx, sy] = pt(e);
          const rd = v => Math.round(v * 2) / 2;
          const move = ev => {
            const [x, y] = pt(ev);
            const vals = { [kx]: rd(Math.min(sx, x)), [ky]: rd(Math.min(sy, y)), [kw]: Math.max(1, rd(Math.abs(x - sx))), [kh]: Math.max(1, rd(Math.abs(y - sy))) };
            begin(); store.live(() => { const c = cur(); if (c) { c.params = c.params || {}; Object.assign(c.params, vals); } });
            Object.assign(rect.style, { left: vals[kx] + '%', top: vals[ky] + '%', width: vals[kw] + '%', height: vals[kh] + '%' });
          };
          const up = () => { wrap.removeEventListener('pointermove', move); wrap.removeEventListener('pointerup', up); commit(); };
          wrap.addEventListener('pointermove', move); wrap.addEventListener('pointerup', up);
        });
        control = url ? h('div', {}, wrap, h('div', { class: 'kt-hint' }, 'Zaznacz myszą fragment, który ma zostać zakreślony.'))
          : h('div', { class: 'kt-hint' }, 'Plik zdjęcia nie jest wczytany – wskaż go ponownie w bibliotece mediów.');
        break;
      }
      case 'font': {
        // Czcionka klipu: domyślna, systemowe i pobrane z Google Fonts + przeglądarka czcionek.
        const sel = h('select', { id, class: 'kt-input' });
        const fill = F => {
          const inst = F.installedFonts().map(f => f.family);
          const opt = (value, label) => h('option', { value, selected: (v || '') === value, style: value ? `font-family:"${value}"` : null }, label);
          const groups = [opt('', 'Domyślna (Inter)')];
          if (v && !inst.includes(v) && !F.SYSTEM_FONTS.includes(v)) groups.push(opt(v, `${v} (brak na tym komputerze)`));
          if (inst.length) groups.push(h('optgroup', { label: 'Pobrane z Google Fonts' }, inst.map(f => opt(f, f))));
          groups.push(h('optgroup', { label: 'Systemowe' }, F.SYSTEM_FONTS.map(f => opt(f, f))));
          groups.push(h('option', { value: '__more' }, '＋ Więcej czcionek (Google Fonts)…'));
          sel.replaceChildren(...groups);
        };
        import('../fonts/fonts.js').then(F => { F.initFonts().then(() => fill(F)); fill(F); });
        sel.addEventListener('change', async () => {
          if (sel.value !== '__more') { set(pd.key, sel.value); return; }
          sel.value = v || '';
          const B = await import('../fonts/browser.js');
          B.openFontBrowser({ onPick: fam => set(pd.key, fam) });
        });
        control = h('div', { class: 'kt-fontrow' }, sel,
          h('button', { class: 'kt-btn', type: 'button', title: 'Przeglądaj i pobieraj czcionki z Google Fonts', onclick: async () => { const B = await import('../fonts/browser.js'); B.openFontBrowser({ onPick: fam => set(pd.key, fam) }); } }, 'Czcionki…'));
        break;
      }
      case 'place': {
        // Miejsce na mapie: podpowiedzi z wbudowanej bazy miejscowości (offline) + podgląd współrzędnych.
        const listId = id + '-list';
        const list = h('datalist', { id: listId });
        const inp = textHandlers(h('input', { id, class: 'kt-input', type: 'text', value: v ?? '', autocomplete: 'off' }));
        inp.setAttribute('list', listId);
        const info = h('div', { class: 'kt-hint' });
        const online = h('div', { class: 'kt-online', hidden: true });
        const onBtn = h('button', { class: 'kt-btn', type: 'button', hidden: true, title: 'Szukaj w OpenStreetMap (wymaga internetu)' }, 'Szukaj w internecie');
        control = h('div', {}, inp, list, info, onBtn, online);
        import('../map/geo.js').then(G => {
          const show = () => {
            const r = G.resolvePlace(inp.value);
            info.textContent = !inp.value.trim() ? 'Wpisz miasto, państwo albo współrzędne (np. 50.06, 19.94).'
              : r ? `${r.lat.toFixed(2).replace('.', ',')}°, ${r.lon.toFixed(2).replace('.', ',')}°${r.country ? ' · ' + r.country : ''}${r.approx ? ' · środek państwa' : ''}`
              : (G.geoReady() ? 'Nie znaleziono – spróbuj nazwy oryginalnej (np. „Lisboa”) albo wpisz współrzędne.' : 'Wczytywanie bazy miejsc…');
          };
          const suggest = () => { list.replaceChildren(...G.suggestPlaces(inp.value).map(o => h('option', { value: o.value }, o.label))); show(); online.hidden = true; };
          const show0 = show;
          const showAll = () => { show0(); onBtn.hidden = !(inp.value.trim() && G.geoReady() && !G.resolvePlace(inp.value)); };
          inp.addEventListener('input', showAll);
          onBtn.addEventListener('click', async () => {
            onBtn.disabled = true; onBtn.textContent = 'Szukanie…';
            try {
              const res = await G.searchOnline(G.placeLabel(inp.value));
              online.hidden = false;
              online.replaceChildren(...(res.length ? res.map(o => h('button', { class: 'kt-online-item', type: 'button', onclick: () => { inp.value = o.value; set(pd.key, o.value); } }, o.label))
                : [h('div', { class: 'kt-hint' }, 'Nic nie znaleziono.')]), h('div', { class: 'kt-hint' }, 'Wyniki: © współtwórcy OpenStreetMap (Nominatim)'));
            } catch (e) { online.hidden = false; online.replaceChildren(h('div', { class: 'kt-hint' }, 'Wyszukiwanie niedostępne (brak internetu?) – wpisz współrzędne, np. 47.56, 13.65.')); }
            onBtn.disabled = false; onBtn.textContent = 'Szukaj w internecie';
          });
          inp.addEventListener('input', suggest);
          G.loadGeo().then(showAll, () => { info.textContent = 'Nie udało się wczytać bazy miejsc.'; });
          showAll();
        });
        break;
      }
      case 'media': {
        const items = mediaOptions();
        control = h('select', { id, class: 'kt-input', onchange: e => set(pd.key, e.target.value) },
          h('option', { value: '', selected: !v }, items.length ? '— brak (grafika zastępcza) —' : '— zaimportuj obraz lub wideo —'),
          items.map(m => h('option', { value: m.id, selected: m.id === v }, `${m.name} (${m.kind === 'video' ? 'wideo' : 'obraz'})`)));
        break;
      }
      default:
        control = textHandlers(h('input', { id, class: 'kt-input', type: 'text', value: v ?? '' }));
    }
    const row = h('div', { class: 'kt-row' + (pd.type === 'bool' ? ' kt-row-inline' : '') }, h('label', { class: 'kt-label', htmlFor: id }, pd.label), control);
    form.append(row);
  }
  el.append(form);
  const c = cur();
  if (c && Math.abs(c.duration - tpl.defaultDuration) > 0.01) {
    el.append(h('button', { class: 'kt-btn kt-wide', type: 'button', onclick: () => store.update(() => { const k = cur(); if (k) k.duration = tpl.defaultDuration; }, 'template-duration') }, `Ustaw długość domyślną (${tpl.defaultDuration} s)`));
  }
}

export { TEMPLATES, templateDefaults };
