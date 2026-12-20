// Kadr – okno „Wtyczki”: lista zainstalowanych, włącz/wyłącz, instalacja z pliku lub adresu, przykład do pobrania.
import { h } from '../ui/util.js';
import { modal, button, toast, confirmDialog, promptDialog } from '../ui/widgets.js';
import { bus } from '../core/bus.js';
import { listPlugins, installPlugin, setPluginEnabled, removePlugin, pluginCode, initPlugins, API_VERSION } from './plugins.js';

const EXAMPLE_URL = new URL('../../plugins/przyklad-wtyczki.js', import.meta.url);

async function confirmInstall(name) {
  return confirmDialog('Zainstalować wtyczkę?',
    `„${name}” to kod JavaScript, który będzie działał w Kadrze z pełnym dostępem do Twoich projektów i plików w Kadrze. Instaluj tylko wtyczki od osób, którym ufasz.`,
    'Zainstaluj');
}

export async function openPluginManager() {
  await initPlugins();
  const listEl = h('div.kp-list');
  const draw = () => {
    const ps = listPlugins();
    listEl.replaceChildren();
    if (!ps.length) { listEl.append(h('div.kp-empty', h('strong', 'Brak wtyczek'), h('p', 'Wtyczki dodają nowe efekty, przejścia, looki, szablony i narzędzia. Zacznij od przykładowej wtyczki poniżej albo wczytaj plik .js od autora wtyczki.'))); return; }
    for (const p of ps) {
      const sw = h('label.k-toggle', h('input', { type: 'checkbox', checked: p.enabled, on: { change: async e => { await setPluginEnabled(p.id, e.target.checked); draw(); } } }), h('span.k-toggle-track', h('span.k-toggle-knob')));
      listEl.append(h('div.kp-row', { class: p.error ? 'kp-err' : null },
        sw,
        h('div.kp-meta',
          h('div.kp-name', p.name, h('span.kp-ver', 'v' + p.version), p.author && h('span.kp-author', '· ' + p.author)),
          p.description && h('div.kp-desc', p.description),
          p.error ? h('div.kp-error', 'Błąd: ' + p.error) : !p.enabled ? h('div.kp-state', 'Wyłączona') : null),
        h('div.kp-actions',
          button('', async () => { const code = await pluginCode(p.id); const a = h('a', { href: URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), download: p.id + '.js' }); a.click(); }, { variant: 'ghost', icon: 'save', small: true, title: 'Zapisz plik wtyczki (np. żeby komuś wysłać)' }),
          button('', async () => { if (await confirmDialog('Usunąć wtyczkę?', `„${p.name}” zostanie usunięta. Klipy, które używają jej efektów lub szablonów, zostaną bez nich (wrócą po ponownej instalacji).`, 'Usuń', { danger: true })) { await removePlugin(p.id); draw(); } }, { variant: 'ghost', icon: 'trash', small: true, title: 'Usuń' }))));
    }
  };
  const install = async (code, source) => {
    try {
      const name = (/name\s*:\s*['"]([^'"]{1,60})['"]/.exec(code) || [])[1] || 'wtyczka';
      if (!(await confirmInstall(name))) return;
      const r = await installPlugin(code, { source });
      if (r.error) toast(`Wtyczka „${r.name}” zainstalowana, ale zgłosiła błąd: ${r.error}`, { kind: 'error', ms: 6000 });
      else toast(`${r.updated ? 'Zaktualizowano' : 'Zainstalowano'} wtyczkę „${r.name}”`, { kind: 'ok' });
      draw();
    } catch (e) { console.error(e); toast('Nie udało się zainstalować: ' + (e.message || e), { kind: 'error', ms: 6000 }); }
  };
  const fileIn = h('input', { type: 'file', accept: '.js,.mjs,text/javascript', hidden: true, on: { change: async e => { const f = e.target.files[0]; e.target.value = ''; if (f) install(await f.text(), 'plik: ' + f.name); } } });
  const fromUrl = async () => {
    const u = await promptDialog('Wtyczka z adresu', 'Adres pliku .js (np. surowy plik z GitHuba)', 'https://');
    if (!u || !/^https:\/\//.test(u)) return;
    try { const r = await fetch(u.trim(), { mode: 'cors', credentials: 'omit' }); if (!r.ok) throw new Error('HTTP ' + r.status); install(await r.text(), u.trim()); }
    catch (e) { toast('Nie udało się pobrać: ' + e.message, { kind: 'error' }); }
  };
  const example = async () => { try { install(await (await fetch(EXAMPLE_URL)).text(), 'przykład Kadru'); } catch (e) { toast('Brak pliku przykładu', { kind: 'error' }); } };
  const downloadExample = async () => { const t = await (await fetch(EXAMPLE_URL)).text(); const a = h('a', { href: URL.createObjectURL(new Blob([t], { type: 'text/javascript' })), download: 'moja-wtyczka.js' }); a.click(); };

  const body = h('div.kp',
    h('div.kp-top',
      button('Wczytaj wtyczkę (.js)…', () => fileIn.click(), { variant: 'primary', icon: 'import' }),
      button('Z adresu…', fromUrl, { icon: 'link' }),
      button('Zainstaluj przykład', example, { icon: 'sparkles', title: 'Przykładowa wtyczka: 2 efekty, przejście, look, szablon i narzędzie' }),
      fileIn),
    listEl,
    h('div.kp-dev',
      h('strong', 'Chcesz napisać własną? '),
      'Wtyczka to jeden plik JS: ', h('code', 'export const meta = {…}; export default function (kadr) { kadr.registerEffect({…}); }'),
      `. Dostępne: registerEffect, registerTransition, registerLook, registerTemplate, addMenuItem, store, bus, renderAt, ui, settings (API ${API_VERSION}). `,
      h('a', { href: '#', on: { click: e => { e.preventDefault(); downloadExample(); } } }, 'Pobierz przykład z komentarzami'), ' – opis w docs/WTYCZKI.md.'),
    h('p.kp-warn', 'Wtyczki działają z pełnym dostępem do Kadru. Instaluj tylko od zaufanych osób. Jeśli wtyczka zablokuje start, Kadr następnym razem uruchomi się bez niej.'));
  const m = modal({ title: 'Wtyczki', body, width: 680, actions: [{ label: 'Zamknij', variant: 'ghost' }] });
  m.el.classList.add('kp-modal');
  const off = bus.on('plugins:changed', draw);
  new MutationObserver((_, o) => { if (!m.el.isConnected) { off(); o.disconnect(); } }).observe(document.getElementById('modal-root') || document.body, { childList: true, subtree: true });
  draw();
  return m;
}
