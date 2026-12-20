// Kolejka renderowania: zadania eksportu z migawką projektu (można dalej montować albo przełączyć projekt),
// renderowane po kolei w tle. Pliki trafiają do wybranego folderu (albo do pobranych).
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { uid } from '../core/ids.js';
import { exportVideo, codecSupport } from './exporter.js';
import { h } from '../ui/util.js';
import { icon } from '../ui/icons.js';
import { modal, toast, button } from '../ui/widgets.js';

/** job: {id, label, projectName, fileName, project, opts, status:'wait'|'run'|'done'|'err'|'cancel', progress, phase, eta, size, error, addedAt} */
const jobs = [];
let running = null; // {job, ctrl}
let dir = null;     // FileSystemDirectoryHandle wybrany przy starcie
let autoRun = true;

const emit = () => bus.emit('queue:changed', { count: pending().length, running: !!running });
export const pending = () => jobs.filter(j => j.status === 'wait' || j.status === 'run');
export const queueJobs = () => jobs;

/**
 * Dodaje zadanie. opts – jak exportVideo (width, height, fps, codec, bitrate, from, to, fit, offsetX).
 * Migawka projektu jest robiona TERAZ – późniejsze zmiany na osi nie wpływają na to zadanie.
 */
export function enqueue({ opts, fileName, label }) {
  const project = JSON.parse(JSON.stringify(store.project));
  const job = { id: uid('job'), label: label || `${opts.width}×${opts.height}`, projectName: project.name, fileName,
    project, opts: { ...opts }, status: 'wait', progress: 0, phase: '', eta: null, addedAt: Date.now() };
  jobs.push(job);
  emit();
  return job;
}

/** Start kolejki (pyta o folder przy pierwszym uruchomieniu, w geście kliknięcia). */
export async function startQueue({ askFolder = true } = {}) {
  if (askFolder && !dir && 'showDirectoryPicker' in window) {
    try { dir = await window.showDirectoryPicker({ id: 'kadr-queue', mode: 'readwrite' }); }
    catch (e) { if (e?.name === 'AbortError') return false; dir = null; }
  }
  autoRun = true;
  pump();
  return true;
}
export function pauseQueue() { autoRun = false; emit(); }
export const isPaused = () => !autoRun;
export const folderName = () => dir?.name || null;
export function chooseFolder() {
  return window.showDirectoryPicker?.({ id: 'kadr-queue', mode: 'readwrite' }).then(d => { dir = d; emit(); }).catch(() => {});
}

export function cancelJob(id) {
  const j = jobs.find(x => x.id === id); if (!j) return;
  if (running?.job === j) running.ctrl.abort();
  else if (j.status === 'wait') { j.status = 'cancel'; emit(); }
}
export function removeJob(id) {
  const i = jobs.findIndex(x => x.id === id); if (i < 0 || jobs[i].status === 'run') return;
  jobs.splice(i, 1); emit();
}
export function moveJob(id, d) {
  const i = jobs.findIndex(x => x.id === id), k = i + d;
  if (i < 0 || k < 0 || k >= jobs.length || jobs[i].status !== 'wait' || jobs[k].status !== 'wait') return;
  [jobs[i], jobs[k]] = [jobs[k], jobs[i]]; emit();
}
export function retryJob(id) {
  const j = jobs.find(x => x.id === id); if (!j || j.status === 'run' || j.status === 'wait') return;
  Object.assign(j, { status: 'wait', progress: 0, phase: '', error: null }); emit(); if (autoRun) pump();
}
export function clearFinished() {
  for (let i = jobs.length - 1; i >= 0; i--) if (['done', 'err', 'cancel'].includes(jobs[i].status)) jobs.splice(i, 1);
  emit();
}

