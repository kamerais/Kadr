// Interfejs Kadr: pasek górny, panele, podgląd z transportem, inspektor, oś czasu, pasek stanu.
import { store } from '../core/store.js';
import { initGizmo } from './gizmo.js';
import { initTranscodeCheck } from './transcode.js';
import { bus } from '../core/bus.js';
import { projectDuration } from '../core/model.js';
import { h, timecode, rafBatch, mountExternal, tryImport, clamp } from './util.js';
import { icon } from './icons.js';
import { iconButton, button, toast, modal, contextMenu } from './widgets.js';
import { transport, ready as transportReady } from './transportctl.js';
import { initTimeline, timeline } from './timeline.js';
import { initInspector } from './inspector.js';
import { renderMediaPanel, importAndReport, openImport } from './mediapanel.js';
import { initShortcuts, openKeymapEditor } from './shortcuts.js';
import { openNewProjectDialog, openProjectSettings, saveProject, openProject, initPersistence, ensureProjectFields } from './project.js';
import { PAGES, pageById, buildPageBar } from './pages.js';
import { initHome, openHome } from './home.js';
import { initSnapshot } from './snapshot.js';
import { initHistory, openHistoryDialog } from './history.js';
import { initProxyUI, proxyToggle, proxyViewerBadge } from '../proxy/ui.js';
import { queueButton } from '../export/queue.js';
import { toolsButton, initToolsMenu } from './toolsmenu.js';
import { initViewerOverlays, safeButton, compareButton } from '../viewer/overlays.js';

const LAYOUT_KEY = 'kadr.layout.v2';
const layout = loadLayout();
function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function loadLayout() {
  const l = Object.assign({ safe: false, page: 'edit', pages: {} }, safeParse(localStorage.getItem(LAYOUT_KEY)));
  const old = safeParse(localStorage.getItem('kadr.layout.v1')); // rozmiary z 0.1 → strona Montaż
  if (old.left && !l.pages.edit) l.pages.edit = { left: old.left, right: old.right, tl: old.tl, leftTab: old.leftTab };
  if (old.safe != null && !localStorage.getItem(LAYOUT_KEY)) l.safe = old.safe;
  return l;
}
const saveLayout = () => localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
const curPage = () => pageById(layout.page);
/** Rozmiary paneli bieżącej strony (każda strona pamięta własne). */
const pl = () => (layout.pages[layout.page] ||= { ...curPage().size });

export async function initUI({ caps = {} } = {}) {
  ensureProjectFields(store.project);
  const app = document.getElementById('app');
  app.classList.add('kadr');
  applyLayout();
  buildSplitters(app);
  buildTopbar(document.getElementById('topbar'), caps);
  buildLeftPanel(document.getElementById('left-panel'));
  buildPageBar(document.getElementById('pagebar'), { onSwitch: switchPage, getPage: curPage, onExport: openExport });
  initProxyUI();
  buildViewer();
  initGizmo();
  initTranscodeCheck();
  buildTransport(document.getElementById('transport'));
  initInspector(document.getElementById('inspector'));
  initTimeline(document.getElementById('timeline'));
  initToolsMenu();
  buildStatusbar(document.getElementById('statusbar'));
  initShortcuts();
  tryImport('./tools.js').then(m => m?.initTools?.()); // menu: rytm, zagnieżdżenia, warstwy korekcyjne
  initFileDrop();
  initSnapshot();
  initHome();
  tryImport('../subs/panel.js').then(m => m?.initSubtitles?.());
  tryImport('../sounds/panel.js').then(m => m?.initSoundCredits?.()); // przypomnienie o podziękowaniach po eksporcie // napisy: domyślnie wyłączone, tylko porządkowanie danych
  addEventListener('keydown', e => {
    // Shift+1…6 – przełączanie stron (jak klawisze stron w dużych montażówkach)
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target) || document.querySelector('#modal-root .k-backdrop, .home:not([hidden])')) return;
    const m = /^Digit([1-9])$/.exec(e.code);
    const pg = m && PAGES[+m[1] - 1];
    if (pg) { e.preventDefault(); switchPage(pg.id); }
  });
  bus.on('project:changed', ({ reason }) => {
    if (reason === 'undo' || reason === 'redo' || reason === 'load') {
      const ids = store.selection.filter(id => store.findClip(id));
      if (ids.length !== store.selection.length) store.select(ids);
    }
  });
  applyPageToInspector();
  await transportReady;
  await initPersistence();
  initHistory();
  window.__kadrUI = { timeline, transport, switchPage };
  openHome(); // ekran projektów na starcie
}
const isTypingTarget = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

