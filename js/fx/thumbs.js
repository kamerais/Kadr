// Kadr – moduł C: miniatury efektów / przejść / looków renderowane prawdziwymi shaderami na scenach testowych.
// Jeden współdzielony runner WebGL2, kolejka w wolnym czasie, cache gotowych obrazków, animacja na hover.
import { EFFECTS, TRANSITIONS, LOOKS } from './registry.js';
import { DEFAULT_COLOR } from '../core/model.js';

export const THUMB_W = 192, THUMB_H = 108;
let runner = null, runnerFailed = false, runnerPromise = null;
const cache = new Map();   // key -> canvas
const queue = [];          // {key, target}
let pumping = false;

const SRC_FOR = { kluczowanie: 'green', cien: 'alpha', kontur: 'alpha', poswiata: 'b', aberracja: 'b', glitch: 'b' };

async function getRunner() {
  if (runner || runnerFailed) return runner;
  if (!runnerPromise) runnerPromise = (async () => {
    try {
      const { createFxRunner, makeScene } = await import('./runner.js');
      const r = createFxRunner(THUMB_W, THUMB_H);
      for (const k of ['a', 'b', 'green', 'alpha']) r.setSource(k, makeScene(k, THUMB_W * 2, THUMB_H * 2));
      runner = r;
    } catch (e) { runnerFailed = true; console.warn('[fx] miniatury niedostępne:', e.message); }
    return runner;
  })();
  return runnerPromise;
}

// kind: 'effect' | 'transition' | 'look'
function renderInto(r, kind, id, { time = 0.6, progress = 0.5 } = {}) {
  if (kind === 'effect') {
    const e = EFFECTS[id]; if (!e) return null;
    const params = id === 'rozmycie-obszaru' ? { x: 0.29, y: 0.6, w: 0.14, h: 0.32 } : {};
    return r.renderClip(SRC_FOR[id] || 'a', { effects: [{ type: id, params }] }, { time });
  }
  if (kind === 'transition') return r.renderTransition(id, 'a', 'b', progress, { time });
  if (kind === 'look') {
    const l = LOOKS.find(l => l.id === id); if (!l) return null;
    return r.renderClip('a', { color: { ...DEFAULT_COLOR(), ...l.color }, effects: l.effects }, { time });
  }
  return null;
}
const defaultOpts = (kind, id) => kind === 'transition' ? { progress: ['przez-czern', 'przez-biel', 'obrot', 'blysk'].includes(id) ? 0.3 : 0.5 } : {};

/** Narysuj miniaturę w <canvas> (asynchronicznie, z cache). */
export function drawThumb(canvas, kind, id) {
  canvas.width = THUMB_W; canvas.height = THUMB_H;
  const key = kind + ':' + id;
  const hit = cache.get(key);
  if (hit) { canvas.getContext('2d').drawImage(hit, 0, 0); return; }
  queue.push({ key, kind, id, target: canvas });
  pump();
}

async function pump() {
  if (pumping) return; pumping = true;
  const r = await getRunner();
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 16));
  const step = () => {
    const job = queue.shift();
    if (!job) { pumping = false; return; }
    let img = cache.get(job.key);
    if (!img && r) {
      try {
        const out = renderInto(r, job.kind, job.id, defaultOpts(job.kind, job.id));
        if (out) { img = document.createElement('canvas'); img.width = THUMB_W; img.height = THUMB_H; img.getContext('2d').drawImage(out, 0, 0); cache.set(job.key, img); }
      } catch (e) { console.warn('[fx] miniatura', job.key, e.message); }
    }
    if (img && job.target.isConnected !== false) job.target.getContext('2d').drawImage(img, 0, 0);
    idle(step, { timeout: 120 });
  };
  idle(step, { timeout: 120 });
}

/** Animacja miniatury na hover (przejścia: postęp w pętli, efekty animowane: czas). Zwraca stop(). */
export function animateThumb(canvas, kind, id) {
  let raf = 0, stopped = false; const t0 = performance.now();
  const animated = kind === 'transition' || (kind === 'effect' && EFFECTS[id]?.animated) || (kind === 'look' && LOOKS.find(l => l.id === id)?.effects.some(e => EFFECTS[e.type]?.animated));
  if (!animated) return () => {};
  getRunner().then(r => {
    if (!r || stopped) return;
    const ctx = canvas.getContext('2d');
    const frame = (now) => {
      if (stopped || !canvas.isConnected) return;
      const s = (now - t0) / 1000;
      const cyc = (s % 2.2) / 1.6; // 1.6 s przejścia + chwila pauzy
      try { const out = renderInto(r, kind, id, { time: s, progress: Math.min(1, cyc) }); if (out) ctx.drawImage(out, 0, 0); } catch { return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  });
  return () => {
    stopped = true; cancelAnimationFrame(raf);
    const hit = cache.get(kind + ':' + id); if (hit && canvas.isConnected) canvas.getContext('2d').drawImage(hit, 0, 0);
  };
}
