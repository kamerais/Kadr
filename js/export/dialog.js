// Kadr – okno eksportu (moduł E). Otwierane w #modal-root.
import { store } from '../core/store.js';
import { projectDuration, clipEnd } from '../core/model.js';
import { PRESETS, CODECS, FPS_OPTIONS, RESOLUTIONS, DEFAULT_PRESET_ID, getPreset, recommendedBitrate } from './presets.js';
import { exportVideo, codecSupport, pickAudioCodec } from './exporter.js';
import { gpuEncoderName } from '../settings/encoder.js';
import { mixer } from '../audio/mixer.js';
import { ensureExportCss } from './style.js';
import { buildChapters, isChapter } from './chapters.js';
import { LOUDNESS_TARGETS, TRUE_PEAK_CEILING, loudnessTargetForPreset, fmtLufs } from '../audio/loudness.js';
import { FIT_MODES, aspectDiffers, defaultFit, analyzeReframe, sampleThumbs, createFitter, drawSafeZones, subtitleOverlay, hasFaceDetector } from './reframe.js';

const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function formatTC(t, fps) {
  const f = Math.round(fps) || 30;
  const tf = Math.round(t * f);
  const ff = tf % f, s = Math.floor(tf / f);
  const p = n => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
}
export function parseTC(str, fps) {
  const s = String(str).trim().replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const parts = s.split(':').map(Number);
  if (parts.some(isNaN)) return NaN;
  const f = Math.round(fps) || 30;
  if (parts.length === 4) return parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / f;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return NaN;
}
const fmtDur = sec => {
  if (sec == null || !isFinite(sec)) return '—';
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`;
};
const fmtSize = b => (b >= 1e9 ? `${(b / 1e9).toFixed(2).replace('.', ',')} GB` : `${(b / 1e6).toFixed(1).replace('.', ',')} MB`);
const safeName = s => (s || 'kadr').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'kadr';

let openInstance = null;

/**
 * Otwiera okno eksportu.
 * @param {object} [opts]
 * @param {Function} [opts.renderFrame] – alternatywny renderer klatek (domyślnie js/engine/render.js)
 */
export function openExportDialog(opts = {}) {
  ensureExportCss();
  if (openInstance) { openInstance.focus(); return openInstance; }
  const root = document.getElementById('modal-root') || document.body;
  const project = store.project;
  const duration = projectDuration(project);

  // Stan formularza
  const startPreset = getPreset(project.preset || DEFAULT_PRESET_ID);
  const st = {
    presetId: startPreset.id,
    codec: startPreset.codec || 'h264',
    width: startPreset.width, height: startPreset.height,
    fps: project.fps || startPreset.fps,
    bitrate: 0, bitrateAuto: true,
    range: 'all', from: 0, to: duration,
    name: safeName(project.name),
    exporting: false,
    fitChoice: null, offset: 0, safe: true,   // dopasowanie kadru (null = domyślne dla proporcji)
    batch: false, picked: new Set(),          // eksport kilku platform naraz
    chapters: null,                           // rozdziały YouTube ze znaczników (null = automatycznie wg presetu)
    loud: localStorage.getItem('kadr.export.loudness') || 'platform', // normalizacja głośności (LOUDNESS_TARGETS)
  };
  const sel = selectionRange();
  if (sel) { st.from = sel.from; st.to = sel.to; }
  st.bitrate = recommendedBitrate(st.width, st.height, st.fps, st.codec);

  // ── DOM
  const overlay = h('div', 'kx-overlay');
  const dlg = h('div', 'kx-dialog'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-label', 'Eksport wideo');
  overlay.append(dlg);
  dlg.innerHTML = `
    <header class="kx-head">
      <div class="kx-title"><span class="kx-mark"></span>Eksport wideo<span class="kx-sub">MP4 · ${esc(project.width)}×${esc(project.height)} · ${esc(project.fps)} kl/s · ${fmtDur(duration)}</span></div>
      <button class="kx-x" type="button" aria-label="Zamknij">✕</button>
    </header>
    <div class="kx-body">
      <nav class="kx-presets" aria-label="Presety"></nav>
      <div class="kx-form">
        <label class="kx-field kx-name"><span>Nazwa pliku</span><div class="kx-inline"><input type="text" class="kx-input" data-k="name" spellcheck="false"><span class="kx-ext">.mp4</span></div></label>
        <div class="kx-field"><span>Kodek wideo</span><div class="kx-seg" data-k="codec"></div><div class="kx-support" aria-live="polite"></div></div>
        <div class="kx-grid">
          <label class="kx-field"><span>Rozdzielczość</span><select class="kx-input" data-k="res"></select></label>
          <label class="kx-field"><span>Klatki/s</span><select class="kx-input" data-k="fps"></select></label>
        </div>
        <div class="kx-grid kx-custom">
          <label class="kx-field"><span>Szerokość</span><input type="number" class="kx-input" data-k="w" min="16" max="7680" step="2"></label>
          <label class="kx-field"><span>Wysokość</span><input type="number" class="kx-input" data-k="h" min="16" max="7680" step="2"></label>
        </div>
        <div class="kx-field kx-fitbox"><span>Dopasowanie kadru <em class="kx-fit-note"></em></span>
          <div class="kx-seg kx-fitseg" data-k="fit"></div>
          <div class="kx-inline kx-offset"><span class="kx-unit">przesunięcie</span><input type="range" min="-100" max="100" step="1" data-k="off"><button type="button" class="kx-link" data-act="off0">środek</button></div>
          <div class="kx-strip-wrap">
            <div class="kx-strip" aria-label="Podgląd kadrów"></div>
            <div class="kx-strip-foot"><span class="kx-strip-status"></span><label class="kx-check"><input type="checkbox" data-k="safe"> strefy interfejsu platformy</label></div>
          </div>
        </div>
        <div class="kx-field"><span>Bitrate <em class="kx-rec"></em></span>
          <div class="kx-inline kx-bitrate"><input type="range" min="1" max="120" step="0.5" data-k="br"><input type="number" class="kx-input kx-num" min="1" max="200" step="0.5" data-k="brn"><span class="kx-unit">Mb/s</span></div>
        </div>
        <label class="kx-field"><span>Głośność <em class="kx-loud-note"></em></span><select class="kx-input" data-k="loud"></select></label>
        <div class="kx-field"><span>Zakres</span>
          <div class="kx-seg" data-k="range">
            <button type="button" data-v="all">Całość</button><button type="button" data-v="part">Od – do</button>
          </div>
          <div class="kx-grid kx-rangebox">
            <label class="kx-field"><span>Od</span><input type="text" class="kx-input kx-tc" data-k="from"></label>
            <label class="kx-field"><span>Do</span><input type="text" class="kx-input kx-tc" data-k="to"></label>
          </div>
        </div>
        <div class="kx-field kx-chapbox"><span>Rozdziały YouTube <em class="kx-chap-note"></em></span>
          <label class="kx-check"><input type="checkbox" data-k="chap"> Rozdziały YouTube ze znaczników – po eksporcie zapisz listę (.txt) i skopiuj do schowka</label>
          <pre class="kx-chap-pre"></pre>
          <ul class="kx-chap-probs"></ul>
        </div>
        <div class="kx-summary"></div>
        <div class="kx-hints" aria-live="polite"></div>
      </div>
    </div>
    <div class="kx-progress" hidden>
      <div class="kx-bar"><div class="kx-fill"></div></div>
      <div class="kx-stats"><span class="kx-pct">0%</span><span class="kx-phase">Przygotowanie…</span><span class="kx-eta"></span></div>
      <ul class="kx-queue" hidden></ul>
    </div>
    <div class="kx-msg" hidden></div>
    <footer class="kx-foot">
      <span class="kx-foot-info"></span>
      <button type="button" class="kx-btn kx-ghost" data-act="close">Anuluj</button>
      <button type="button" class="kx-btn kx-ghost kx-queue-btn" data-act="queue" title="Dodaj do kolejki renderowania i montuj dalej – pliki wyrenderują się po kolei w tle">Do kolejki</button>
      <button type="button" class="kx-btn kx-primary" data-act="go">Eksportuj</button>
    </footer>`;
  root.append(overlay);
  const $ = s => dlg.querySelector(s);
  const q = k => dlg.querySelector(`[data-k="${k}"]`);

  // Presety pogrupowane wg platformy
  const nav = $('.kx-presets');
  const batchToggle = h('label', 'kx-batch-toggle', '<input type="checkbox"><span>Kilka platform naraz</span>');
  nav.append(batchToggle);
  batchToggle.querySelector('input').addEventListener('change', e => {
    if (st.exporting) return;
    st.batch = e.target.checked;
    if (st.batch && !st.picked.size && st.presetId !== 'custom') st.picked.add(st.presetId);
    sync();
  });
  let lastPlatform = null;
  for (const p of PRESETS) {
    if (p.platform !== lastPlatform) { nav.append(h('div', 'kx-group', esc(p.platform))); lastPlatform = p.platform; }
    const b = h('button', 'kx-preset', `<span class="kx-shape" style="--ar:${p.width / p.height}"></span><span class="kx-pl">${esc(p.label)}</span><span class="kx-pd">${p.id === 'custom' ? 'rozmiar, fps, bitrate' : `${p.width}×${p.height}`}</span>`);
    b.type = 'button'; b.dataset.id = p.id;
    b.addEventListener('click', () => {
      if (st.exporting) return;
      if (st.batch) { if (p.id === 'custom') return; st.picked.has(p.id) ? st.picked.delete(p.id) : st.picked.add(p.id); sync(); return; }
      applyPreset(p.id);
    });
    nav.append(b);
  }
  // Kodeki
  const segCodec = q('codec');
  for (const c of CODECS) {
    const b = h('button', '', `${esc(c.label)}<span class="kx-badge" data-badge="${c.id}"></span>`);
    b.type = 'button'; b.dataset.v = c.id;
    b.addEventListener('click', () => { if (st.exporting) return; st.codec = c.id; if (st.bitrateAuto) st.bitrate = recommendedBitrate(st.width, st.height, st.fps, st.codec); sync(); });
    segCodec.append(b);
  }
  // Rozdzielczości
  const resSel = q('res');
  const projOpt = h('option', '', `Jak projekt · ${project.width}×${project.height}`); projOpt.value = 'project'; resSel.append(projOpt);
  for (const r of RESOLUTIONS) { const o = h('option', '', esc(r.label)); o.value = r.id; resSel.append(o); }
  const customOpt = h('option', '', 'Własna…'); customOpt.value = 'custom'; resSel.append(customOpt);
  resSel.addEventListener('change', () => {
    const v = resSel.value;
    if (v === 'project') { st.width = project.width; st.height = project.height; }
    else if (v !== 'custom') { const r = RESOLUTIONS.find(r => r.id === v); st.width = r.width; st.height = r.height; }
    st.customRes = v === 'custom';
    markCustom(); autoBitrate(); sync();
  });
  q('w').addEventListener('change', e => { st.width = clampEven(e.target.value); st.customRes = true; markCustom(); autoBitrate(); sync(); });
  q('h').addEventListener('change', e => { st.height = clampEven(e.target.value); st.customRes = true; markCustom(); autoBitrate(); sync(); });
  // FPS
  const fpsSel = q('fps');
  const fpsList = [...new Set([...FPS_OPTIONS, project.fps].filter(Boolean))].sort((a, b) => a - b);
  for (const f of fpsList) { const o = h('option', '', String(f).replace('.', ',') + (f === project.fps ? ' (projekt)' : '')); o.value = f; fpsSel.append(o); }
  fpsSel.addEventListener('change', () => { st.fps = parseFloat(fpsSel.value); markCustom(); autoBitrate(); sync(); });
  // Bitrate
  const br = q('br'), brn = q('brn');
  const setBr = v => { st.bitrate = Math.max(0.5, Math.min(200, v)) * 1e6; st.bitrateAuto = false; markCustom(); sync(); };
  br.addEventListener('input', () => setBr(parseFloat(br.value)));
  brn.addEventListener('change', () => setBr(parseFloat(brn.value) || 1));
  // Zakres
  const segRange = q('range');
  segRange.addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (!v || st.exporting) return; st.range = v; sync(); });
  const fromIn = q('from'), toIn = q('to');
  const onTc = (inp, key) => inp.addEventListener('change', () => {
    const v = parseTC(inp.value, project.fps);
    if (isFinite(v)) st[key] = Math.max(0, Math.min(duration, v));
    if (st.to <= st.from) st.to = Math.min(duration, st.from + 1 / (project.fps || 30));
    st.range = 'part'; sync();
  });
  onTc(fromIn, 'from'); onTc(toIn, 'to');
  // Nazwa
  const nameIn = q('name'); nameIn.value = st.name;
  nameIn.addEventListener('input', () => { st.name = nameIn.value; });

  // Dopasowanie kadru
  const fitSeg = q('fit');
  for (const m of FIT_MODES) {
    const b = h('button', '', esc(m.label)); b.type = 'button'; b.dataset.v = m.id; b.title = m.desc;
    b.addEventListener('click', () => { if (st.exporting) return; st.fitChoice = m.id; sync(); });
    fitSeg.append(b);
  }
  const offIn = q('off');
  offIn.addEventListener('input', () => { st.offset = (parseInt(offIn.value, 10) || 0) / 100; drawStrip(); });
  $('[data-act="off0"]').addEventListener('click', () => { st.offset = 0; offIn.value = 0; drawStrip(); });
  // Rozdziały YouTube
  const chapIn = q('chap');
  chapIn.addEventListener('change', () => { st.chapters = chapIn.checked; sync(); });
  const hasChapterMarkers = () => (project.markers || []).some(isChapter);
  const isYouTubeLong = id => { const p = getPreset(id); return p?.platform === 'YouTube' && !p.vertical; };
  /** Czy rozdziały są włączone (domyślnie: preset YouTube poziomy i są znaczniki-rozdziały). */
  const chaptersOn = () => hasChapterMarkers() && (st.chapters ?? (st.batch ? [...st.picked].some(isYouTubeLong) : isYouTubeLong(st.presetId)));
  const chapterResult = () => { const [a, b] = currentRange(); return buildChapters(project.markers, { from: a, to: b, autoIntro: localStorage.getItem('kadr.chapters.intro') !== '0' }); };
  /** Zapis i kopia listy rozdziałów po eksporcie. dir – folder (eksport wielu platform), jeśli wybrany. */
  async function deliverChapters(baseName, dir = null) {
    if (!chaptersOn()) return '';
    const res = chapterResult();
    if (!res.text) return '';
    const name = `${baseName} - rozdzialy.txt`, blob = new Blob([res.text + '\n'], { type: 'text/plain;charset=utf-8' });
    let saved = false;
    if (dir) { try { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close(); saved = true; } catch (e) { console.warn('[export] zapis rozdziałów', e); } }
    if (!saved) download(blob, name);
    let copied = false;
    try { await navigator.clipboard.writeText(res.text); copied = true; } catch { /* brak dostępu do schowka (np. okno bez fokusu) */ }
    return ` Rozdziały YouTube: <b>${esc(name)}</b>${copied ? ' (skopiowane do schowka)' : ''}${res.ok ? '' : ' – <span class="kx-chap-warn">nie spełniają zasad YouTube</span>'}.`;
  }
  const safeIn = q('safe'); safeIn.checked = st.safe;
  safeIn.addEventListener('change', () => { st.safe = safeIn.checked; drawStrip(); });

  function clampEven(v) { return Math.max(16, Math.min(7680, Math.round((parseInt(v, 10) || 16) / 2) * 2)); }
  function markCustom() { if (st.presetId !== 'custom') { const p = getPreset(st.presetId); if (p.width !== st.width || p.height !== st.height || !st.bitrateAuto) st.presetId = 'custom'; } }
  function autoBitrate() { if (st.bitrateAuto) st.bitrate = recommendedBitrate(st.width, st.height, st.fps, st.codec); }
  function applyPreset(id) {
    const p = getPreset(id);
    st.presetId = p.id; st.customRes = false;
    if (p.id !== 'custom') { st.width = p.width; st.height = p.height; st.codec = st.codec || p.codec; }
    st.bitrateAuto = true; autoBitrate();
    sync();
  }

  // ── Synchronizacja widoku ze stanem
  let supportTok = 0;
  function sync() {
    nav.querySelectorAll('.kx-preset').forEach(b => b.classList.toggle('on', b.dataset.id === st.presetId));
    segCodec.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === st.codec));
    const resMatch = RESOLUTIONS.find(r => r.width === st.width && r.height === st.height);
    resSel.value = st.customRes ? 'custom' : resMatch ? resMatch.id : (st.width === project.width && st.height === project.height ? 'project' : 'custom');
    dlg.classList.toggle('kx-show-custom', resSel.value === 'custom' || st.presetId === 'custom');
    q('w').value = st.width; q('h').value = st.height;
    fpsSel.value = String(st.fps);
    if (fpsSel.value !== String(st.fps)) { const o = h('option', '', String(st.fps)); o.value = st.fps; fpsSel.append(o); fpsSel.value = String(st.fps); }
    const mb = st.bitrate / 1e6;
    br.value = Math.min(120, mb); brn.value = mb.toFixed(1);
    $('.kx-rec').textContent = `zalecane ${(recommendedBitrate(st.width, st.height, st.fps, st.codec) / 1e6).toString().replace('.', ',')} Mb/s`;
    segRange.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === st.range));
    dlg.classList.toggle('kx-show-range', st.range === 'part');
    fromIn.value = formatTC(st.from, project.fps); toIn.value = formatTC(st.to, project.fps);
    const [a, b] = currentRange();
    const len = b - a;
    const size = len * (st.bitrate + 192000) / 8;
    $('.kx-summary').innerHTML = `
      <div><b>${st.width}×${st.height}</b><span>rozdzielczość</span></div>
      <div><b>${String(st.fps).replace('.', ',')}</b><span>kl/s</span></div>
      <div><b>${fmtDur(len)}</b><span>${formatTC(a, project.fps)} → ${formatTC(b, project.fps)}</span></div>
      <div><b>≈ ${fmtSize(size)}</b><span>szacowany rozmiar</span></div>`;
    $('.kx-foot-info').textContent = len > 0 ? `${Math.round(len * st.fps)} klatek` : 'Oś czasu jest pusta';
    if ($('[data-act="queue"]')) $('[data-act="queue"]').disabled = st.exporting || !(currentRange()[1] - currentRange()[0] > 0) || (st.batch && !st.picked.size);
    $('[data-act="go"]').disabled = st.exporting || !(len > 0) || (st.batch && !st.picked.size);
    // tryb wielu platform
    dlg.classList.toggle('kx-batch', st.batch);
    batchToggle.querySelector('input').checked = st.batch;
    nav.querySelectorAll('.kx-preset').forEach(b => b.classList.toggle('picked', st.batch && st.picked.has(b.dataset.id)));
    $('[data-act="go"]').textContent = st.batch ? `Eksportuj (${st.picked.size})` : 'Eksportuj';
    if (st.batch) $('.kx-foot-info').textContent = st.picked.size ? `${st.picked.size} plik(i) po kolei · ${fmtDur(len)} każdy` : 'Zaznacz platformy po lewej';
    // dopasowanie kadru
    const tg = previewTarget();
    dlg.classList.toggle('kx-show-fit', !!tg);
    if (tg) {
      const mode = fitFor(tg.w, tg.h);
      fitSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === mode));
      dlg.classList.toggle('kx-show-offset', mode === 'auto' || mode === 'center');
      $('.kx-fit-note').textContent = `${project.width}×${project.height} → ${tg.w}×${tg.h}${st.batch ? ' · ' + tg.label : ''}`;
      offIn.value = Math.round(st.offset * 100);
    }
    // rozdziały YouTube
    const hasChap = hasChapterMarkers();
    dlg.classList.toggle('kx-show-chap', hasChap);
    if (hasChap) {
      const on = chaptersOn();
      chapIn.checked = on;
      dlg.classList.toggle('kx-chap-on', on);
      const res = chapterResult();
      $('.kx-chap-note').textContent = res.chapters.length ? `${res.chapters.length} · ${res.ok ? 'gotowe do opisu' : 'do poprawy'}` : '';
      $('.kx-chap-pre').textContent = res.text || 'Brak znaczników w zakresie eksportu.';
      $('.kx-chap-probs').innerHTML = res.problems.map(p => `<li class="${p.level}">${esc(p.text)}</li>`).join('');
    }
    renderHints(len);
    scheduleStrip();
    refreshSupport();
  }

  // ── Dopasowanie kadru: podgląd
  const fitFor = (w, h) => {
    if (!aspectDiffers(project.width, project.height, w, h)) return 'contain';
    return st.fitChoice || defaultFit(project.width, project.height, w, h);
  };
  /** Rozmiar, dla którego pokazujemy dopasowanie (w trybie wielu platform: pierwsza zaznaczona o innych proporcjach). */
  function previewTarget() {
    if (st.batch) {
      for (const p of PRESETS) if (st.picked.has(p.id) && aspectDiffers(project.width, project.height, p.width, p.height)) return { w: p.width, h: p.height, preset: p, label: p.label };
      return null;
    }
    if (!aspectDiffers(project.width, project.height, st.width, st.height)) return null;
    const p = getPreset(st.presetId);
    const preset = st.presetId !== 'custom' && p.width === st.width && p.height === st.height ? p : PRESETS.find(x => x.width === st.width && x.height === st.height && x.safe) || null;
    return { w: st.width, h: st.height, preset, label: preset?.label || `${st.width}×${st.height}` };
  }
  let stripKey = '', stripCtrl = null, stripData = null, stripTimer = 0, overlayFn;
  const stripEl = $('.kx-strip'), stripStatus = $('.kx-strip-status');
  function scheduleStrip() { clearTimeout(stripTimer); stripTimer = setTimeout(updateStrip, 220); }
  async function updateStrip() {
    const tg = previewTarget();
    if (!tg) { stripCtrl?.abort(); stripKey = ''; return; }
    const [a, b] = currentRange();
    if (!(b - a > 0)) { stripEl.replaceChildren(); stripStatus.textContent = 'Oś czasu jest pusta.'; return; }
    const mode = fitFor(tg.w, tg.h);
    const needPath = mode === 'auto';
    const key = [a, b, tg.w / tg.h, needPath].join('|');
    if (key === stripKey) { drawStrip(); return; }
    stripKey = key; stripCtrl?.abort();
    const ctrl = stripCtrl = new AbortController();
    overlayFn ??= await subtitleOverlay(project);
    try {
      if (needPath) {
        stripStatus.textContent = 'Analiza kadru…';
        dlg.classList.add('kx-analyzing');
        const path = await analyzeReframe({ from: a, to: b, outW: tg.w, outH: tg.h, signal: ctrl.signal, renderFrame: opts.renderFrame,
          onProgress: (p, x) => { if (ctrl === stripCtrl) stripStatus.textContent = `Analiza kadru… ${Math.floor(p * 100)}%${x?.eta > 2 ? ` · ok. ${fmtDur(x.eta)}` : ''}`; } });
        if (ctrl !== stripCtrl) return;
        stripData = { thumbs: path.thumbs, path };
        stripStatus.textContent = path.faces ? 'Kadr podąża za wykrytymi twarzami, płynnie jak operator kamery.' : `Kadr podąża za głównym obiektem (ruch, kontrast)${hasFaceDetector() ? '' : ' – wykrywanie twarzy niedostępne w tej przeglądarce'}.`;
      } else {
        stripStatus.textContent = 'Przygotowanie podglądu…';
        const thumbs = await sampleThumbs({ from: a, to: b, n: 6, signal: ctrl.signal, renderFrame: opts.renderFrame });
        if (ctrl !== stripCtrl) return;
        stripData = { thumbs, path: null };
        stripStatus.textContent = mode === 'center' ? 'Stałe przycięcie – przesuń suwakiem, jeśli trzeba.' : mode === 'blur' ? 'Cały obraz na rozmytym tle.' : 'Cały obraz z pasami.';
      }
      drawStrip();
    } catch (e) {
      if (e?.name === 'AbortError') return;
      console.warn('[export] podgląd kadru', e);
      stripKey = ''; stripStatus.textContent = 'Nie udało się przygotować podglądu kadru: ' + (e?.message || e);
    } finally { if (ctrl === stripCtrl) dlg.classList.remove('kx-analyzing'); }
  }
  function drawStrip() {
    const tg = previewTarget();
    if (!tg || !stripData) return;
    const mode = fitFor(tg.w, tg.h);
    const H = 150, W = Math.round(H * tg.w / tg.h), dpr = Math.min(2, devicePixelRatio || 1);
    const fit = createFitter({ mode, outW: Math.round(W * dpr), outH: Math.round(H * dpr), offset: st.offset, path: mode === 'auto' ? stripData.path : null, overlay: overlayFn });
    const cells = stripData.thumbs.map(th => {
      const c = document.createElement('canvas'); c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
      c.style.width = W + 'px'; c.style.height = H + 'px';
      const g = c.getContext('2d'); g.drawImage(fit(th.image, th.t), 0, 0);
      if (st.safe && tg.preset?.safe) drawSafeZones(g, c.width, c.height, tg.preset.safe);
      const fig = h('figure', 'kx-thumb'); fig.append(c, h('figcaption', '', formatTC(th.t, project.fps)));
      return fig;
    });
    stripEl.replaceChildren(...cells);
  }

  // ── Wskazówki i limity platform
  function renderHints(len) {
    const box = $('.kx-hints'); box.replaceChildren();
    const list = st.batch ? PRESETS.filter(p => st.picked.has(p.id)) : [getPreset(st.presetId)].filter(p => p.id !== 'custom' && p.width === st.width && p.height === st.height);
    const add = (kind, html, action) => {
      const d = h('div', `kx-hint ${kind}`, html);
      if (action) { const b = h('button', 'kx-link', esc(action.label)); b.type = 'button'; b.addEventListener('click', action.run); d.append(' ', b); }
      box.append(d);
    };
    if (!st.batch && list[0]?.hint) add('info', esc(list[0].hint));
    for (const p of list) {
      const L = p.limit; if (!L) continue;
      if (len > L.max + 0.01) {
        add('warn', `<b>${esc(p.label)}:</b> materiał ma ${fmtDur(len)}, a limit to ${fmtDur(L.max)}. ${esc(L.note)}`,
          { label: `Eksportuj tylko pierwsze ${fmtDur(L.max)}`, run: () => { const [a] = currentRange(); st.range = 'part'; st.from = a; st.to = Math.min(duration, a + L.max); sync(); } });
      } else if (L.soft && len > L.soft + 0.01) add('info', `<b>${esc(p.label)}:</b> ${esc(L.note)}`);
    }
    const tg = previewTarget();
    if (tg && fitFor(tg.w, tg.h) === 'contain' && tg.w < tg.h) add('info', 'Poziomy obraz z pasami zajmie mały kawałek ekranu telefonu – <b>Auto-reframe</b> albo <b>Rozmyte tło</b> zwykle wyglądają lepiej.');
  }

  async function refreshSupport() {
    const tok = ++supportTok;
    const box = $('.kx-support');
    const res = await Promise.all(CODECS.map(c => codecSupport(c.id, st.width, st.height, Math.round(st.fps), st.bitrate)));
    const audio = await pickAudioCodec(project.sampleRate || 48000);
    if (tok !== supportTok) return;
    CODECS.forEach((c, i) => {
      const s = res[i], badge = dlg.querySelector(`[data-badge="${c.id}"]`);
      badge.className = 'kx-badge ' + (!s.supported ? 'no' : s.hardware ? 'hw' : 'sw');
      badge.textContent = !s.supported ? 'niedostępny' : s.hardware ? 'sprzętowo' : 'programowo';
    });
    const cur = res[CODECS.findIndex(c => c.id === st.codec)];
    const codecLabel = CODECS.find(c => c.id === st.codec).short;
    let html;
    if (!cur.supported) {
      html = `<span class="kx-dot no"></span>${codecLabel} nie jest obsługiwany w ${st.width}×${st.height} w tej przeglądarce.` +
        (cur.mode === 'cpu' ? ' Wybrano kodowanie na procesorze (Ustawienia → Renderowanie).' : cur.mode === 'gpu' ? ' Wybrano kodowanie tylko na karcie graficznej (Ustawienia → Renderowanie).' : '') +
        (st.codec !== 'h264' ? (st.codec === 'hevc' ? ' HEVC wymaga sprzętowego kodera w karcie graficznej (NVIDIA, AMD, Intel) albo Maca.' : '') + ' <button type="button" class="kx-link" data-act="to264">Użyj H.264</button>' : '');
    } else if (cur.hardware) {
      html = `<span class="kx-dot hw"></span>Koder sprzętowy (karta graficzna${gpuEncoderName() ? ' – ' + gpuEncoderName() : ''}) dostępny dla ${codecLabel}.`;
    } else {
      html = cur.mode === 'cpu'
        ? `<span class="kx-dot sw"></span>${codecLabel}: kodowanie na procesorze (Ustawienia → Renderowanie).`
        : `<span class="kx-dot sw"></span>${codecLabel}: koder programowy (procesor) – eksport zadziała, ale wolniej.`;
    }
    html += ` <span class="kx-audio">Dźwięk: ${audio ? (audio === 'aac' ? 'AAC 192 kb/s' : 'Opus 192 kb/s (brak AAC)') : 'brak kodera audio'}${mixer.hasAudio(...currentRange()) ? '' : ' · projekt bez dźwięku'}</span>`;
    box.innerHTML = html;
    box.querySelector('[data-act="to264"]')?.addEventListener('click', () => { st.codec = 'h264'; autoBitrate(); sync(); });
    $('[data-act="go"]').disabled = st.exporting || !cur.supported || !(currentRange()[1] - currentRange()[0] > 0) || (st.batch && !st.picked.size);
  }

  function currentRange() { return st.range === 'all' ? [0, duration] : [st.from, Math.min(st.to, duration)]; }

  // ── Eksport
  let ctrl = null, lastBlob = null, lastName = '';
  const prog = $('.kx-progress'), fill = $('.kx-fill'), pct = $('.kx-pct'), phase = $('.kx-phase'), eta = $('.kx-eta'), msg = $('.kx-msg');
  const goBtn = $('[data-act="go"]'), closeBtn = $('[data-act="close"]');

  const phaseText = p => p.phase === 'analyze' ? `Analiza kadru… ${Math.floor((p.sub || 0) * 100)}%` : p.phase === 'audio' ? (p.loudness ? 'Normalizacja głośności…' : 'Miksowanie dźwięku…') : p.phase === 'video' ? `Klatka ${p.frame} / ${p.total}${p.fps ? ` · ${p.fps.toFixed(1).replace('.', ',')} kl/s` : ''}${p.hardware ? ' · GPU' : ''}` : p.phase === 'finalize' ? 'Zapisywanie pliku…' : p.phase === 'done' ? 'Gotowe' : 'Przygotowanie…';

  // ── Normalizacja głośności
  const loudSel = q('loud');
  for (const t of LOUDNESS_TARGETS) { const o = h('option', '', esc(t.label)); o.value = t.id; loudSel.append(o); }
  loudSel.value = LOUDNESS_TARGETS.some(t => t.id === st.loud) ? st.loud : 'platform';
  loudSel.addEventListener('change', () => { st.loud = loudSel.value; localStorage.setItem('kadr.export.loudness', st.loud); syncLoud(); });
  function loudnessFor(preset) {
    if (st.loud === 'off') return null;
    const t = st.loud === 'platform' ? loudnessTargetForPreset(preset) : LOUDNESS_TARGETS.find(x => x.id === st.loud)?.lufs;
    return Number.isFinite(t) ? { target: t, truePeak: TRUE_PEAK_CEILING } : null;
  }
  function syncLoud() {
    const l = loudnessFor(getPreset(st.presetId));
    $('.kx-loud-note').textContent = l ? `${String(l.target).replace('-', '−')} LUFS, szczyty do ${String(TRUE_PEAK_CEILING).replace('-', '−')} dBTP` : 'bez zmian';
  }
  syncLoud();
  dlg.addEventListener('click', e => { if (e.target.closest('.kx-preset')) setTimeout(syncLoud); });

  async function startExport() {
    if (st.exporting) return;
    if (st.batch) return startBatch();
    const fileName = safeName(st.name) + '.mp4';
    // Okno zapisu trzeba otworzyć od razu w geście kliknięcia.
    let handle = null;
    if ('showSaveFilePicker' in window && !opts.noSavePicker) {
      try { handle = await window.showSaveFilePicker({ suggestedName: fileName, types: [{ description: 'Wideo MP4', accept: { 'video/mp4': ['.mp4'] } }] }); }
      catch (e) { if (e?.name === 'AbortError') return; handle = null; }
    }
    st.exporting = true; dlg.classList.add('kx-busy');
    msg.hidden = true; prog.hidden = false;
    goBtn.disabled = true; closeBtn.textContent = 'Przerwij';
    fill.style.width = '0%'; pct.textContent = '0%'; phase.textContent = 'Przygotowanie…'; eta.textContent = '';
    await pausePlayback();
    ctrl = new AbortController();
    const [from, to] = currentRange();
    try {
      const blob = await exportVideo({
        width: st.width, height: st.height, fps: st.fps, codec: st.codec, bitrate: st.bitrate, from, to,
        fit: fitFor(st.width, st.height), offsetX: st.offset, loudness: loudnessFor(getPreset(st.presetId)),
        signal: ctrl.signal, renderFrame: opts.renderFrame,
        onProgress: p => {
          fill.style.width = `${(p.progress * 100).toFixed(1)}%`;
          pct.textContent = `${Math.floor(p.progress * 100)}%`;
          phase.textContent = phaseText(p);
          eta.textContent = p.eta != null ? `pozostało ok. ${fmtDur(p.eta)}` : `${fmtDur(p.elapsed)}`;
        },
      });
      lastBlob = blob; lastName = fileName;
      let saved = false;
      if (handle) {
        try { const w = await handle.createWritable(); await w.write(blob); await w.close(); saved = true; }
        catch (e) { console.warn('[export] zapis przez File System Access nie powiódł się', e); }
      }
      if (!saved) download(blob, fileName);
      const info = blob.exportInfo || {};
      fill.style.width = '100%'; pct.textContent = '100%';
      phase.textContent = `Gotowe – ${fmtSize(blob.size)} w ${fmtDur(info.seconds)}`;
      eta.textContent = '';
      const chapMsg = await deliverChapters(safeName(st.name));
      const ld = info.loudness, lufs = v => fmtLufs(v);
      const loudTxt = ld && !ld.silent ? ` Głośność ${lufs(ld.before.integrated)} → ${lufs(ld.after.integrated)} LUFS${ld.limited ? `, limiter do ${ld.maxReductionDb.toFixed(1).replace('.', ',')} dB` : ''}${ld.capped ? ' (wzmocnienie ograniczone do +24 dB – materiał bardzo cichy)' : ''}.` : '';
      showMsg('ok', `Zapisano <b>${esc(saved ? handle.name : fileName)}</b>${saved ? '' : ' (pobieranie)'}. ${info.hardware ? 'Kodowanie sprzętowe.' : 'Kodowanie programowe.'}${loudTxt}${chapMsg} <button type="button" class="kx-link" data-act="again">Pobierz ponownie</button> <button type="button" class="kx-link" data-act="yt">Wyślij na YouTube…</button>`);
      msg.querySelector('[data-act="again"]')?.addEventListener('click', () => download(lastBlob, lastName));
      msg.querySelector('[data-act="yt"]')?.addEventListener('click', () => import('../youtube/dialog.js').then(m => m.openYouTubeDialog({ blob: lastBlob, fileName: lastName })));
      dlg.dispatchEvent(new CustomEvent('kadr:exported', { detail: { blob }, bubbles: true }));
    } catch (e) {
      if (e?.name === 'AbortError') { showMsg('warn', 'Eksport przerwany.'); prog.hidden = true; }
      else {
        console.error(e);
        showMsg('err', esc(e.message || String(e)) + (st.codec === 'hevc' ? ' <button type="button" class="kx-link" data-act="to264">Przełącz na H.264</button>' : ''));
        msg.querySelector('[data-act="to264"]')?.addEventListener('click', () => { st.codec = 'h264'; autoBitrate(); msg.hidden = true; sync(); });
        prog.hidden = true;
      }
    } finally {
      st.exporting = false; ctrl = null; dlg.classList.remove('kx-busy');
      closeBtn.textContent = 'Zamknij'; sync();
    }
  }
  // ── Eksport wielu platform po kolei
  async function startBatch() {
    const list = PRESETS.filter(p => st.picked.has(p.id) && p.id !== 'custom');
    if (!list.length) return;
    let dir = null;
    if ('showDirectoryPicker' in window && !opts.noSavePicker) {
      try { dir = await window.showDirectoryPicker({ id: 'kadr-export', mode: 'readwrite' }); }
      catch (e) { if (e?.name === 'AbortError') return; dir = null; }
    }
    st.exporting = true; dlg.classList.add('kx-busy');
    msg.hidden = true; prog.hidden = false;
    goBtn.disabled = true; closeBtn.textContent = 'Przerwij';
    fill.style.width = '0%'; pct.textContent = '0%'; eta.textContent = '';
    await pausePlayback();
    ctrl = new AbortController();
    const [from, to] = currentRange();
    const queue = $('.kx-queue'); queue.hidden = false;
    const rows = list.map(p => {
      const li = h('li', '', `<span class="kx-q-name">${esc(p.label)}</span><span class="kx-q-size">${p.width}×${p.height}</span><span class="kx-q-bar"><i></i></span><span class="kx-q-st">czeka</span>`);
      queue.append(li); return li;
    });
    const done = [], failed = [];
    let aborted = false;
    for (let i = 0; i < list.length; i++) {
      const p = list[i], row = rows[i], bar = row.querySelector('i'), stEl = row.querySelector('.kx-q-st');
      row.className = 'run'; stEl.textContent = '0%';
      let codec = st.codec;
      if (codec !== 'h264' && !(await codecSupport(codec, p.width, p.height, Math.round(st.fps), recommendedBitrate(p.width, p.height, st.fps, codec))).supported) codec = 'h264';
      const fileName = `${safeName(st.name)} - ${safeName(p.label)}.mp4`;
      try {
        const blob = await exportVideo({
          width: p.width, height: p.height, fps: st.fps, codec, bitrate: recommendedBitrate(p.width, p.height, st.fps, codec), from, to,
          fit: fitFor(p.width, p.height), offsetX: st.offset, loudness: loudnessFor(p), signal: ctrl.signal, renderFrame: opts.renderFrame,
          onProgress: x => {
            bar.style.width = `${(x.progress * 100).toFixed(1)}%`;
            stEl.textContent = x.phase === 'analyze' ? `kadr ${Math.floor((x.sub || 0) * 100)}%` : `${Math.floor(x.progress * 100)}%`;
            const tot = (i + x.progress) / list.length;
            fill.style.width = `${(tot * 100).toFixed(1)}%`; pct.textContent = `${Math.floor(tot * 100)}%`;
            phase.textContent = `${i + 1}/${list.length} · ${p.label} · ${phaseText(x)}`;
          },
        });
        let saved = false;
        if (dir) {
          try { const fh = await dir.getFileHandle(fileName, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close(); saved = true; }
          catch (e) { console.warn('[export] zapis do folderu', e); }
        }
        if (!saved) download(blob, fileName);
        bar.style.width = '100%'; row.className = 'ok'; stEl.textContent = `${fmtSize(blob.size)}${codec !== st.codec ? ' · H.264' : ''}`;
        done.push(fileName);
      } catch (e) {
        if (e?.name === 'AbortError') { aborted = true; row.className = 'err'; stEl.textContent = 'przerwano'; break; }
        console.error(e); row.className = 'err'; stEl.textContent = 'błąd'; row.title = e?.message || String(e); failed.push(p.label);
      }
    }
    st.exporting = false; ctrl = null; dlg.classList.remove('kx-busy');
    closeBtn.textContent = 'Zamknij';
    phase.textContent = aborted ? 'Przerwano' : 'Gotowe';
    if (!aborted) { fill.style.width = '100%'; pct.textContent = '100%'; }
    const chapMsg = done.length && !aborted ? await deliverChapters(safeName(st.name), dir) : '';
    showMsg(failed.length || aborted ? 'warn' : 'ok', `Zapisano ${done.length} z ${list.length} plików${dir ? ` w folderze <b>${esc(dir.name)}</b>` : ' (pobieranie)'}.` + (failed.length ? ` Błąd: ${esc(failed.join(', '))}.` : '') + chapMsg);
    sync();
  }

  function showMsg(kind, html) { msg.className = `kx-msg ${kind}`; msg.innerHTML = html; msg.hidden = false; }

  function close() {
    if (st.exporting) { ctrl?.abort(); return; }
    document.removeEventListener('keydown', onKey, true);
    clearTimeout(stripTimer); stripCtrl?.abort();
    overlay.remove(); openInstance = null;
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); if (!st.exporting) close(); }
    else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && !st.exporting) { e.preventDefault(); e.stopPropagation(); startExport(); }
    else e.stopPropagation(); // skróty edytora nie działają pod modalem
  }
  document.addEventListener('keydown', onKey, true);
  $('.kx-x').addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  goBtn.addEventListener('click', startExport);
  // ── Kolejka renderowania: migawka projektu + ustawienia; render w tle, okno można zamknąć
  const queueBtn = $('[data-act="queue"]');
  queueBtn.addEventListener('click', async () => {
    if (st.exporting) return;
    const Q = await import('./queue.js');
    const [from, to] = currentRange();
    const list = st.batch ? PRESETS.filter(p => st.picked.has(p.id) && p.id !== 'custom') : [null];
    for (const p of list) {
      const W = p ? p.width : st.width, H = p ? p.height : st.height;
      const codec = st.codec;
      Q.enqueue({
        label: p ? p.label : `${W}×${H}`,
        fileName: p ? `${safeName(st.name)} - ${safeName(p.label)}.mp4` : safeName(st.name) + '.mp4',
        opts: { width: W, height: H, fps: st.fps, codec, bitrate: p ? recommendedBitrate(W, H, st.fps, codec) : st.bitrate, from, to, fit: fitFor(W, H), offsetX: st.offset, loudness: loudnessFor(p || getPreset(st.presetId)) },
      });
    }
    const n = Q.pending().length;
    showMsg('ok', `Dodano do kolejki (${list.length}). W kolejce: <b>${n}</b>. <button type="button" class="kx-link" data-act="qstart">Renderuj kolejkę teraz</button> · <button type="button" class="kx-link" data-act="qopen">Pokaż kolejkę</button>`);
    msg.querySelector('[data-act="qstart"]')?.addEventListener('click', async () => { if (await Q.startQueue()) { close(); Q.openQueueDialog(); } });
    msg.querySelector('[data-act="qopen"]')?.addEventListener('click', () => { close(); Q.openQueueDialog(); });
  });
  overlay.addEventListener('pointerdown', e => { if (e.target === overlay && !st.exporting) close(); });

  sync();
  requestAnimationFrame(() => { overlay.classList.add('in'); goBtn.focus(); });
  openInstance = { close, focus: () => goBtn.focus(), element: dlg, start: startExport, state: st, sync, chapters: () => (chaptersOn() ? chapterResult() : null) };
  return openInstance;
}

function selectionRange() {
  const ids = store.selection || [];
  if (!ids.length) return null;
  let a = Infinity, b = -Infinity;
  for (const id of ids) { const c = store.findClip(id)?.clip; if (c) { a = Math.min(a, c.start); b = Math.max(b, clipEnd(c)); } }
  return isFinite(a) && b > a ? { from: a, to: b } : null;
}

async function pausePlayback() {
  if (!store.playing && !mixer.isRunning()) return;
  try { const m = await import('../engine/player.js'); m.player?.pause?.(); } catch { /* brak silnika */ }
  if (mixer.isRunning()) mixer.stop();
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
