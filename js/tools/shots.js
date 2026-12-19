// Wykrywanie ujęć (cięć) w gotowym nagraniu i podział klipu na osi czasu.
// Analiza: każda klatka źródła dekodowana w małej rozdzielczości (mediabunny CanvasSink + WebCodecs),
// miara zmiany = różnica histogramów kolorów + różnica jasności w siatce, próg adaptacyjny względem otoczenia.
// Wynik (krzywa zmian) jest trzymany w pamięci, więc zmiana czułości przelicza cięcia od razu, bez ponownego dekodowania.
import { store } from '../core/store.js';
import { mediaRegistry } from '../core/media.js';
import { clipEnd } from '../core/model.js';
import { splitClipAt, withLinked } from '../ui/edit.js';
import { uid } from '../core/ids.js';
import { h, timecode } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { modal, slider, toggle, toast, button } from '../ui/widgets.js';
import { ensureToolsCss } from './css.js';

const AW = 64, AH = 36;             // rozdzielczość analizy
const GX = 8, GY = 6;               // siatka jasności
const THUMB_W = 112, THUMB_H = 63;  // miniatury kandydatów
const MAX_THUMBS = 400;

let MB = null;
const mb = () => MB || (MB = import('../../vendor/mediabunny.min.mjs'));
const cache = new Map();            // `${mediaId}|${from}|${to}` -> analiza

const abortErr = () => Object.assign(new Error('Przerwano'), { name: 'AbortError' });

/**
 * Analizuje źródło w przedziale [from, to) (sekundy źródła).
 * @returns {Promise<{times: Float64Array, scores: Float32Array, thumbs: Map<number, ImageBitmap|HTMLCanvasElement>, fps: number, from, to}>}
 */
