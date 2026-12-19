// Kadr – panel „Napisy”: włączenie (domyślnie wyłączone), rozpoznawanie mowy, style, edycja plansz, SRT/VTT.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { projectDuration, clipEnd } from '../core/model.js';
import { h, rafBatch } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { button, iconButton, select, segmented, slider, toast, confirmDialog } from '../ui/widgets.js';
import { SUBTITLE_STYLES, styleById, cueWords, SUBTITLE_TEMPLATES } from '../templates/t-subtitle.js';
import {
  ensureSubs, subtitleTrack, subtitleClips, ensureSubtitleTrack, wordsToCues, replaceCues, lookParams, retimeWords, clipName,
  normalizeSubtitleClips, toSRT, toVTT, parseSubtitleFile, clipFromCue,
} from './model.js';
import { ENGINES, LANGUAGES, KEY_STORAGE, audibleTracks, transcribe, mockEnabled } from './engines.js';

let cssDone = false;
function ensureCss() {
  if (cssDone) return; cssDone = true;
  const href = new URL('../../css/subs.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel=stylesheet]')].some(l => l.href === href)) return;
  document.head.append(h('link', { rel: 'stylesheet', href }));
}

// ───────────────────────── inicjalizacja (bez UI) ─────────────────────────
let inited = false;
/** Wołane raz przy starcie: uzupełnia project.subtitles i poprawia czasy słów po cięciu klipów napisów. */
export function initSubtitles() {
  if (inited) return; inited = true;
  ensureSubs(store.project);
  bus.on('project:changed', ({ reason }) => {
    if (reason === 'live') return;
    ensureSubs(store.project);
    if (normalizeSubtitleClips(store.project)) bus.emit('render:request');
  });
}

// ───────────────────────── stan zadania (przeżywa przełączenie zakładek) ─────────────────────────
const job = { running: false, ctrl: null, phase: '', progress: 0, text: '' };
const jobListeners = new Set();
const setJob = patch => { Object.assign(job, patch); jobListeners.forEach(f => f()); };
const ui = { range: 'all', tracks: null, tracksFor: null, find: '', repl: '' };

const PHASES = {
  audio: 'Przygotowanie dźwięku…', load: 'Wczytywanie modelu…', download: 'Pobieranie modelu (tylko za pierwszym razem)…',
  init: 'Uruchamianie modelu na karcie graficznej…', fallback: 'Brak WebGPU – liczenie na procesorze (wolniej)…', 'model-ready': 'Model gotowy',
  upload: 'Wysyłanie dźwięku do ElevenLabs…', transcribe: 'Rozpoznawanie mowy…',
};
const fmtMB = b => (b / 1e6 >= 1000 ? (b / 1e9).toFixed(2).replace('.', ',') + ' GB' : Math.round(b / 1e6) + ' MB');

function selectionRange() {
  let a = Infinity, b = -Infinity;
  for (const id of store.selection) {
    const f = store.findClip(id);
    if (!f || f.track.role === 'subtitles') continue;
    a = Math.min(a, f.clip.start); b = Math.max(b, clipEnd(f.clip));
  }
  return isFinite(a) && b > a ? [a, b] : null;
}