// ---------------- strony ----------------
export function switchPage(id) {
  const pg = pageById(id);
  if (pg.id === layout.page) return;
  layout.page = pg.id; saveLayout();
  const app = document.getElementById('app');
  app.dataset.page = pg.id;
  app.classList.remove('page-anim'); void app.offsetWidth; app.classList.add('page-anim');
  applyLayout();
  buildLeftPanel(document.getElementById('left-panel'));
  applyPageToInspector();
  bus.emit('ui:page', { page: pg.id });
  bus.emit('render:request');
}
function applyPageToInspector() {
  const pg = curPage();
  bus.emit('ui:inspector-tab', { tab: pg.inspTab, prefer: true });
}

// ---------------- układ + rozdzielacze ----------------
function applyLayout() {
  const s = document.documentElement.style, pg = curPage(), sz = pl();
  const hasLeft = pg.left.length > 0;
  s.setProperty('--left-w', hasLeft ? sz.left + 'px' : '0px');
  s.setProperty('--sl-w', hasLeft ? '5px' : '0px');
  s.setProperty('--insp-w', pg.insp ? sz.right + 'px' : '0px');
  s.setProperty('--sr-w', pg.insp ? '5px' : '0px');
  s.setProperty('--tl-h', sz.tl + 'px');
  const app = document.getElementById('app');
  app.dataset.page = pg.id;
  app.classList.toggle('no-left', !hasLeft);
  app.classList.toggle('no-insp', !pg.insp);
}
function buildSplitters(app) {
  const mk = (id, dir, onDrag) => {
    const el = h(`div.splitter.${dir}#${id}`, { role: 'separator', 'aria-orientation': dir === 'v' ? 'vertical' : 'horizontal', tabindex: -1 }, h('span.splitter-grip'));
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('active'); document.body.classList.add('resizing-' + dir);
      const start = { x: e.clientX, y: e.clientY, ...pl() };
      const mv = ev => { onDrag(ev.clientX - start.x, ev.clientY - start.y, start); applyLayout(); };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.classList.remove('active'); document.body.classList.remove('resizing-' + dir); saveLayout(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    });
    app.append(el);
  };
  mk('split-left', 'v', (dx, dy, s) => { pl().left = clamp(s.left + dx, 220, innerWidth * 0.45); });
  mk('split-right', 'v', (dx, dy, s) => { pl().right = clamp(s.right - dx, 260, innerWidth * 0.4); });
  mk('split-tl', 'h', (dx, dy, s) => { pl().tl = clamp(s.tl - dy, 150, innerHeight - 300); });
}