export async function analyzeShots(mediaId, from, to, { onProgress, signal } = {}) {
  const key = `${mediaId}|${from.toFixed(3)}|${to.toFixed(3)}`;
  if (cache.has(key)) return cache.get(key);
  const file = mediaRegistry.file(mediaId);
  if (!file) throw new Error('Brak pliku źródłowego – wskaż go w bibliotece mediów.');
  const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await mb();
  const input = new Input({ source: new BlobSource(file, { maxCacheSize: 64 * 2 ** 20 }), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('Plik nie ma ścieżki wideo.');
    if (!(await track.canDecode())) throw new Error(`Kodek ${track.codec || '?'} nie jest obsługiwany przez dekoder.`);
    const end = Math.min(to, await track.computeDuration());
    const sink = new CanvasSink(track, { width: AW, height: AH, fit: 'fill', poolSize: 2 });
    const work = new OffscreenCanvas(AW, AH);
    const wctx = work.getContext('2d', { willReadFrequently: true });
    const times = [], scores = [];
    const thumbs = new Map();       // indeks klatki -> miniatura (tylko klatki z wyraźną zmianą)
    let prevHist = null, prevGrid = null, n = 0, lastReport = 0;
    const span = Math.max(1e-3, end - from);
    for await (const wc of sink.canvases(from, end)) {
      if (signal?.aborted) throw abortErr();
      wctx.drawImage(wc.canvas, 0, 0);
      const d = wctx.getImageData(0, 0, AW, AH).data;
      const hist = new Float32Array(512), grid = new Float32Array(GX * GY);
      for (let y = 0, i = 0; y < AH; y++) {
        const gy = Math.min(GY - 1, (y * GY / AH) | 0);
        for (let x = 0; x < AW; x++, i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          hist[((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)]++;
          grid[gy * GX + Math.min(GX - 1, (x * GX / AW) | 0)] += 0.299 * r + 0.587 * g + 0.114 * b;
        }
      }
      const cell = (AW / GX) * (AH / GY);
      for (let k = 0; k < grid.length; k++) grid[k] /= cell;
      let s = 0;
      if (prevHist) {
        let hd = 0; for (let k = 0; k < 512; k++) hd += Math.abs(hist[k] - prevHist[k]);
        hd /= 2 * AW * AH;                       // 0…1
        let gd = 0; for (let k = 0; k < grid.length; k++) gd += Math.abs(grid[k] - prevGrid[k]);
        gd /= grid.length * 255;                 // 0…1
        s = 0.6 * hd + 0.4 * Math.min(1, gd * 3);
      }
      times.push(wc.timestamp); scores.push(s);
      if (s > 0.12 || n === 0) keepThumb(thumbs, scores, n, wc.canvas);
      prevHist = hist; prevGrid = grid; n++;
      const now = performance.now();
      if (onProgress && now - lastReport > 120) { lastReport = now; onProgress(Math.min(1, (wc.timestamp - from) / span)); }
    }
    if (!n) throw new Error('Dekoder nie zwrócił żadnych klatek.');
    const dur = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 1 / 30;
    const res = { times: Float64Array.from(times), scores: Float32Array.from(scores), thumbs, fps: 1 / dur, from, to: end };
    cache.set(key, res);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
    onProgress?.(1);
    return res;
  } finally { input.dispose?.(); }
}

function keepThumb(thumbs, scores, i, src) {
  const c = document.createElement('canvas'); c.width = THUMB_W; c.height = THUMB_H;
  c.getContext('2d').drawImage(src, 0, 0, THUMB_W, THUMB_H);
  thumbs.set(i, c);
  if (thumbs.size > MAX_THUMBS) { // wyrzuć klatkę o najmniejszej zmianie (nie pierwszą)
    let worst = -1, ws = Infinity;
    for (const k of thumbs.keys()) if (k && scores[k] < ws) { ws = scores[k]; worst = k; }
    if (worst > 0) thumbs.delete(worst);
  }
}

/**
 * Cięcia z krzywej zmian. sensitivity 0…1 (wyżej = więcej cięć).
 * Cięcie = lokalne maksimum, wyraźnie ponad otoczeniem (średnia + k·odchylenie) i ponad progiem bezwzględnym,
 * nie bliżej niż minShot od poprzedniego cięcia (zostaje silniejsze).
 * @returns {number[]} indeksy klatek, od których zaczyna się nowe ujęcie
 */
export function pickCuts(a, sensitivity = 0.5, minShot = 0.4) {
  const { scores } = a, N = scores.length, W = 12;
  const thr = 0.42 - 0.3 * sensitivity, k = 4.2 - 2.4 * sensitivity;
  const minGap = Math.max(2, Math.round(minShot * a.fps));
  const cand = [];
  for (let i = 1; i < N; i++) {
    const s = scores[i];
    if (s < thr) continue;
    let sum = 0, sq = 0, c = 0, isMax = true;
    for (let j = Math.max(1, i - W); j <= Math.min(N - 1, i + W); j++) {
      if (j === i) continue;
      if (Math.abs(j - i) <= 2 && scores[j] > s) isMax = false;
      sum += scores[j]; sq += scores[j] * scores[j]; c++;
    }
    if (!isMax) continue;
    const m = c ? sum / c : 0, sd = c ? Math.sqrt(Math.max(0, sq / c - m * m)) : 0;
    if (s >= m + k * sd + 0.04) cand.push(i);
  }
  // odstęp minimalny: z bliskich kandydatów zostaje najsilniejszy
  const out = [];
  for (const i of cand) {
    const last = out[out.length - 1];
    if (last != null && i - last < minGap) { if (scores[i] > scores[last]) out[out.length - 1] = i; continue; }
    out.push(i);
  }
  return out.filter(i => i >= minGap && N - i >= Math.min(minGap, 2));
}

/** Klip wideo do analizy: zaznaczony albo pod głowicą (najwyższa ścieżka). */
export function targetClip(p = store.project) {
  const isVid = c => c?.type === 'media' && p.media.find(m => m.id === c.mediaId)?.kind === 'video';
  for (const id of store.selection) { const f = store.findClip(id); if (f && f.track.kind === 'video' && isVid(f.clip)) return f.clip; }
  const t = store.playhead;
  for (const tr of p.tracks) if (tr.kind === 'video' && !tr.hidden) for (const c of tr.clips) if (isVid(c) && t >= c.start && t < clipEnd(c)) return c;
  return null;
}

/** Czas na osi dla czasu źródła (z uwzględnieniem prędkości), przyciągnięty do klatki projektu. */
function toTimeline(clip, srcT, fps) {
  const t = clip.start + (srcT - (clip.in || 0)) / (clip.speed || 1);
  return Math.round(t * fps) / fps;
}

/** Dzieli klip (i połączony dźwięk) w podanych czasach osi; opcjonalnie dodaje znaczniki. Jeden krok cofania. */
export function applyCuts(clipId, times, { split = true, markers = false } = {}) {
  const ids = [clipId];
  store.update(p => {
    const sorted = [...times].sort((a, b) => b - a); // od końca: lewa część zawsze ma id oryginału
    for (const t of sorted) {
      if (split) { const r = splitClipAt(p, clipId, t); if (r) ids.push(r.id); }
      if (markers) (p.markers ||= []).push({ id: uid('mrk'), t, label: 'Cięcie', note: 'Wykryte ujęcie' });
    }
    if (markers) p.markers.sort((a, b) => a.t - b.t);
  }, 'detect-shots');
  if (split) store.select(withLinked(store.project, ids));
  return ids.length - 1;
}

// ───────────────────────────── okno ─────────────────────────────
export async function openShotDetection(clip = targetClip()) {
  ensureToolsCss();
  if (!clip) { toast('Zaznacz klip wideo na osi czasu (albo ustaw głowicę na nim).', { kind: 'warn' }); return; }
  const p = store.project;
  const media = p.media.find(m => m.id === clip.mediaId);
  if (!mediaRegistry.file(clip.mediaId)) { toast('Brak pliku tego klipu – wskaż go w bibliotece mediów.', { kind: 'warn' }); return; }
  const fps = p.fps || 30;
  const from = clip.in || 0, to = from + clip.duration * (clip.speed || 1);
  const ac = new AbortController();
  const st = { sens: +(localStorage.getItem('kadr.shots.sens') ?? 0.55), markers: localStorage.getItem('kadr.shots.markers') === '1', a: null, cuts: [] };

  const bar = h('div.kt-bar'), pct = h('span.kt-pct', '0%');
  const progress = h('div.kt-progress', bar, pct);
  const status = h('p.kt-status', 'Analizuję każdą klatkę klipu…');
  const graph = h('canvas.kt-graph');
  const count = h('strong.kt-count');
  const list = h('div.kt-shots');
  const result = h('div.kt-result', { hidden: true },
    h('div.kt-graph-wrap', graph, h('div.kt-graph-legend', h('span', 'Zmiana obrazu między klatkami'), count)),
    slider({ label: 'Czułość', min: 0, max: 1, step: 0.01, value: st.sens, defaultValue: 0.55, format: v => Math.round(v * 100) + '%', onInput: v => { st.sens = v; recompute(); }, onCommit: v => localStorage.setItem('kadr.shots.sens', v) }),
    toggle({ label: 'Dodaj też znaczniki w miejscach cięć', value: st.markers, onChange: v => { st.markers = v; localStorage.setItem('kadr.shots.markers', v ? '1' : '0'); } }),
    list);
  const body = h('div.kt-shots-dlg',
    h('div.kt-clip', icon('film', 15), h('span', media?.name || clip.name || 'Klip'), h('small', `${timecode(clip.start, fps)} – ${timecode(clipEnd(clip), fps)}`)),
    status, progress, result);

  let applyBtn = null;
  const dlg = modal({
    title: 'Wykryj ujęcia', body, width: 640, onClose: () => ac.abort(),
    actions: [
      { label: 'Anuluj', variant: 'ghost' },
      { label: 'Podziel klip', variant: 'primary', icon: 'razor', onClick: () => {
        if (!st.a) return false;
        if (!st.cuts.length) { toast('Nie znaleziono cięć – zwiększ czułość.', { kind: 'warn' }); return false; }
        const n = applyCuts(clip.id, cutTimes(), { split: true, markers: st.markers });
        toast(`Podzielono na ${n + 1} ujęć${st.markers ? ' i dodano znaczniki' : ''}. Cofnij: Ctrl+Z`, { kind: 'ok', ms: 3600 });
      } },
    ],
  });
  applyBtn = dlg.el.querySelector('.k-modal-foot .k-btn-primary');
  if (applyBtn) applyBtn.disabled = true;
  const markersOnly = button('Tylko znaczniki', () => {
    if (!st.cuts.length) return;
    applyCuts(clip.id, cutTimes(), { split: false, markers: true });
    toast(`Dodano ${st.cuts.length} znaczników`, { kind: 'ok' }); dlg.close();
  }, { variant: 'ghost', icon: 'marker', title: 'Nie dziel klipu – tylko zaznacz cięcia znacznikami na osi' });
  markersOnly.disabled = true; markersOnly.classList.add('kt-foot-left');
  dlg.el.querySelector('.k-modal-foot')?.prepend(markersOnly);

  const cutTimes = () => st.cuts.map(i => toTimeline(clip, st.a.times[i], fps)).filter(t => t > clip.start + 1 / fps && t < clipEnd(clip) - 1 / fps);

  function recompute() {
    if (!st.a) return;
    st.cuts = pickCuts(st.a, st.sens);
    count.textContent = st.cuts.length ? `${st.cuts.length} cięć → ${st.cuts.length + 1} ujęć` : 'Brak cięć';
    if (applyBtn) applyBtn.disabled = !st.cuts.length;
    markersOnly.disabled = !st.cuts.length;
    drawGraph();
    fillList();
  }
  function drawGraph() {
    const a = st.a, dpr = devicePixelRatio || 1;
    const W = Math.round((graph.clientWidth || 600) * dpr), H = Math.round((graph.clientHeight || 90) * dpr);
    graph.width = W; graph.height = H;
    const g = graph.getContext('2d');
    g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, W, H);
    const N = a.scores.length, x = i => (i / Math.max(1, N - 1)) * W;
    g.strokeStyle = 'rgba(167,173,186,.55)'; g.lineWidth = dpr; g.beginPath();
    // kolumny maksimów – czytelne także dla długich nagrań
    for (let px = 0; px < W; px++) {
      const i0 = Math.floor(px / W * N), i1 = Math.max(i0 + 1, Math.floor((px + 1) / W * N));
      let m = 0; for (let i = i0; i < i1 && i < N; i++) m = Math.max(m, a.scores[i]);
      g.moveTo(px + 0.5, H); g.lineTo(px + 0.5, H - Math.min(1, m) * (H - 4));
    }
    g.stroke();
    g.fillStyle = '#ff7a45';
    for (const i of st.cuts) { const cx = Math.round(x(i)); g.fillRect(cx - dpr, 0, 2 * dpr, H); }
  }
  function fillList() {
    const a = st.a;
    const starts = [0, ...st.cuts];
    const cards = starts.slice(0, 200).map((i, k) => {
      const t0 = toTimeline(clip, a.times[i], fps);
      const tEnd = k + 1 < starts.length ? toTimeline(clip, a.times[starts[k + 1]], fps) : clipEnd(clip);
      const th = a.thumbs.get(i);
      const cv = h('canvas.kt-thumb', { width: THUMB_W, height: THUMB_H });
      if (th) cv.getContext('2d').drawImage(th, 0, 0);
      const card = h('button.kt-shot', { type: 'button', title: 'Przejdź do początku ujęcia' }, cv,
        h('span.kt-shot-n', `#${k + 1}`), h('span.kt-shot-t', `${timecode(t0, fps)} · ${(tEnd - t0).toFixed(1)} s`));
      card.addEventListener('click', () => window.__kadrUI?.transport?.seek(t0 + 0.5 / fps));
      return card;
    });
    if (starts.length > 200) cards.push(h('div.kt-more', `… i ${starts.length - 200} kolejnych`));
    list.replaceChildren(...cards);
  }

  try {
    st.a = await analyzeShots(clip.mediaId, from, to, {
      signal: ac.signal,
      onProgress: f => { bar.style.width = (f * 100).toFixed(1) + '%'; pct.textContent = Math.round(f * 100) + '%'; },
    });
  } catch (e) {
    if (e.name === 'AbortError') return;
    console.warn('[shots]', e);
    status.textContent = 'Nie udało się przeanalizować klipu: ' + (e.message || e);
    status.classList.add('err'); progress.hidden = true;
    return;
  }
  if (!dlg.el.isConnected) return;
  progress.hidden = true;
  status.textContent = `Przeanalizowano ${st.a.scores.length} klatek. Pomarańczowe kreski to wykryte cięcia – czułość zmienia ich liczbę od razu.`;
  result.hidden = false;
  requestAnimationFrame(recompute);
}

/** Szybka ścieżka bez okna (np. dla przyszłego reżysera AI). */
export async function detectAndSplit(clipId, { sensitivity = 0.55, markers = false, signal } = {}) {
  const f = store.findClip(clipId); if (!f) return 0;
  const c = f.clip, from = c.in || 0, to = from + c.duration * (c.speed || 1);
  const a = await analyzeShots(c.mediaId, from, to, { signal });
  const fps = store.project.fps || 30;
  const times = pickCuts(a, sensitivity).map(i => toTimeline(c, a.times[i], fps));
  return times.length ? applyCuts(clipId, times, { split: true, markers }) : 0;
}
