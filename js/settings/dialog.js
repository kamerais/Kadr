// Okno „Ustawienia” (aplikacji, nie projektu): Wygląd, Język, Renderowanie, Aktualizacje, Presety, Samouczek.
import { bus } from '../core/bus.js';
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { modal, button, toggle, toast, color as colorField, confirmDialog } from '../ui/widgets.js';
import { prefs, setPrefs, currentLang, isDesktop } from './prefs.js';
import { THEMES, CUSTOM_PRESETS } from './theme.js';
import { LANGS } from '../i18n/i18n.js';
import { ENCODER_MODES, detectGpu, encoderMode } from './encoder.js';
import { presetKinds, buildBundle, readBundle, applyBundle } from './bundle.js';
import { startTour } from './tutorial.js';
import { updater } from './updates.js';

const SECTIONS = [
  { id: 'look', label: 'Wygląd', icon: 'color' },
  { id: 'lang', label: 'Język', icon: 'captions' },
  { id: 'render', label: 'Renderowanie', icon: 'cpu' },
  { id: 'updates', label: 'Aktualizacje', icon: 'import' },
  { id: 'presets', label: 'Presety', icon: 'folder' },
  { id: 'help', label: 'Samouczek', icon: 'info' },
];

let lastSection = 'look';

export function openAppSettings(section) {
  const body = h('div.kset-body');
  const nav = h('nav.kset-nav', SECTIONS.map(s => h('button', { type: 'button', dataset: { id: s.id }, on: { click: () => show(s.id) } }, icon(s.icon, 16), s.label)));
  const off = [];
  const dlg = modal({ title: 'Ustawienia', width: 820, body: h('div.kset', nav, body), onClose: () => off.forEach(f => f()) });
  function show(id) {
    lastSection = id;
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.id === id));
    body.replaceChildren(...RENDER[id]({ rerender: () => show(id), close: dlg.close, off }));
    body.scrollTop = 0;
  }
  show(section || lastSection);
  return dlg;
}