async function generate() {
  if (job.running) return;
  const p = store.project, subs = ensureSubs(p);
  const range = ui.range === 'sel' ? selectionRange() : [0, projectDuration(p)];
  if (!range) { toast('Zaznacz na osi czasu klipy z mową albo wybierz „Całość”', { kind: 'warn' }); return; }
  const tracks = audibleTracks(p);
  const ids = (ui.tracks || tracks.map(t => t.id)).filter(id => tracks.some(t => t.id === id));
  if (!ids.length) { toast('Brak ścieżek z dźwiękiem do rozpoznania', { kind: 'warn' }); return; }
  const [from, to] = range;
  const existing = subtitleClips(p).filter(c => clipEnd(c) > from && c.start < to);
  if (existing.length && !(await confirmDialog('Zastąpić napisy?', `W wybranym zakresie jest ${existing.length} plansz. Nowe rozpoznanie je zastąpi (Ctrl+Z cofa).`, 'Zastąp'))) return;
  const engine = ENGINES.find(e => e.id === subs.engine) || ENGINES[0];
  if (engine.id === 'elevenlabs' && !mockEnabled() && !localStorage.getItem(KEY_STORAGE)) { toast('Wpisz klucz API ElevenLabs', { kind: 'warn' }); return; }
  const ctrl = new AbortController();
  setJob({ running: true, ctrl, phase: 'audio', progress: 0, text: PHASES.audio });
  const t0 = performance.now();
  try {
    const words = await transcribe({
      engineId: engine.id, language: subs.language, from, to, trackIds: ids, signal: ctrl.signal,
      onProgress: m => {
        let text = PHASES[m.phase] || '';
        let progress = job.progress;
        if (m.phase === 'download') { progress = m.progress ?? 0; if (m.total) text += ` ${fmtMB(m.loaded)} / ${fmtMB(m.total)}`; }
        if (m.phase === 'transcribe') { progress = m.progress ?? 0; if (m.chunks) text = `Rozpoznawanie mowy – fragment ${m.chunk} z ${m.chunks}${m.device === 'wasm' ? ' (procesor)' : m.device === 'webgpu' ? ' (GPU)' : ''}`; }
        if (m.phase === 'audio' || m.phase === 'load' || m.phase === 'init') progress = 0;
        setJob({ phase: m.phase, progress, text });
      },
    });
    if (!words.length) { toast('Nie rozpoznano mowy w wybranym zakresie', { kind: 'warn', ms: 4000 }); return; }
    const cues = wordsToCues(words, subs.style);
    store.update(pp => { const s = ensureSubs(pp); s.enabled = true; const tr = replaceCues(pp, cues, from, to, lookParams(s)); tr.hidden = false; }, 'subtitles-generate');
    const sec = Math.round((performance.now() - t0) / 1000);
    toast(`Gotowe: ${cues.length} plansz, ${words.length} słów (${sec} s). Sprawdź i popraw tekst na liście.`, { kind: 'ok', ms: 4200 });
  } catch (e) {
    if (e?.name === 'AbortError') toast('Przerwano rozpoznawanie mowy');
    else { console.error('[napisy]', e); toast('Rozpoznawanie mowy nie powiodło się: ' + (e?.message || e), { kind: 'error', ms: 7000 }); }
  } finally { setJob({ running: false, ctrl: null, phase: '', progress: 0, text: '' }); }
}

// ───────────────────────── zmiany wyglądu ─────────────────────────
const LOOK_KEYS = ['style', 'position', 'size', 'color', 'accent', 'upper'];
/** Zmienia wygląd wszystkich plansz (i ustawienia projektu). Zmiana trybu stylu (np. klasyczne → krótkie) dzieli słowa na nowo. */
function setLook(patch, { live = false } = {}) {
  const apply = pp => {
    const s = ensureSubs(pp);
    const oldMode = styleById(s.style).mode;
    Object.assign(s, patch);
    const clips = subtitleClips(pp);
    if ('style' in patch && styleById(s.style).mode !== oldMode && clips.length) {
      const words = clips.flatMap(c => cueWords(c.params, c.duration).map(w => ({ w: w.w, s: w.s + c.start, e: w.e + c.start })));
      replaceCues(pp, wordsToCues(words, s.style), 0, Infinity, lookParams(s));
      return true;
    }
    for (const c of clips) for (const k of Object.keys(patch)) if (LOOK_KEYS.includes(k)) c.params[k] = patch[k];
    return false;
  };
  if (live) { store.live(apply); return; }
  let resplit = false;
  store.update(pp => { resplit = apply(pp); }, 'subtitles-style');
  if (resplit) toast('Słowa podzielono na nowo pod ten styl (Ctrl+Z cofa)');
}