// ---------------- pasek górny ----------------
function buildTopbar(el, caps) {
  const nameIn = h('input.tb-name', { type: 'text', spellcheck: false, 'aria-label': 'Nazwa projektu', title: 'Nazwa projektu – kliknij, aby zmienić' });
  nameIn.value = store.project.name;
  nameIn.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') nameIn.value = store.project.name; nameIn.blur(); } });
  nameIn.addEventListener('change', () => { const v = nameIn.value.trim(); if (v && v !== store.project.name) store.update(p => { p.name = v; }, 'rename'); else nameIn.value = store.project.name; });
  const cat = h('button.tb-cat', { type: 'button', title: 'Kategoria treści – ustawienia projektu', on: { click: openProjectSettings } });
  const undoB = iconButton('undo', () => store.undo(), { title: 'Cofnij (Ctrl+Z)' });
  const redoB = iconButton('redo', () => store.redo(), { title: 'Ponów (Ctrl+Shift+Z)' });
  const badge = (on, label, tip) => h('span.cap', { class: on ? 'on' : 'off', title: `${tip}: ${on ? 'dostępne' : 'niedostępne w tej przeglądarce'}` }, h('i'), label);
  const exportB = button('Eksportuj', openExport, { variant: 'primary', icon: 'export' });
  el.replaceChildren(
    h('button.tb-brand', { type: 'button', title: 'Projekty – ekran startowy', on: { click: () => openHome() } }, h('span.tb-logo', icon('logo', 22)), h('span.tb-word', 'Kadr')),
    h('div.tb-divider'),
    h('div.tb-project', nameIn, cat, iconButton('settings', openProjectSettings, { title: 'Ustawienia projektu', size: 16 })),
    h('div.tb-spacer'),
    h('div.tb-group',
      button('Projekty', () => openHome(), { variant: 'ghost', icon: 'grid', title: 'Wszystkie projekty' }),
      button('Nowy', () => openNewProjectDialog(), { variant: 'ghost', icon: 'newDoc', title: 'Nowy projekt' }),
      button('Otwórz', openProject, { variant: 'ghost', icon: 'open', title: 'Otwórz projekt (Ctrl+O)' }),
      button('Zapisz', () => saveProject(), { variant: 'ghost', icon: 'save', title: 'Zapisz projekt (Ctrl+S)' }),
      button('Historia', () => openHistoryDialog(), { variant: 'ghost', icon: 'clock', title: 'Historia wersji – przywróć wcześniejszy stan (Ctrl+Alt+S zapisuje wersję)' }),
      button('Archiwum', e => { const r = e.currentTarget.getBoundingClientRect(); import('../tools/archive.js').then(m => contextMenu(r.left, r.bottom + 4, m.archiveMenuItems())); }, { variant: 'ghost', icon: 'folder', title: 'Zbierz wszystkie pliki projektu do jednego folderu / podłącz przeniesione pliki' }),
      toolsButton()),
    h('div.tb-divider'),
    h('div.tb-group', undoB, redoB, iconButton('info', showShortcuts, { title: 'Skróty klawiszowe – własne i układy jak w Premiere Pro / DaVinci Resolve' }), appSettingsButton()),
    h('div.tb-divider'),
    h('div.tb-caps', badge(caps.webcodecs, 'WebCodecs', 'Sprzętowe kodowanie/dekodowanie'), badge(caps.webgpu, 'WebGPU', 'WebGPU'), badge(caps.webgl2, 'WebGL2', 'Podgląd GPU (WebGL2)')),
    queueButton(),
    exportB);
  const upd = () => {
    if (document.activeElement !== nameIn) nameIn.value = store.project.name;
    cat.textContent = store.project.category || 'Inne';
    undoB.disabled = !store.undoStack.length; redoB.disabled = !store.redoStack.length;
    document.title = `${store.project.name} – Kadr`;
  };
  bus.on('project:changed', rafBatch(upd)); upd();
}
/** Ustawienia aplikacji (język, motyw, renderowanie, aktualizacje, presety) – js/settings. */
function appSettingsButton() {
  const b = iconButton('sliders', () => bus.emit('ui:app-settings', {}), { title: 'Ustawienia aplikacji (Ctrl+,)' });
  b.dataset.kadrSettings = '';
  return b;
}
async function openExport() {
  const m = await tryImport('../export/dialog.js');
  if (typeof m?.openExportDialog === 'function') { try { await m.openExportDialog(); } catch (e) { console.error(e); toast('Błąd eksportu: ' + e.message, { kind: 'error' }); } }
  else toast('Moduł eksportu jest jeszcze w budowie', { kind: 'warn' });
}
function showShortcuts() { openKeymapEditor(); }