async function save(blob, name) {
  if (dir) {
    try {
      // nie nadpisuj istniejących plików: „nazwa (2).mp4”
      let n = name, k = 2;
      for (;;) { try { await dir.getFileHandle(n); n = name.replace(/(\.mp4)$/i, ` (${k++})$1`); } catch { break; } }
      const fh = await dir.getFileHandle(n, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close();
      return { saved: true, name: n };
    } catch (e) { console.warn('[kolejka] zapis do folderu nie powiódł się', e); }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { saved: false, name };
}

async function pump() {
  if (running || !autoRun) { emit(); return; }
  const job = jobs.find(j => j.status === 'wait');
  if (!job) { emit(); return; }
  const ctrl = new AbortController();
  running = { job, ctrl };
  job.status = 'run'; job.progress = 0; job.phase = 'Przygotowanie…'; job.started = performance.now();
  emit();
  try {
    let { codec } = job.opts;
    if (codec === 'hevc' && !(await codecSupport('hevc', job.opts.width, job.opts.height, Math.round(job.opts.fps || 30), job.opts.bitrate)).supported) { codec = 'h264'; job.fallback = true; }
    const blob = await exportVideo({
      ...job.opts, codec, project: job.project, signal: ctrl.signal,
      onProgress: p => {
        job.progress = p.progress; job.eta = p.eta;
        job.phase = p.phase === 'analyze' ? `analiza kadru ${Math.floor((p.sub || 0) * 100)}%` : p.phase === 'audio' ? 'dźwięk' : p.phase === 'video' ? `klatka ${p.frame}/${p.total}${p.hardware ? ' · GPU' : ''}` : p.phase === 'finalize' ? 'zapis' : '';
        bus.emit('queue:progress', job);
      },
    });
    const r = await save(blob, job.fileName);
    Object.assign(job, { status: 'done', progress: 1, size: blob.size, savedAs: r.name, savedToFolder: r.saved, seconds: (performance.now() - job.started) / 1000 });
    job.project = null; // zwolnij pamięć migawki
  } catch (e) {
    if (e?.name === 'AbortError') { job.status = 'cancel'; job.phase = 'przerwano'; }
    else { console.error('[kolejka]', e); job.status = 'err'; job.error = e?.message || String(e); }
  } finally {
    running = null;
  }
  emit();
  if (!jobs.some(j => j.status === 'wait')) {
    const ok = jobs.filter(j => j.status === 'done').length;
    toast(`Kolejka renderowania skończona (${ok} gotowych).`, { kind: 'ok', ms: 4000 });
  }
  setTimeout(pump, 50);
}

// ───────────────────────── okno kolejki ─────────────────────────
const fmtDur = s => { if (s == null || !isFinite(s)) return ''; s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };
const fmtSize = b => b > 1e9 ? (b / 1e9).toFixed(2).replace('.', ',') + ' GB' : (b / 1e6).toFixed(1).replace('.', ',') + ' MB';
const ST = { wait: 'czeka', run: 'renderuje', done: 'gotowe', err: 'błąd', cancel: 'anulowane' };

let dlg = null;
export function openQueueDialog() {
  ensureCss();
  if (dlg) return;
  const list = h('div.q-list');
  const head = h('div.q-headrow');
  const body = h('div.q-body', head, list);
  const m = modal({ title: 'Kolejka renderowania', body, width: 640, onClose: () => { offs.forEach(f => f()); dlg = null; } });
  dlg = m;
  const render = () => {
    const wait = jobs.filter(j => j.status === 'wait').length;
    head.replaceChildren(
      h('div.q-summary', jobs.length ? `${pending().length} w kolejce · ${jobs.filter(j => j.status === 'done').length} gotowych` : 'Kolejka jest pusta'),
      h('div.q-folder', icon('folder', 14), h('span', dir ? dir.name : 'Pobrane (bez folderu)'), 'showDirectoryPicker' in window ? h('button.q-link', { type: 'button', onclick: chooseFolder }, 'Zmień') : null),
      h('div.q-actions',
        running || (wait && autoRun) ? button(autoRun ? 'Wstrzymaj po bieżącym' : 'Wznów', () => autoRun ? pauseQueue() : startQueue({ askFolder: false }), { small: true, icon: autoRun ? 'pause' : 'play' })
          : button('Renderuj kolejkę', () => startQueue(), { small: true, variant: 'primary', icon: 'play' }),
        button('Wyczyść gotowe', clearFinished, { small: true, variant: 'ghost' })));
    if (!jobs.length) {
      list.replaceChildren(h('div.q-empty', icon('queue', 26), h('strong', 'Nic do renderowania'), h('p', 'W oknie eksportu kliknij „Do kolejki”, żeby dodać wersje (np. YouTube 4K, Shorts, Reels) i wyrenderować je po kolei, a w tym czasie dalej montować.')));
      return;
    }
    list.replaceChildren(...jobs.map((j, i) => {
      const bar = h('div.q-bar', h('i', { style: { width: (j.progress * 100).toFixed(1) + '%' } }));
      const info = j.status === 'run' ? `${Math.floor(j.progress * 100)}% · ${j.phase}${j.eta != null ? ` · zostało ${fmtDur(j.eta)}` : ''}`
        : j.status === 'done' ? `${fmtSize(j.size)} · ${fmtDur(j.seconds)}${j.savedToFolder ? '' : ' · pobrano'}${j.fallback ? ' · H.264 zamiast HEVC' : ''}`
        : j.status === 'err' ? j.error : ST[j.status];
      return h('div.q-job.' + j.status, { dataset: { id: j.id } },
        h('div.q-main',
          h('div.q-title', h('strong', j.fileName), h('span.q-badge.' + j.status, ST[j.status])),
          h('div.q-meta', `${j.projectName} · ${j.label} · ${j.opts.codec === 'hevc' ? 'H.265' : 'H.264'} · ${j.opts.fps} kl/s · ${fmtDur(j.opts.to - j.opts.from)}`),
          j.status === 'run' || j.status === 'done' ? bar : null,
          h('div.q-info', info)),
        h('div.q-btns',
          j.status === 'wait' ? [
            h('button.q-ib', { type: 'button', title: 'Wyżej', disabled: i === 0, onclick: () => moveJob(j.id, -1) }, icon('chevD', 14, 'up')),
            h('button.q-ib', { type: 'button', title: 'Niżej', disabled: i === jobs.length - 1, onclick: () => moveJob(j.id, 1) }, icon('chevD', 14)),
          ] : null,
          j.status === 'err' || j.status === 'cancel' ? h('button.q-ib', { type: 'button', title: 'Ponów', onclick: () => retryJob(j.id) }, icon('reset', 14)) : null,
          j.status === 'run' || j.status === 'wait' ? h('button.q-ib.danger', { type: 'button', title: 'Anuluj', onclick: () => cancelJob(j.id) }, icon('close', 14))
            : h('button.q-ib', { type: 'button', title: 'Usuń z listy', onclick: () => removeJob(j.id) }, icon('trash', 14))));
    }));
  };
  const onProg = j => {
    const row = list.querySelector(`[data-id="${j.id}"]`); if (!row) return render();
    const bar = row.querySelector('.q-bar i'); if (bar) bar.style.width = (j.progress * 100).toFixed(1) + '%'; else return render();
    row.querySelector('.q-info').textContent = `${Math.floor(j.progress * 100)}% · ${j.phase}${j.eta != null ? ` · zostało ${fmtDur(j.eta)}` : ''}`;
  };
  const offs = [bus.on('queue:changed', render), bus.on('queue:progress', onProg)];
  render();
}

/** Przycisk paska górnego z licznikiem zadań. */
export function queueButton() {
  ensureCss();
  const badge = h('span.q-count', { hidden: true });
  const b = h('button.k-iconbtn.q-topbtn', { type: 'button', title: 'Kolejka renderowania', 'aria-label': 'Kolejka renderowania', onclick: openQueueDialog }, icon('queue', 18), badge);
  const upd = () => {
    const n = pending().length; badge.hidden = !n; badge.textContent = n;
    b.classList.toggle('busy', !!running);
    if (running) b.style.setProperty('--q', (running.job.progress * 100).toFixed(1) + '%');
  };
  bus.on('queue:changed', upd); bus.on('queue:progress', upd);
  upd();
  return b;
}

addEventListener('beforeunload', e => { if (pending().length) { e.preventDefault(); e.returnValue = ''; } });

let cssDone = false;
function ensureCss() {
  if (cssDone) return; cssDone = true;
  if (!document.querySelector('link[href$="css/pro.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../css/pro.css', import.meta.url).href }));
}