// ───────────────────────── edycja plansz ─────────────────────────
const findSub = (pp, id) => subtitleTrack(pp)?.clips.find(c => c.id === id);
function setText(id, text) {
  store.update(pp => { const c = findSub(pp, id); if (!c) return; c.params.words = retimeWords(cueWords(c.params, c.duration), text, c.duration); c.params.text = text.replace(/\s+/g, ' ').trim(); c.name = clipName(c.params.text); }, 'subtitle-text');
}
function setTimes(id, start, end) {
  store.update(pp => {
    const c = findSub(pp, id); if (!c) return;
    start = Math.max(0, start); end = Math.max(start + 0.1, end);
    const shift = c.start - start;
    const ws = cueWords(c.params, c.duration).map(w => ({ w: w.w, s: Math.max(0, +(w.s + shift).toFixed(3)), e: +(w.e + shift).toFixed(3) }));
    c.start = start; c.duration = +(end - start).toFixed(3);
    c.params.words = ws;
    subtitleTrack(pp).clips.sort((a, b) => a.start - b.start);
  }, 'subtitle-time');
}
function splitCue(id, wordIndex) {
  let newId = null;
  store.update(pp => {
    const tr = subtitleTrack(pp), c = findSub(pp, id); if (!c) return;
    const ws = cueWords(c.params, c.duration);
    if (ws.length < 2) return;
    const k = Math.min(ws.length - 1, Math.max(1, wordIndex ?? Math.ceil(ws.length / 2)));
    const cut = Math.max(0.05, Math.min(c.duration - 0.05, (ws[k - 1].e + ws[k].s) / 2));
    const right = clipFromCue({ start: c.start + cut, end: clipEnd(c), text: ws.slice(k).map(w => w.w).join(' '), words: ws.slice(k).map(w => ({ w: w.w, s: Math.max(0, +(w.s - cut).toFixed(3)), e: +(w.e - cut).toFixed(3) })) },
      Object.fromEntries(LOOK_KEYS.map(key => [key, c.params[key]])));
    c.duration = +cut.toFixed(3);
    c.params.words = ws.slice(0, k); c.params.text = ws.slice(0, k).map(w => w.w).join(' '); c.name = clipName(c.params.text);
    tr.clips.splice(tr.clips.indexOf(c) + 1, 0, right); newId = right.id;
  }, 'subtitle-split');
  return newId;
}
function mergeNext(id) {
  store.update(pp => {
    const tr = subtitleTrack(pp); const list = subtitleClips(pp);
    const i = list.findIndex(c => c.id === id), c = list[i], n = list[i + 1];
    if (!c || !n) return;
    const off = n.start - c.start;
    const ws = [...cueWords(c.params, c.duration), ...cueWords(n.params, n.duration).map(w => ({ w: w.w, s: +(w.s + off).toFixed(3), e: +(w.e + off).toFixed(3) }))];
    c.duration = +(clipEnd(n) - c.start).toFixed(3);
    c.params.words = ws; c.params.text = ws.map(w => w.w).join(' '); c.name = clipName(c.params.text);
    tr.clips.splice(tr.clips.indexOf(n), 1);
  }, 'subtitle-merge');
}
function deleteCue(id) { store.update(pp => { const tr = subtitleTrack(pp); if (tr) tr.clips = tr.clips.filter(c => c.id !== id); }, 'subtitle-delete'); }
function replaceAll(find, repl) {
  if (!find) return 0;
  const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  let n = 0;
  store.update(pp => {
    for (const c of subtitleClips(pp)) {
      const t = String(c.params.text || '');
      if (!re.test(t)) continue; re.lastIndex = 0;
      const nt = t.replace(re, () => { n++; return repl; }).replace(/\s+/g, ' ').trim();
      c.params.words = retimeWords(cueWords(c.params, c.duration), nt, c.duration); c.params.text = nt; c.name = clipName(nt);
    }
  }, 'subtitle-replace');
  return n;
}