// ---------------- lewy panel ----------------
const LEFT_TABS = {
  media: { label: 'Media', icon: 'film', mount: pane => renderMediaPanel(pane) },
  templates: { label: 'Szablony', icon: 'template', mount: pane => mountExternal(pane, '../templates/panel.js', 'renderTemplateLibrary') },
  fx: { label: 'Efekty', icon: 'sparkles', mount: pane => mountExternal(pane, '../fx/panels.js', 'renderFxLibrary') },
  scopes: { label: 'Wektoroskopy', icon: 'scope', mount: pane => mountExternal(pane, './scopes.js', 'renderScopes') },
  mixer: { label: 'Mikser', icon: 'mixer', mount: pane => mountExternal(pane, '../audio/trackmixer.js', 'renderTrackMixer') },
  markers: { label: 'Znaczniki', icon: 'marker', mount: pane => mountExternal(pane, './markers.js', 'renderMarkersPanel') },
  subs: { label: 'Napisy', icon: 'captions', mount: pane => mountExternal(pane, '../subs/panel.js', 'renderSubtitlesPanel') },
  multicam: { label: 'Multikamera', icon: 'multicam', mount: pane => mountExternal(pane, '../multicam/panel.js', 'renderMulticamPanel') },
  record: { label: 'Nagraj', icon: 'record', mount: pane => mountExternal(pane, '../record/panel.js', 'renderRecordPanel') },
  sounds: { label: 'Dźwięki', icon: 'music', mount: pane => mountExternal(pane, '../sounds/panel.js', 'renderSoundsPanel') },
  multicam: { label: 'Multikamera', icon: 'multicam', mount: pane => mountExternal(pane, '../multicam/panel.js', 'renderMulticamPanel') },
};
function buildLeftPanel(el) {
  const ids = curPage().left;
  if (!ids.length) { el.replaceChildren(); return; }
  const body = h('div.lp-body');
  const bar = h('div.lp-tabs', { role: 'tablist' });
  const show = id => {
    pl().leftTab = id; saveLayout();
    bar.querySelectorAll('.lp-tab').forEach(b => { b.classList.toggle('on', b.dataset.id === id); b.setAttribute('aria-selected', b.dataset.id === id); });
    const pane = h('div.lp-pane');
    body.replaceChildren(pane);
    LEFT_TABS[id].mount(pane);
  };
  for (const id of ids) {
    const t = LEFT_TABS[id];
    const b = h('button.lp-tab', { type: 'button', role: 'tab', dataset: { id }, title: t.label }, icon(t.icon, 15), h('span', t.label));
    b.addEventListener('click', () => show(id));
    bar.append(b);
  }
  el.replaceChildren(bar, body);
  show(ids.includes(pl().leftTab) ? pl().leftTab : ids[0]);
}

