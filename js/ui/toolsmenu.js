// Kadr – menu „Narzędzia” (pasek górny): układy ekranu, czcionki, YouTube, cache renderu, wtyczki.
// Do tego pasek cache renderu na linijce osi czasu i ładowanie wtyczek na starcie.
import { h } from './util.js';
import { button, contextMenu, modal, toggle, select, toast } from './widgets.js';
import { bus } from '../core/bus.js';
import { addTimelineOverlay, timeline } from './timeline.js';

const fmtS = s => s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${s.toFixed(1).replace('.', ',')} s`;

export function toolsButton() {
  const b = button('Narzędzia', e => openToolsMenu(e.currentTarget), { variant: 'ghost', icon: 'bolt', title: 'Układ ekranu, czcionki, YouTube, cache renderu, wtyczki' });
  return b;
}

async function openToolsMenu(anchor) {
  const r = anchor.getBoundingClientRect();
  const P = await import('../plugins/plugins.js');
  const rc = await import('../engine/rcache.js');
  const st = rc.state();
  const pluginItems = P.pluginMenuItems().map(it => ({ label: it.label, icon: it.icon, onClick: () => { try { it.run(); } catch (e) { console.error(e); toast('Błąd wtyczki: ' + e.message, { kind: 'error' }); } } }));
  contextMenu(r.left, r.bottom + 4, [
    { label: 'Podzielony ekran / obraz w obrazie…', icon: 'grid', onClick: () => import('./layouts.js').then(m => m.openLayoutDialog()) },
    { label: 'Czcionki Google Fonts…', icon: 'template', onClick: () => import('../fonts/browser.js').then(m => m.openFontBrowser()) },
    { label: 'Wyślij na YouTube…', icon: 'export', onClick: () => import('../youtube/dialog.js').then(m => m.openYouTubeDialog()) },
    { label: `Cache renderu… ${st.enabled ? (st.heavySeconds ? `(${Math.round(st.readySeconds / Math.max(0.01, st.heavySeconds) * 100)}% gotowe)` : '(włączony)') : '(wyłączony)'}`, icon: 'cpu', onClick: openRenderCacheDialog },
    '-',
    { label: 'Wtyczki…', icon: 'sparkles', onClick: () => import('../plugins/manager.js').then(m => m.openPluginManager()) },
    ...pluginItems,
  ]);
}

export async function openRenderCacheDialog() {
  const rc = await import('../engine/rcache.js');
  const s = rc.getSettings();
  const info = h('div.krc-info');
  const draw = () => {
    const st = rc.state();
    info.replaceChildren(
      h('div.krc-stat', h('b', fmtS(st.heavySeconds)), h('span', 'ciężkich fragmentów na osi')),
      h('div.krc-stat', h('b', fmtS(st.readySeconds)), h('span', 'gotowe do płynnego podglądu')),
      h('div.krc-stat', h('b', `${st.mb} / ${st.budgetMb} MB`), h('span', st.full ? 'pamięć pełna' : 'zajęta pamięć')));
  };
  draw();
  const off = bus.on('rcache:state', draw);
  const m = modal({
    title: 'Cache renderu', width: 520,
    body: h('div.krc',
      h('p.krc-p', 'Fragmenty z kilkoma warstwami, efektami, szablonami lub przejściami Kadr renderuje w tle, gdy nic nie robisz. Przy odtwarzaniu pokazuje gotowe klatki – podgląd nie gubi klatek. Na linijce osi czasu: pomarańczowy pasek = ciężki fragment do policzenia, zielony = gotowy. Zmiana klipu przelicza tylko jego fragment. Eksport zawsze renderuje od nowa w pełnej jakości.'),
      info,
      toggle({ label: 'Renderuj ciężkie fragmenty w tle', value: s.enabled, onChange: v => { rc.setRenderCache({ enabled: v }); draw(); } }),
      select({ label: 'Jakość klatek w pamięci', options: rc.QUALITY, value: s.size, onChange: v => { rc.setRenderCache({ size: +v }); draw(); } }),
      select({ label: 'Limit pamięci', options: rc.BUDGETS.map(v => ({ value: v, label: v >= 1024 ? `${v / 1024} GB` : `${v} MB` })), value: s.mb, onChange: v => { rc.setRenderCache({ mb: +v }); draw(); } })),
    actions: [{ label: 'Wyczyść cache', variant: 'ghost', onClick: () => { rc.clearRenderCache(); draw(); return false; } }, { label: 'Zamknij', variant: 'ghost' }],
    onClose: () => off(),
  });
  return m;
}

export function initToolsMenu() {
  // pasek cache renderu na linijce
  let cov = [];
  import('../engine/rcache.js').then(rc => {
    const upd = () => { cov = rc.coverage(); timeline.redraw(); };
    bus.on('rcache:state', upd); upd();
  });
  addTimelineOverlay((ctx, { t2x, w, rulerH }) => {
    for (const c of cov) {
      const x0 = Math.max(0, t2x(c.from)), x1 = Math.min(w, t2x(c.to));
      if (x1 <= x0) continue;
      ctx.fillStyle = c.ready ? 'rgba(62,199,184,.95)' : 'rgba(255,122,69,.85)';
      ctx.fillRect(x0, rulerH - 3, Math.max(1, x1 - x0), 3);
    }
  });
  // wtyczki – po zbudowaniu interfejsu (rejestrują efekty, szablony i pozycje menu)
  import('../plugins/plugins.js').then(m => m.initPlugins()).catch(e => console.warn('[wtyczki]', e));
}