// ───────────────────────── pliki ─────────────────────────
const safeName = s => (s || 'napisy').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'napisy';
function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function exportFile(kind) {
  const clips = subtitleClips(store.project);
  if (!clips.length) { toast('Brak napisów do zapisania', { kind: 'warn' }); return; }
  const base = safeName(store.project.name);
  if (kind === 'vtt') download(toVTT(clips), base + '.vtt', 'text/vtt');
  else download('\uFEFF' + toSRT(clips), base + '.srt', 'application/x-subrip');
}
export async function importSubtitleText(text) {
  const cues = parseSubtitleFile(text);
  if (!cues.length) { toast('Nie znaleziono napisów w pliku (obsługiwane: SRT, VTT)', { kind: 'error' }); return 0; }
  const had = subtitleClips(store.project).length;
  if (had && !(await confirmDialog('Wczytać napisy z pliku?', `Obecne ${had} plansz zostanie zastąpionych (Ctrl+Z cofa).`, 'Zastąp'))) return 0;
  store.update(pp => {
    const s = ensureSubs(pp); s.enabled = true;
    const tr = replaceCues(pp, cues.map(c => ({ ...c, words: retimeWords([], c.text, c.end - c.start) })), 0, Infinity, lookParams(s));
    tr.hidden = false;
  }, 'subtitles-import');
  toast(`Wczytano ${cues.length} plansz`, { kind: 'ok' });
  return cues.length;
}
function importFile() {
  const inp = h('input', { type: 'file', accept: '.srt,.vtt,text/vtt,application/x-subrip' });
  inp.onchange = async () => { const f = inp.files[0]; if (f) await importSubtitleText(await f.text()); };
  inp.click();
}

// ───────────────────────── podgląd stylu ─────────────────────────
const SAMPLE = { text: 'Tak wyglądają Twoje napisy', words: [{ w: 'Tak', s: 0.1, e: 0.4 }, { w: 'wyglądają', s: 0.45, e: 1.0 }, { w: 'Twoje', s: 1.05, e: 1.4 }, { w: 'napisy', s: 1.45, e: 2.0 }] };
const tpl = SUBTITLE_TEMPLATES[0];
function drawStylePreview(cv, styleId, t, look) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#2b3a4d'); g.addColorStop(1, '#1b1d26');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.beginPath(); ctx.arc(W * 0.3, H * 0.35, H * 0.5, 0, Math.PI * 2); ctx.fill();
  const params = { ...SAMPLE, style: styleId, position: 'srodek', size: styleById(styleId).mode === 'classic' ? 230 : 140, color: look.color || '', accent: look.accent || '', upper: look.upper || 'styl' };
  ctx.save(); tpl.draw(ctx, { t, duration: 2.3, w: W, h: H, params }); ctx.restore();
}

// ───────────────────────── panel ─────────────────────────
const fmtT = t => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0').replace('.', ',')}`; };
const parseT = str => {
  const m = /^\s*(?:(\d+):)?(\d+(?:[.,]\d+)?)\s*$/.exec(String(str));
  return m ? (+(m[1] || 0)) * 60 + parseFloat(m[2].replace(',', '.')) : NaN;
};