// ---------------- podgląd ----------------
let stage, canvas, emptyEl, frameEl;
function buildViewer() {
  stage = document.getElementById('viewer-stage');
  canvas = document.getElementById('preview-canvas');
  frameEl = h('div.viewer-frame');
  emptyEl = h('div.viewer-empty',
    h('div.viewer-empty-ic', icon('logo', 34)),
    h('strong', 'Zacznij od materiału'),
    h('span', 'Zaimportuj wideo, audio lub obrazy i przeciągnij je na oś czasu.'),
    button('Importuj media', openImport, { variant: 'primary', icon: 'import' }));
  stage.append(frameEl, emptyEl);
  initViewerOverlays(stage, { legacySafe: layout.safe });
  const fit = () => {
    const p = store.project, r = stage.getBoundingClientRect();
    const pad = 18, aw = Math.max(10, r.width - pad * 2), ah = Math.max(10, r.height - pad * 2);
    const s = Math.min(aw / p.width, ah / p.height);
    const w = Math.floor(p.width * s), hh = Math.floor(p.height * s);
    const l = Math.round((r.width - w) / 2), t = Math.round((r.height - hh) / 2);
    for (const el of [canvas, frameEl, ...stage.querySelectorAll('.viewer-fit')]) Object.assign(el.style, { width: w + 'px', height: hh + 'px', left: l + 'px', top: t + 'px' });
    zoomLabel.textContent = Math.round(s * 100 * (devicePixelRatio || 1)) + '%';
  };
  const zoomLabel = h('span.viewer-zoom');
  stage.append(zoomLabel, proxyViewerBadge());
  new ResizeObserver(fit).observe(stage);
  const updEmpty = () => { emptyEl.hidden = store.project.tracks.some(t => t.clips.length); };
  bus.on('project:changed', rafBatch(() => { fit(); updEmpty(); }));
  fit(); updEmpty();
}

// ---------------- transport ----------------
function buildTransport(el) {
  const fps = () => store.project.fps || 30;
  const tc = h('div.tr-tc', { title: 'Kliknij, aby wpisać czas' });
  const dur = h('div.tr-dur');
  const playB = iconButton('play', () => transport.toggle(), { title: 'Odtwórz / pauza (Spacja)', size: 20, cls: 'tr-play' });
  const loopB = iconButton('loop', () => { transport.setLoop(!store.loop); loopB.setActive(store.loop); }, { title: 'Pętla' });
  loopB.setActive(!!store.loop);
  const meter = h('div.tr-meter', { title: 'Poziom dźwięku' }, h('i.l'), h('i.r'));
  el.replaceChildren(
    h('div.tr-left', tc, dur),
    h('div.tr-center',
      iconButton('toStart', () => transport.toStart(), { title: 'Na początek (Home)' }),
      iconButton('frameBack', () => transport.step(-1), { title: 'Klatka wstecz (←)' }),
      playB,
      iconButton('frameFwd', () => transport.step(1), { title: 'Klatka naprzód (→)' }),
      iconButton('toEnd', () => transport.toEnd(), { title: 'Na koniec (End)' })),
    h('div.tr-right', meter, proxyToggle(), loopB, compareButton(), safeButton(), iconButton('fit', () => timeline.zoomToFit(), { title: 'Dopasuj oś czasu (Shift+Z)' })));
  const upd = () => {
    tc.textContent = timecode(store.playhead, fps());
    dur.textContent = '/ ' + timecode(projectDuration(store.project), fps());
  };
  bus.on('playhead:changed', rafBatch(upd));
  bus.on('project:changed', rafBatch(upd));
  bus.on('playback:state', ({ playing }) => { playB.setIcon(playing ? 'pause' : 'play'); playB.classList.toggle('playing', playing); if (playing) runMeter(); });
  bus.on('ui:loop', ({ loop }) => loopB.setActive(loop));
  tc.addEventListener('click', () => {
    const inp = h('input.tr-tc-in', { type: 'text', value: tc.textContent, spellcheck: false });
    tc.replaceWith(inp); inp.focus(); inp.select();
    const done = ok => {
      if (!inp.isConnected) return;
      inp.replaceWith(tc);
      if (!ok) return;
      const parts = inp.value.trim().split(/[:;.,]/).map(Number);
      if (parts.some(isNaN) || !parts.length) return;
      while (parts.length < 4) parts.unshift(0);
      const [hh, mm, ss, ff] = parts.slice(-4);
      transport.seek(hh * 3600 + mm * 60 + ss + ff / Math.round(fps()));
    };
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    inp.addEventListener('blur', () => done(true));
  });
  upd();
  let mixer = null;
  tryImport('../audio/mixer.js').then(m => { mixer = m?.mixer || null; if (!mixer?.getLevels) meter.hidden = true; });
  const toW = db => `${clamp((db + 60) / 60, 0, 1) * 100}%`;
  function runMeter() {
    if (!mixer?.getLevels) return;
    const tick = () => {
      let lv = { l: -90, r: -90 }; try { lv = mixer.getLevels() || lv; } catch { }
      meter.children[0].style.setProperty('--v', toW(lv.l)); meter.children[1].style.setProperty('--v', toW(lv.r));
      if (store.playing) requestAnimationFrame(tick);
      else { meter.children[0].style.setProperty('--v', '0%'); meter.children[1].style.setProperty('--v', '0%'); }
    };
    requestAnimationFrame(tick);
  }
}

