// Proxy – elementy interfejsu: plakietka „P” i postęp na karcie medium, pozycje menu, przełącznik w transporcie,
// znacznik na podglądzie, propozycja utworzenia proxy po imporcie ciężkiego pliku.
import { bus } from '../core/bus.js';
import { store } from '../core/store.js';
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { contextMenu, toast } from '../ui/widgets.js';
import {
  initProxies, proxySettings, PROXY_SIZES, hasProxy, proxyInfo, proxyJob, createProxy, cancelProxy, removeProxy,
  setProxyEnabled, anyProxyInUse, heavyMediaWithoutProxy,
} from './proxy.js';

const fmtMB = b => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.max(0.1, b / 1e6).toFixed(1)} MB`).replace('.', ',');

export function initProxyUI() {
  ensureCss();
  initProxies({ suggest });
  bus.on('proxy:changed', ({ mediaId, status, message }) => {
    const m = mediaId && store.project.media.find(x => x.id === mediaId);
    if (!m) return;
    if (status === 'done') toast(`Proxy gotowe: ${m.name}`, { kind: 'ok' });
    else if (status === 'error') toast(`Nie udało się utworzyć proxy dla „${m.name}”: ${message}`, { kind: 'error', ms: 6000 });
  });
}
function ensureCss() {
  if (document.querySelector('link[data-proxy-css]')) return;
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../css/proxy.css', import.meta.url).href, 'data-proxy-css': '' }));
}

// ───────────── karta medium ─────────────
/** Dokleja do miniatury plakietkę „P” albo pasek postępu tworzenia proxy (aktualizowane na żywo). */
export function decorateMediaThumb(m, thumb) {
  if (m.kind !== 'video') return;
  const box = h('div.px-decor');
  thumb.append(box);
  const draw = () => {
    if (!box.isConnected && box.dataset.mounted) return off();
    box.dataset.mounted = '1';
    const j = proxyJob(m.id);
    if (j) {
      const pct = Math.round((j.progress || 0) * 100);
      box.replaceChildren(h('div.px-job', { title: j.status === 'queued' ? 'Proxy w kolejce' : `Tworzenie proxy… ${pct}%` },
        h('span.px-job-label', j.status === 'queued' ? 'W kolejce' : `Proxy ${pct}%`),
        h('button.px-job-x', { type: 'button', title: 'Anuluj tworzenie proxy', on: { click: e => { e.stopPropagation(); cancelProxy(m.id); } } }, icon('close', 11)),
        h('div.px-job-bar', h('i', { style: { width: pct + '%' } }))));
      return;
    }
    const info = proxyInfo(m.id);
    box.replaceChildren(info ? h('span.px-badge', {
      class: proxySettings.enabled ? 'on' : 'off',
      title: `Proxy ${info.width}×${info.height} (${fmtMB(info.file.size)})${proxySettings.enabled ? ' – podgląd używa lżejszej kopii' : ' – proxy wyłączone, podgląd z oryginału'}`,
    }, 'P') : '');
  };
  const off = bus.on('proxy:changed', ({ mediaId }) => { if (!mediaId || mediaId === m.id) draw(); }) || (() => {});
  draw();
}

/** Pozycje menu kontekstowego medium. */
export function proxyMenuItems(m, missing) {
  if (m.kind !== 'video') return [];
  const j = proxyJob(m.id);
  if (j) return [{ label: 'Anuluj tworzenie proxy', icon: 'close', onClick: () => cancelProxy(m.id) }];
  if (hasProxy(m.id)) return [
    { label: 'Utwórz proxy ponownie', icon: 'bolt', disabled: missing, onClick: async () => { await removeProxy(m.id); createProxy(m.id); } },
    { label: 'Usuń proxy', icon: 'trash', onClick: () => removeProxy(m.id) },
  ];
  return [{ label: `Utwórz proxy (${proxySettings.size}p)`, icon: 'bolt', disabled: missing, onClick: () => createProxy(m.id) }];
}

/** Przycisk „Proxy” w pasku narzędzi biblioteki mediów (menu: masowe tworzenie, rozmiar, automat). */
export function proxyToolbarButton() {
  const b = h('button.k-btn.k-btn-ghost.k-btn-sm.px-tool', { type: 'button', title: 'Proxy – lżejsze kopie ciężkich plików do płynnego montażu', 'aria-label': 'Proxy' }, icon('bolt', 15));
  b.addEventListener('click', async () => {
    const r = b.getBoundingClientRect();
    const heavy = await heavyMediaWithoutProxy();
    const withProxy = store.project.media.filter(m => hasProxy(m.id));
    contextMenu(r.left, r.bottom + 4, [
      { label: heavy.length ? `Utwórz proxy dla ciężkich plików (${heavy.length})` : 'Brak ciężkich plików bez proxy', icon: 'bolt', disabled: !heavy.length,
        onClick: () => { heavy.forEach(m => createProxy(m.id)); toast(`Dodano do kolejki proxy: ${heavy.length}`); } },
      { label: withProxy.length ? `Usuń wszystkie proxy projektu (${withProxy.length})` : 'Projekt nie ma proxy', icon: 'trash', disabled: !withProxy.length,
        onClick: () => withProxy.forEach(m => removeProxy(m.id)) },
      '-',
      ...PROXY_SIZES.map(s => ({ label: `Rozmiar proxy: ${s}p`, icon: proxySettings.size === s ? 'check' : null, onClick: () => { proxySettings.size = s; } })),
      '-',
      { label: 'Automatycznie dla ciężkich plików (≥1440p, HEVC, >1 GB)', icon: proxySettings.auto ? 'check' : null, onClick: () => { proxySettings.auto = !proxySettings.auto; toast(proxySettings.auto ? 'Proxy będą tworzone automatycznie po imporcie' : 'Automatyczne proxy wyłączone'); } },
      { label: 'Podgląd z proxy', icon: proxySettings.enabled ? 'check' : null, onClick: () => setProxyEnabled(!proxySettings.enabled) },
    ]);
  });
  return b;
}

// ───────────── transport + podgląd ─────────────
/** Przełącznik „Proxy” obok przycisków transportu. */
export function proxyToggle() {
  const b = h('button.px-toggle', { type: 'button' }, h('i.px-dot'), 'Proxy');
  const upd = () => {
    const on = proxySettings.enabled, used = anyProxyInUse();
    b.classList.toggle('on', on); b.classList.toggle('active', used);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? (used ? 'Podgląd z proxy (lżejsze kopie). Eksport zawsze z oryginałów. Kliknij, aby wyłączyć.' : 'Proxy włączone – żaden plik projektu nie ma jeszcze proxy') : 'Proxy wyłączone – podgląd z oryginałów. Kliknij, aby włączyć.';
  };
  b.addEventListener('click', async () => { await setProxyEnabled(!proxySettings.enabled); toast(proxySettings.enabled ? 'Podgląd z proxy' : 'Podgląd z oryginałów (pełna jakość)'); });
  bus.on('proxy:changed', upd); bus.on('project:changed', upd);
  upd();
  return b;
}

/** Znacznik w rogu podglądu, gdy obraz pochodzi z proxy. */
export function proxyViewerBadge() {
  const el = h('span.px-viewer', { hidden: true, title: 'Podgląd z lżejszych kopii (proxy). Eksport zawsze z oryginałów.' }, 'PROXY');
  const upd = () => { el.hidden = !anyProxyInUse(); };
  bus.on('proxy:changed', upd); bus.on('project:changed', upd);
  upd();
  return el;
}

// ───────────── propozycja po imporcie ─────────────
let host = null;
function suggest(m, why) {
  if (!host) { host = h('div.px-suggest-host'); document.body.append(host); }
  if (host.querySelector(`[data-id="${m.id}"]`)) return;
  const card = h('div.px-suggest', { 'data-id': m.id },
    h('div.px-suggest-ic', icon('bolt', 16)),
    h('div.px-suggest-txt', h('strong', 'Ciężki plik'), h('span', `„${m.name}” (${why}) może przycinać podgląd. Utworzyć lżejszą kopię (proxy ${proxySettings.size}p)? Eksport i tak użyje oryginału.`)),
    h('div.px-suggest-act',
      h('button.k-btn.k-btn-primary.k-btn-sm', { type: 'button', on: { click: () => { createProxy(m.id); close(); } } }, 'Utwórz proxy'),
      h('button.k-btn.k-btn-ghost.k-btn-sm', { type: 'button', on: { click: () => { proxySettings.auto = true; createProxy(m.id); close(); toast('Kolejne ciężkie pliki dostaną proxy automatycznie'); } } }, 'Zawsze'),
      h('button.k-btn.k-btn-ghost.k-btn-sm', { type: 'button', on: { click: () => close() } }, 'Nie teraz')));
  const close = () => { card.classList.add('out'); setTimeout(() => card.remove(), 200); };
  host.append(card);
  setTimeout(close, 20000);
}