/** Panel napisów (lewy panel). */
export function renderSubtitlesPanel(el) {
  ensureCss(); initSubtitles();
  el.classList.add('ks-panel');
  const offs = [];
  const alive = () => el.isConnected;
  const on = (evt, fn) => { const off = bus.on(evt, (...a) => { if (!alive()) { off(); return; } fn(...a); }); offs.push(off); };
  const jobFn = () => { if (!alive()) { jobListeners.delete(jobFn); return; } renderJob(); };
  jobListeners.add(jobFn);

  const head = h('div.ks-head');
  const body = h('div.ks-body');
  el.replaceChildren(head, body);
  let jobBox = null, listEl = null, countEl = null, previews = [];

  function render() {
    const p = store.project, subs = ensureSubs(p);
    const enabledToggle = h('label.k-toggle.ks-enable', h('input', { type: 'checkbox', checked: subs.enabled, on: { change: e => toggleEnabled(e.target.checked) } }),
      h('span.k-toggle-track', h('span.k-toggle-knob')), h('span.k-toggle-label', 'Napisy w projekcie'));
    head.replaceChildren(h('div.ks-title', icon('captions', 16), h('span', 'Napisy')), enabledToggle);
    previews = [];
    if (!subs.enabled) {
      const n = subtitleClips(p).length;
      body.replaceChildren(h('div.ks-off',
        h('div.ks-off-ic', icon('captions', 30)),
        h('strong', 'Napisy są wyłączone'),
        h('p', 'Kadr niczego nie rozpoznaje sam. Włącz napisy, aby wygenerować je z mowy (lokalnie albo w chmurze), wczytać plik SRT lub wpisać ręcznie.'),
        n ? h('p.ks-muted', `Projekt ma ${n} ukrytych plansz – po włączeniu znów będą widoczne.`) : null,
        button('Włącz napisy', () => toggleEnabled(true), { variant: 'primary', icon: 'captions' })));
      return;
    }
    body.replaceChildren(renderGenerate(p, subs), renderStyle(p, subs), renderList(p));
    renderJob();
  }

  function toggleEnabled(v) {
    store.update(pp => { ensureSubs(pp).enabled = v; const tr = subtitleTrack(pp); if (tr) tr.hidden = !v; }, 'subtitles-enable');
  }

  // — rozpoznawanie
  function renderGenerate(p, subs) {
    const engine = ENGINES.find(e => e.id === subs.engine) || ENGINES[0];
    const setSubs = patch => store.update(pp => Object.assign(ensureSubs(pp), patch), 'subtitles-settings');
    const sec = h('section.ks-sec');
    const tracks = audibleTracks(p);
    if (ui.tracksFor !== p.id || !ui.tracks) { ui.tracks = tracks.map(t => t.id); ui.tracksFor = p.id; }
    const keyIn = h('input.k-input', { type: 'password', placeholder: 'Klucz API ElevenLabs', value: localStorage.getItem(KEY_STORAGE) || '', autocomplete: 'off', spellcheck: false });
    keyIn.addEventListener('keydown', e => e.stopPropagation());
    keyIn.addEventListener('change', () => { const v = keyIn.value.trim(); v ? localStorage.setItem(KEY_STORAGE, v) : localStorage.removeItem(KEY_STORAGE); toast(v ? 'Zapisano klucz ElevenLabs na tym komputerze' : 'Usunięto klucz'); });
    jobBox = h('div.ks-job');
    sec.append(...[
      h('h3.ks-h', 'Rozpoznawanie mowy'),
      select({ label: 'Silnik', value: engine.id, options: ENGINES.map(e => ({ value: e.id, label: e.label })), onChange: v => setSubs({ engine: v }) }),
      h('p.ks-note', engine.note),
      engine.id === 'elevenlabs' ? h('div.k-field', keyIn, h('p.ks-note', 'Klucz zostaje tylko na tym komputerze. Utworzysz go w ustawieniach konta ElevenLabs (zakładka API Keys).')) : null,
      h('div.ks-grid2',
        select({ label: 'Język mowy', value: subs.language, options: LANGUAGES.map(([value, label]) => ({ value, label })), onChange: v => setSubs({ language: v }) }),
        h('div.k-field', h('label.k-label', 'Zakres'), segmented({ value: ui.range, options: [{ value: 'all', label: 'Całość' }, { value: 'sel', label: 'Zaznaczone' }], onChange: v => { ui.range = v; } }))),
      tracks.length > 1 ? h('div.k-field', h('label.k-label', 'Ścieżki z mową (odznacz muzykę)'),
        h('div.ks-tracks', tracks.map(t => h('label.ks-check', h('input', { type: 'checkbox', checked: ui.tracks.includes(t.id), on: { change: e => { ui.tracks = e.target.checked ? [...new Set([...ui.tracks, t.id])] : ui.tracks.filter(x => x !== t.id); } } }), h('span', t.name))))) : null,
      jobBox].filter(Boolean));
    return sec;
  }
  function renderJob() {
    if (!jobBox?.isConnected) return;
    if (job.running) {
      jobBox.replaceChildren(
        h('div.ks-prog', h('div.ks-prog-bar', { style: { width: (job.progress * 100).toFixed(1) + '%' } }), job.phase === 'load' || job.phase === 'init' || job.phase === 'audio' || job.phase === 'upload' ? h('div.ks-prog-indet') : null),
        h('div.ks-prog-row', h('span.ks-prog-text', job.text || 'Pracuję…'), button('Przerwij', () => job.ctrl?.abort(), { variant: 'ghost', small: true, icon: 'close' })));
    } else {
      jobBox.replaceChildren(button(mockEnabled() ? 'Generuj napisy (tryb testowy)' : 'Generuj napisy z mowy', generate, { variant: 'primary', icon: 'sparkles' }));
    }
  }

  // — styl
  function renderStyle(p, subs) {
    const sec = h('section.ks-sec');
    const grid = h('div.ks-styles');
    for (const st of SUBTITLE_STYLES) {
      const cv = h('canvas.ks-style-cv', { width: 320, height: 180 });
      const card = h('button.ks-style', { type: 'button', title: st.desc, class: st.id === subs.style ? 'on' : null }, cv, h('span.ks-style-name', st.label));
      card.addEventListener('click', () => setLook({ style: st.id }));
      let raf = 0, t0 = 0;
      const loop = now => { const t = ((now - t0) / 1000) % 2.6; drawStylePreview(cv, st.id, t, subs); raf = requestAnimationFrame(loop); };
      card.addEventListener('pointerenter', () => { t0 = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); });
      card.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); drawStylePreview(cv, st.id, 1.2, subs); });
      drawStylePreview(cv, st.id, 1.2, subs);
      previews.push(() => drawStylePreview(cv, st.id, 1.2, ensureSubs(store.project)));
      grid.append(card);
    }
    const colorIn = (key, label, def) => {
      const inp = h('input.ks-color', { type: 'color', value: subs[key] || def, title: label });
      let g = false;
      inp.addEventListener('input', () => { if (!g) { store.beginGesture(); g = true; } setLook({ [key]: inp.value }, { live: true }); });
      inp.addEventListener('change', () => {
        setLook({ [key]: inp.value }, { live: true });
        if (g) { store.commitGesture(); g = false; }
        bus.emit('project:changed', { reason: 'gesture' });
      });
      const reset = iconButton('reset', () => setLook({ [key]: '' }), { title: 'Kolor ze stylu', size: 13 });
      return h('div.ks-colorfield', h('span.k-label', label), h('div.ks-colorrow', inp, subs[key] ? reset : h('span.ks-muted', 'ze stylu')));
    };
    const st = styleById(subs.style);
    let sizeStart = false;
    sec.append(
      h('h3.ks-h', 'Styl', h('span.ks-h-sub', 'dla wszystkich plansz')),
      grid,
      h('div.k-field', h('label.k-label', 'Położenie'), segmented({ value: subs.position, options: [{ value: 'gora', label: 'Góra' }, { value: 'srodek', label: 'Środek' }, { value: 'dol', label: 'Dół' }], onChange: v => setLook({ position: v }) })),
      slider({ label: 'Wielkość', min: 40, max: 200, step: 1, value: subs.size, defaultValue: 100, format: v => Math.round(v) + '%',
        onStart: () => { sizeStart = true; store.beginGesture(); }, onInput: v => setLook({ size: Math.round(v) }, { live: true }),
        onCommit: () => { if (sizeStart) { store.commitGesture(); sizeStart = false; bus.emit('project:changed', { reason: 'gesture' }); } } }),
      h('div.ks-grid3',
        colorIn('color', 'Tekst', st.color), colorIn('accent', 'Wyróżnienie', st.accent),
        select({ label: 'Wersaliki', value: subs.upper || 'styl', options: [{ value: 'styl', label: 'Jak w stylu' }, { value: 'tak', label: 'Tak' }, { value: 'nie', label: 'Nie' }], onChange: v => setLook({ upper: v }) })));
    return sec;
  }

  // — lista plansz
  function renderList(p) {
    const sec = h('section.ks-sec.ks-list-sec');
    const clips = subtitleClips(p);
    countEl = h('span.ks-h-sub', `${clips.length}`);
    const findIn = h('input.k-input', { type: 'text', placeholder: 'Znajdź', value: ui.find });
    const replIn = h('input.k-input', { type: 'text', placeholder: 'Zamień na', value: ui.repl });
    for (const i of [findIn, replIn]) i.addEventListener('keydown', e => e.stopPropagation());
    findIn.addEventListener('input', () => { ui.find = findIn.value; markFind(); });
    replIn.addEventListener('input', () => { ui.repl = replIn.value; });
    const doRepl = () => { const n = replaceAll(ui.find, ui.repl); toast(n ? `Zamieniono ${n}×` : 'Nie znaleziono', { kind: n ? 'ok' : 'warn' }); };
    listEl = h('div.ks-list', { role: 'list' });
    fillList(clips);
    sec.append(...[
      h('h3.ks-h', 'Plansze', countEl),
      clips.length ? h('div.ks-find', findIn, replIn, button('Zamień', doRepl, { small: true })) : null,
      listEl,
      h('div.ks-actions',
        button('Dodaj planszę', addCueAtPlayhead, { small: true, icon: 'plus', title: 'Nowa plansza w miejscu głowicy' }),
        button('Wczytaj SRT/VTT', importFile, { small: true, icon: 'import' }),
        button('Zapisz SRT', () => exportFile('srt'), { small: true, icon: 'export' }),
        button('VTT', () => exportFile('vtt'), { small: true, title: 'Zapisz WebVTT' }),
        clips.length ? button('Usuń wszystkie', async () => { if (await confirmDialog('Usunąć wszystkie napisy?', 'Plansze znikną z osi czasu (Ctrl+Z cofa).', 'Usuń', { danger: true })) store.update(pp => { const tr = subtitleTrack(pp); if (tr) tr.clips = []; }, 'subtitles-clear'); }, { small: true, variant: 'ghost', icon: 'trash' }) : null)].filter(Boolean));
    return sec;
  }
  function addCueAtPlayhead() {
    const t = store.playhead;
    let id = null;
    store.update(pp => {
      const s = ensureSubs(pp); const tr = ensureSubtitleTrack(pp); tr.hidden = false;
      const next = tr.clips.filter(c => c.start > t + 1e-3).sort((a, b) => a.start - b.start)[0];
      if (tr.clips.some(c => c.start <= t + 1e-3 && clipEnd(c) > t + 0.05)) return;
      const end = Math.min(t + 2.5, next ? next.start : Infinity);
      if (end - t < 0.2) return;
      const c = clipFromCue({ start: t, end, text: 'Nowy napis', words: [] }, lookParams(s));
      tr.clips.push(c); tr.clips.sort((a, b) => a.start - b.start); id = c.id;
    }, 'subtitle-add');
    if (id) { store.select([id]); requestAnimationFrame(() => listEl?.querySelector(`[data-id="${id}"] textarea`)?.select()); }
    else toast('W tym miejscu już jest plansza', { kind: 'warn' });
  }
  function fillList(clips) {
    if (!clips.length) {
      listEl.replaceChildren(h('div.ks-empty', 'Brak plansz. Wygeneruj napisy z mowy, wczytaj plik SRT albo dodaj planszę ręcznie.'));
      return;
    }
    listEl.replaceChildren(...clips.map((c, i) => cueRow(c, i, clips[i + 1])));
    markActive(); markFind();
  }
  function cueRow(c, i, next) {
    const ta = h('textarea.ks-text', { rows: 1, spellcheck: true, lang: ensureSubs(store.project).language || 'pl' });
    ta.value = c.params.text || '';
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight + 2) + 'px'; };
    requestAnimationFrame(fit);
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ta.blur(); }
      if (e.key === 'Escape') { ta.value = c.params.text || ''; ta.blur(); }
    });
    ta.addEventListener('change', () => { if (ta.value.trim() && ta.value.trim() !== c.params.text) setText(c.id, ta.value); else if (!ta.value.trim()) ta.value = c.params.text || ''; });
    ta.addEventListener('focus', () => { store.setPlayhead(c.start + 0.01); });
    const tIn = (v, onSet) => {
      const inp = h('input.ks-time', { type: 'text', value: fmtT(v), spellcheck: false, title: 'm:ss,cc – Enter zatwierdza' });
      inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = fmtT(v); inp.blur(); } });
      inp.addEventListener('change', () => { const t = parseT(inp.value); if (isFinite(t)) onSet(t); else inp.value = fmtT(v); });
      return inp;
    };
    const wordsAtCaret = () => {
      const pos = ta.selectionStart ?? 0; if (!pos || pos >= ta.value.length) return null;
      return ta.value.slice(0, pos).trim().split(/\s+/).filter(Boolean).length;
    };
    const row = h('div.ks-cue', { role: 'listitem', dataset: { id: c.id } },
      h('div.ks-cue-top',
        h('span.ks-cue-n', String(i + 1)),
        tIn(c.start, t => setTimes(c.id, t, clipEnd(c))), h('span.ks-arrow', '→'), tIn(clipEnd(c), t => setTimes(c.id, c.start, t)),
        h('span.ks-spacer'),
        iconButton('split', () => { const id = splitCue(c.id, wordsAtCaret()); if (!id) toast('Za mało słów, by podzielić', { kind: 'warn' }); }, { title: 'Podziel (w miejscu kursora w tekście albo w połowie)', size: 14 }),
        next ? iconButton('link', () => mergeNext(c.id), { title: 'Połącz z następną', size: 14 }) : null,
        iconButton('trash', () => deleteCue(c.id), { title: 'Usuń planszę', size: 14 })),
      ta);
    row.addEventListener('pointerdown', e => {
      if (e.target.closest('input,textarea,button')) return;
      store.setPlayhead(c.start + 0.01); store.select([c.id]);
    });
    return row;
  }
  function markActive() {
    if (!listEl?.isConnected) return;
    const t = store.playhead;
    let act = null;
    for (const row of listEl.querySelectorAll('.ks-cue')) {
      const c = store.findClip(row.dataset.id)?.clip;
      const on = !!c && t >= c.start && t < clipEnd(c);
      row.classList.toggle('active', on); row.classList.toggle('sel', store.selection.includes(row.dataset.id));
      if (on) act = row;
    }
    if (act && store.playing) act.scrollIntoView({ block: 'nearest' });
  }
  function markFind() {
    if (!listEl?.isConnected) return;
    const q = ui.find.trim().toLowerCase();
    for (const row of listEl.querySelectorAll('.ks-cue')) row.classList.toggle('match', !!q && row.querySelector('textarea').value.toLowerCase().includes(q));
  }

  render();
  // Przerysowanie: nie przebudowuj, gdy użytkownik pisze w panelu (stracił by kursor) – wtedy tylko lista po wyjściu z pola.
  let pending = false;
  const rerender = rafBatch(() => {
    if (!alive()) return;
    if (el.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { pending = true; return; }
    const sc = body.scrollTop, lsc = listEl?.scrollTop;
    render();
    body.scrollTop = sc; if (listEl && lsc != null) listEl.scrollTop = lsc;
  });
  el.addEventListener('focusout', () => setTimeout(() => { if (pending && alive() && !el.contains(document.activeElement)) { pending = false; rerender(); } }, 0));
  on('project:changed', ({ reason }) => {
    if (reason === 'live') { previews.forEach(f => f()); return; }
    rerender();
  });
  on('playhead:changed', rafBatch(markActive));
  on('selection:changed', markActive);
}