// ---------------- pasek stanu ----------------
function buildStatusbar(el) {
  const left = h('div.sb-item.sb-proj');
  const engine = h('div.sb-item', { title: 'Silnik podglądu' });
  const sel = h('div.sb-item.sb-sel');
  const save = h('button.sb-item.sb-save', { type: 'button', title: 'Historia wersji projektu', on: { click: () => openHistoryDialog() } });
  el.replaceChildren(left, h('div.sb-sep'), engine, h('div.sb-sep'), sel, h('div.sb-spacer'), save);
  engine.replaceChildren(h('i.sb-dot', { class: transport.hasEngine ? 'ok' : 'warn' }), transport.hasEngine ? 'Podgląd GPU' : 'Podgląd: moduł w budowie');
  const upd = () => {
    const p = store.project;
    const clips = p.tracks.reduce((s, t) => s + t.clips.length, 0);
    left.replaceChildren(icon('film', 13), `${p.width}×${p.height} · ${p.fps} kl/s · ${p.category || 'Inne'} · ${clips} klip(ów) · ${p.media.length} plik(ów)`);
    sel.textContent = store.selection.length ? `Zaznaczono: ${store.selection.length}` : 'Wskazówka: przeciągnij media na oś czasu · S dzieli · M znacznik';
  };
  bus.on('project:changed', rafBatch(upd));
  bus.on('selection:changed', upd);
  bus.on('ui:save-state', ({ state, at, message }) => {
    const t = new Date(at).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    save.className = 'sb-item sb-save ' + state;
    save.replaceChildren(h('i.sb-dot', { class: state === 'error' ? 'err' : state === 'saving' ? 'warn' : 'ok' }),
      state === 'saving' ? 'Zapisywanie…' : state === 'error' ? 'Błąd autozapisu: ' + message : `Autozapis ${t}`);
  });
  transportReady.then(() => engine.replaceChildren(h('i.sb-dot', { class: transport.hasEngine ? 'ok' : 'warn' }), transport.hasEngine ? 'Podgląd GPU gotowy' : 'Podgląd: moduł w budowie'));
  upd();
}

// ---------------- upuszczanie plików na okno ----------------
function initFileDrop() {
  const ov = h('div.drop-overlay', { hidden: true }, h('div.drop-overlay-card', icon('import', 30), h('strong', 'Upuść, aby zaimportować'), h('span', 'Na osi czasu – od razu wstawi klipy')));
  document.body.append(ov);
  let depth = 0;
  const isFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', e => { if (!isFiles(e)) return; depth++; ov.hidden = false; });
  addEventListener('dragleave', e => { if (!isFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) ov.hidden = true; });
  addEventListener('dragover', e => { if (isFiles(e)) e.preventDefault(); });
  addEventListener('drop', e => {
    depth = 0; ov.hidden = true;
    if (!isFiles(e)) return;
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    const proj = files.find(f => /\.json$/i.test(f.name));
    if (proj) { import('./project.js').then(m => m.loadProjectFile(proj)); return; }
    importAndReport(files);
  });
  // timeline zatrzymuje propagację drop – schowaj nakładkę także wtedy
  document.getElementById('timeline').addEventListener('drop', () => { depth = 0; ov.hidden = true; }, true);
}