// ---------------- Wygląd ----------------
function swatch(sw) {
  return h('span.kset-sw', { style: `background:${sw.bg};--sw-accent:${sw.accent}` },
    h('i.a', { style: { background: sw.top } }), h('i.b', { style: { background: sw.panel } }), h('i.c'), h('i.d', { style: { background: sw.panel } }));
}
function lookSection({ rerender }) {
  const c = prefs.custom;
  const cards = THEMES.map(t => {
    const sw = t.sw || { bg: c.bg, panel: c.bg, top: c.bg, accent: c.accent };
    const b = h('button.kset-card', { type: 'button', class: prefs.theme === t.id ? 'on' : null, on: { click: () => { setPrefs({ theme: t.id }); rerender(); } } }, swatch(sw), t.label);
    return b;
  });
  const out = [h('h3', 'Motyw'), h('p.kset-hint', 'Wygląd całej aplikacji. Podgląd wideo zawsze pokazuje prawdziwe kolory filmu.'), h('div.kset-cards', cards)];
  if (prefs.theme === 'custom') {
    const set = patch => setPrefs({ custom: { ...prefs.custom, ...patch } });
    const presetBtns = CUSTOM_PRESETS.map(p => h('button.chip', { type: 'button', title: p.base === 'light' ? 'Jasna baza' : 'Ciemna baza', on: { click: () => { const { label, ...rest } = p; set(rest); rerender(); } } },
      h('span', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', marginRight: '6px', background: p.accent, boxShadow: `0 0 0 3px ${p.bg}` } }), p.label));
    const field = (label, key) => colorField({ label, value: c[key], onInput: v => set({ [key]: v }), onCommit: v => set({ [key]: v }) });
    out.push(
      h('h3', 'Własne kolory'),
      h('p.kset-hint', 'Zacznij od gotowego zestawu i zmień, co chcesz. Odcienie paneli i obramowań liczą się same z koloru tła.'),
      h('div.kset-row', { style: { gap: '6px' } }, presetBtns),
      h('div.kset-colors',
        field('Tło', 'bg'), field('Tekst', 'text'), field('Akcent główny', 'accent'),
        field('Akcent: dźwięk / sukces', 'accent2'), field('Akcent: szablony / AI', 'accent3')),
      h('div.kset-row', button('Przywróć domyślne kolory', () => { const { label, ...rest } = CUSTOM_PRESETS[0]; set(rest); rerender(); }, { variant: 'ghost', icon: 'reset', small: true })));
  }
  return out;
}

// ---------------- Język ----------------
function langSection({ rerender }) {
  const cur = currentLang();
  const auto = !prefs.lang;
  return [
    h('h3', 'Język interfejsu'),
    h('div.kset-langs', LANGS.map(l => h('button.kset-lang', { type: 'button', class: cur === l.id && !auto ? 'on' : null, on: { click: () => { setPrefs({ lang: l.id }); rerender(); } } }, h('b', l.id.toUpperCase()), l.label))),
    h('div.kset-check', h('label', h('input', { type: 'checkbox', checked: auto, on: { change: e => { setPrefs({ lang: e.target.checked ? null : cur }); rerender(); } } }), 'Jak w systemie', h('small', `(teraz: ${LANGS.find(l => l.id === cur)?.label || cur})`))),
    h('p.kset-hint', 'Zmiana działa od razu. Tłumaczenia są w plikach js/i18n/ – nowy język to jeden plik słownika (opis w docs/TLUMACZENIA.md).'),
  ];
}

// ---------------- Renderowanie ----------------
function renderSection({ rerender }) {
  const mode = encoderMode();
  const gpuBox = h('div.kset-box', 'Sprawdzam kartę graficzną…');
  const supBox = h('div.kset-box', 'Sprawdzam kodery…');
  detectGpu().then(g => {
    gpuBox.replaceChildren(...[
      h('strong', g.vendor === 'software' ? 'Brak sprzętowej karty graficznej' : `${g.label}${g.renderer ? ' · ' + g.renderer : ''}`),
      h('br'),
      g.encoder ? `Sprzętowy koder wideo tej karty: ${g.encoder}.` : 'Ta karta nie ma rozpoznanego kodera wideo – eksport pójdzie na procesorze.',
      g.devices?.length > 1 ? h('div', { style: { marginTop: '6px', color: 'var(--text-2)' } }, 'Wykryte karty: ' + g.devices.map(d => `${d.vendor.toUpperCase()}${d.active ? ' (aktywna)' : ''}`).join(', ')) : null].filter(Boolean));
  });
  import('../export/exporter.js').then(async ({ rawCodecSupport }) => {
    const { CODECS } = await import('../export/presets.js');
    const rows = await Promise.all(CODECS.map(async c => [c, await rawCodecSupport(c.id, 1920, 1080, 30, 10_000_000)]));
    supBox.replaceChildren(h('strong', 'Kodery w 1080p na tym komputerze'), h('br'),
      ...rows.flatMap(([c, s], i) => [i ? ' · ' : '', `${c.short}: `, h('span', { style: { color: s.hardware ? 'var(--accent-2)' : s.software ? 'var(--text-0)' : 'var(--text-2)' } },
        s.hardware && s.software ? 'karta i procesor' : s.hardware ? 'karta graficzna' : s.software ? 'procesor' : 'brak')]));
  }).catch(() => supBox.replaceChildren('Nie udało się sprawdzić koderów.'));
  const opts = ENCODER_MODES.map(m => h('label.kset-opt', { class: m.id === mode ? 'on' : null },
    h('input', { type: 'radio', name: 'kset-enc', checked: m.id === mode, on: { change: () => { setPrefs({ encoder: m.id }); rerender(); } } }),
    h('strong', m.label), h('span', m.hint)));
  const out = [h('h3', 'Kodowanie wideo przy eksporcie'), h('div.kset-opts', opts), gpuBox, supBox];
  if (isDesktop()) {
    const t = toggle({ label: 'Tryb zgodności: wyłącz akcelerację karty graficznej (po ponownym uruchomieniu)', value: false, onChange: async v => {
      await window.kadrDesktop?.setGpuDisabled?.(v);
      if (await confirmDialog('Uruchomić ponownie?', 'Zmiana zadziała po ponownym uruchomieniu Kadr. Projekt zapisuje się sam.', 'Uruchom ponownie')) window.kadrDesktop?.relaunch?.();
    } });
    window.kadrDesktop?.getGpuDisabled?.().then(v => t.setValue(!!v));
    out.push(h('h3', 'Podgląd i efekty'), t,
      h('p.kset-hint', 'Gdy obraz miga, aplikacja się zawiesza albo sterowniki karty są stare – włącz tryb zgodności. Wszystko (podgląd, efekty, eksport) liczy wtedy procesor: działa wszędzie, ale wolniej.'));
  } else {
    out.push(h('p.kset-hint', 'Podgląd i efekty liczy karta graficzna (WebGL2). Bez karty przeglądarka przełącza się na renderowanie programowe sama.'));
  }
  return out;
}

// ---------------- Aktualizacje ----------------
function updatesSection({ rerender, off }) {
  if (!isDesktop()) return [h('h3', 'Aktualizacje'), h('p.kset-hint', 'W wersji przeglądarkowej zawsze działa kod z folderu, z którego uruchamiasz Kadr (start.bat / Kadr.cmd pobiera najnowszy przez git pull). Automatyczne aktualizacje są w wersji instalowanej.')];
  const status = h('div.kset-box', 'Wersja: …');
  const paint = s => {
    const lines = [h('strong', `Zainstalowana wersja: ${s.current || '?'}`), h('br')];
    if (s.state === 'checking') lines.push('Sprawdzam…');
    else if (s.state === 'none') lines.push('Masz najnowszą wersję.');
    else if (s.state === 'error') lines.push(h('span', { style: { color: 'var(--danger)' } }, s.error || 'Nie udało się sprawdzić aktualizacji.'));
    else if (s.state === 'available') lines.push(`Dostępna wersja ${s.version}.`);
    else if (s.state === 'downloading') lines.push(`Pobieranie wersji ${s.version}… ${Math.round((s.progress || 0) * 100)}%`);
    else if (s.state === 'ready') lines.push(`Wersja ${s.version} pobrana – zainstaluje się przy następnym uruchomieniu.`);
    else if (s.state === 'dev') lines.push('Uruchomiono ze źródeł (npm start / Kadr.cmd) – aktualizacje przez git pull.');
    if (s.lastCheck) lines.push(h('div', { style: { color: 'var(--text-2)', marginTop: '4px' } }, `Ostatnio sprawdzono: ${new Date(s.lastCheck).toLocaleString()}`));
    status.replaceChildren(...lines);
    status.classList.toggle('ok', s.state === 'none' || s.state === 'ready');
  };
  off.push(updater.subscribe(paint));
  return [
    h('h3', 'Aktualizacje'), status,
    toggle({ label: 'Sprawdzaj aktualizacje przy starcie', value: prefs.updates, onChange: v => setPrefs({ updates: v }) }),
    h('div.kset-row', button('Sprawdź teraz', () => updater.check({ manual: true }), { icon: 'reset' }),
      button('Lista zmian w wydaniach', () => updater.openReleases(), { variant: 'ghost', icon: 'open' })),
    h('p.kset-hint', 'Kadr pyta GitHub o najnowsze wydanie. Nowa wersja pobiera się w tle i instaluje przy następnym uruchomieniu (na Macu otwiera się plik .dmg do przeciągnięcia do Aplikacji). Nic nie jest wysyłane poza zapytaniem o wersję.'),
  ];
}

// ---------------- Presety ----------------
function presetsSection() {
  const list = h('div.kset-check', 'Wczytuję…');
  let kinds = [];
  presetKinds().then(k => { kinds = k; list.replaceChildren(...k.map(x => h('label', h('input', { type: 'checkbox', checked: true, value: x.id }), x.label))); });
  const exportB = button('Zapisz presety do pliku…', async () => {
    const ids = [...list.querySelectorAll('input:checked')].map(i => i.value);
    if (!ids.length) return toast('Zaznacz, co zapisać', { kind: 'warn' });
    const blob = await buildBundle(ids);
    await saveFile(blob, `Kadr-presety-${new Date().toISOString().slice(0, 10)}.kadrpreset`);
  }, { variant: 'primary', icon: 'save' });
  const importB = button('Wczytaj presety z pliku…', () => pickFile('.kadrpreset,.json', importFlow), { icon: 'open' });
  return [
    h('h3', 'Eksport i import presetów'),
    h('p.kset-hint', 'Przenieś swoje ustawienia na inny komputer albo podziel się nimi: motyw i kolory, układ paneli, ustawienia modułów oraz zapisane presety (np. LUT-y, szablony, skróty). Klucze API nigdy nie trafiają do pliku. Projekty i media zostają – do nich służy „Zapisz projekt”.'),
    list, h('div.kset-row', exportB, importB),
  ];
}
async function importFlow(file) {
  let bundle;
  try { bundle = await readBundle(file); } catch (e) { return toast(e.message, { kind: 'error' }); }
  const ids = Object.keys(bundle.parts);
  if (!ids.length) return toast('Plik nie zawiera presetów', { kind: 'warn' });
  const checks = h('div.kset-check', ids.map(id => h('label', h('input', { type: 'checkbox', checked: true, value: id }), bundle.parts[id].label || id)));
  modal({
    title: 'Wczytaj presety', width: 460,
    body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
      h('p.kset-hint', { style: { margin: 0 } }, `Plik z ${bundle.created ? new Date(bundle.created).toLocaleDateString() : '?'}${bundle.app ? ` (Kadr ${bundle.app})` : ''}. Zaznaczone elementy zastąpią obecne ustawienia o tych samych nazwach.`), checks),
    actions: [{ label: 'Anuluj', variant: 'ghost' }, { label: 'Wczytaj', variant: 'primary', onClick: async () => {
      const sel = [...checks.querySelectorAll('input:checked')].map(i => i.value);
      const { applied, restart } = await applyBundle(bundle, sel);
      toast(`Wczytano: ${applied.length}`, { kind: 'ok' });
      if (restart && await confirmDialog('Odświeżyć Kadr?', 'Część ustawień (układ, motyw, moduły) zadziała po odświeżeniu okna. Projekt zapisuje się sam.', 'Odśwież')) location.reload();
    } }],
  });
}
export async function saveFile(blob, name) {
  if (window.showSaveFilePicker) {
    try {
      const hdl = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Presety Kadr', accept: { 'application/json': ['.kadrpreset'] } }] });
      const w = await hdl.createWritable(); await w.write(blob); await w.close();
      toast('Zapisano presety', { kind: 'ok' }); return;
    } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function pickFile(accept, cb) {
  const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
  inp.addEventListener('change', () => { if (inp.files[0]) cb(inp.files[0]); inp.remove(); });
  document.body.append(inp); inp.click();
}

// ---------------- Samouczek ----------------
function helpSection({ close }) {
  return [
    h('h3', 'Samouczek'),
    h('p.kset-hint', 'Krótka wycieczka po ekranie: projekty, media, podgląd, oś czasu, inspektor, strony pracy, eksport i ustawienia. Strzałki ← → przechodzą między krokami, Esc kończy.'),
    h('div.kset-row', button('Pokaż samouczek', () => { close(); setTimeout(startTour, 180); }, { variant: 'primary', icon: 'play' })),
  ];
}

const RENDER = { look: lookSection, lang: langSection, render: renderSection, updates: updatesSection, presets: presetsSection, help: helpSection };

// Skrót Ctrl+, (Cmd+, na Macu) – jak w większości aplikacji
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === ',' && !document.querySelector('#modal-root .k-backdrop')) { e.preventDefault(); openAppSettings(); }
}, true); // faza przechwytywania – pola tekstowe zatrzymują propagację klawiszy
bus.on('ui:app-settings', ({ section } = {}) => openAppSettings(section));
