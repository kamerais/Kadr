// Kadr – okno eksportu (moduł E). Otwierane w #modal-root.
import { store } from '../core/store.js';
import { projectDuration, clipEnd } from '../core/model.js';
import { PRESETS, CODECS, FPS_OPTIONS, RESOLUTIONS, DEFAULT_PRESET_ID, getPreset, recommendedBitrate } from './presets.js';
import { exportVideo, codecSupport, pickAudioCodec } from './exporter.js';
import { mixer } from '../audio/mixer.js';
import { ensureExportCss } from './style.js';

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
        <div class="kx-field"><span>Bitrate <em class="kx-rec"></em></span>
          <div class="kx-inline kx-bitrate"><input type="range" min="1" max="120" step="0.5" data-k="br"><input type="number" class="kx-input kx-num" min="1" max="200" step="0.5" data-k="brn"><span class="kx-unit">Mb/s</span></div>
        </div>
        <div class="kx-field"><span>Zakres</span>
          <div class="kx-seg" data-k="range">
            <button type="button" data-v="all">Całość</button><button type="button" data-v="part">Od – do</button>
          </div>
          <div class="kx-grid kx-rangebox">
            <label class="kx-field"><span>Od</span><input type="text" class="kx-input kx-tc" data-k="from"></label>
            <label class="kx-field"><span>Do</span><input type="text" class="kx-input kx-tc" data-k="to"></label>
          </div>
        </div>
        <div class="kx-summary"></div>
      </div>
    </div>
    <div class="kx-progress" hidden>
      <div class="kx-bar"><div class="kx-fill"></div></div>
      <div class="kx-stats"><span class="kx-pct">0%</span><span class="kx-phase">Przygotowanie…</span><span class="kx-eta"></span></div>
    </div>
    <div class="kx-msg" hidden></div>
    <footer class="kx-foot">
      <span class="kx-foot-info"></span>
      <button type="button" class="kx-btn kx-ghost" data-act="close">Anuluj</button>
      <button type="button" class="kx-btn kx-primary" data-act="go">Eksportuj</button>
    </footer>`;
  root.append(overlay);
  const $ = s => dlg.querySelector(s);
  const q = k => dlg.querySelector(`[data-k="${k}"]`);

  // Presety pogrupowane wg platformy
  const nav = $('.kx-presets');
  let lastPlatform = null;
  for (const p of PRESETS) {
    if (p.platform !== lastPlatform) { nav.append(h('div', 'kx-group', esc(p.platform))); lastPlatform = p.platform; }
    const b = h('button', 'kx-preset', `<span class="kx-shape" style="--ar:${p.width / p.height}"></span><span class="kx-pl">${esc(p.label)}</span><span class="kx-pd">${p.id === 'custom' ? 'rozmiar, fps, bitrate' : `${p.width}×${p.height}`}</span>`);
    b.type = 'button'; b.dataset.id = p.id;
    b.addEventListener('click', () => { if (st.exporting) return; applyPreset(p.id); });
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
    $('[data-act="go"]').disabled = st.exporting || !(len > 0);
    refreshSupport();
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
        (st.codec === 'hevc' ? ' HEVC wymaga Chrome/Edge na Windows ze sprzętowym koderem (np. NVENC w RTX). <button type="button" class="kx-link" data-act="to264">Użyj H.264</button>' : '');
    } else if (cur.hardware) {
      html = `<span class="kx-dot hw"></span>Koder sprzętowy (GPU / NVENC) dostępny dla ${codecLabel}.`;
    } else {
      html = `<span class="kx-dot sw"></span>${codecLabel}: koder programowy – eksport zadziała, ale wolniej.`;
    }
    html += ` <span class="kx-audio">Dźwięk: ${audio ? (audio === 'aac' ? 'AAC 192 kb/s' : 'Opus 192 kb/s (brak AAC)') : 'brak kodera audio'}${mixer.hasAudio(...currentRange()) ? '' : ' · projekt bez dźwięku'}</span>`;
    box.innerHTML = html;
    box.querySelector('[data-act="to264"]')?.addEventListener('click', () => { st.codec = 'h264'; autoBitrate(); sync(); });
    $('[data-act="go"]').disabled = st.exporting || !cur.supported || !(currentRange()[1] - currentRange()[0] > 0);
  }

  function currentRange() { return st.range === 'all' ? [0, duration] : [st.from, Math.min(st.to, duration)]; }

  // ── Eksport
  let ctrl = null, lastBlob = null, lastName = '';
  const prog = $('.kx-progress'), fill = $('.kx-fill'), pct = $('.kx-pct'), phase = $('.kx-phase'), eta = $('.kx-eta'), msg = $('.kx-msg');
  const goBtn = $('[data-act="go"]'), closeBtn = $('[data-act="close"]');

  async function startExport() {
    if (st.exporting) return;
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
        signal: ctrl.signal, renderFrame: opts.renderFrame,
        onProgress: p => {
          fill.style.width = `${(p.progress * 100).toFixed(1)}%`;
          pct.textContent = `${Math.floor(p.progress * 100)}%`;
          phase.textContent = p.phase === 'audio' ? 'Miksowanie dźwięku…' : p.phase === 'video' ? `Klatka ${p.frame} / ${p.total}${p.fps ? ` · ${p.fps.toFixed(1).replace('.', ',')} kl/s` : ''}${p.hardware ? ' · GPU' : ''}` : p.phase === 'finalize' ? 'Zapisywanie pliku…' : p.phase === 'done' ? 'Gotowe' : 'Przygotowanie…';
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
      showMsg('ok', `Zapisano <b>${esc(saved ? handle.name : fileName)}</b>${saved ? '' : ' (pobieranie)'}. ${info.hardware ? 'Kodowanie sprzętowe.' : 'Kodowanie programowe.'} <button type="button" class="kx-link" data-act="again">Pobierz ponownie</button>`);
      msg.querySelector('[data-act="again"]')?.addEventListener('click', () => download(lastBlob, lastName));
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
  function showMsg(kind, html) { msg.className = `kx-msg ${kind}`; msg.innerHTML = html; msg.hidden = false; }

  function close() {
    if (st.exporting) { ctrl?.abort(); return; }
    document.removeEventListener('keydown', onKey, true);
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
  overlay.addEventListener('pointerdown', e => { if (e.target === overlay && !st.exporting) close(); });

  sync();
  requestAnimationFrame(() => { overlay.classList.add('in'); goBtn.focus(); });
  openInstance = { close, focus: () => goBtn.focus(), element: dlg, start: startExport, state: st };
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
