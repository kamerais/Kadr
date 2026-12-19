// Most między UI a odtwarzaczem z modułu B (js/engine/player.js).
// Gdy silnika jeszcze nie ma, działa zapasowy zegar (przesuwa głowicę bez obrazu), żeby UI dało się testować.
import { store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { projectDuration } from '../core/model.js';
import { tryImport } from './util.js';

let engine = null;
export const ready = tryImport('../engine/player.js').then(m => { engine = m?.player || null; });

// --- zapasowy zegar ---
const fallback = {
  _raf: 0, _t0: 0, _p0: 0,
  play() {
    if (store.playing) return;
    store.playing = true; this._t0 = performance.now(); this._p0 = store.playhead;
    bus.emit('playback:state', { playing: true });
    const tick = () => {
      if (!store.playing) return;
      let t = this._p0 + (performance.now() - this._t0) / 1000;
      const end = projectDuration(store.project);
      if (end > 0 && t >= end) { if (store.loop) { this._t0 = performance.now(); this._p0 = 0; t = 0; } else { store.setPlayhead(end); this.pause(); return; } }
      store.setPlayhead(t);
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  },
  pause() { if (!store.playing) return; store.playing = false; cancelAnimationFrame(this._raf); bus.emit('playback:state', { playing: false }); },
  toggle() { store.playing ? this.pause() : this.play(); },
  seek(t) { store.setPlayhead(t); if (store.playing) { this._t0 = performance.now(); this._p0 = store.playhead; } },
  stepFrames(n) { this.pause(); store.setPlayhead(Math.round((store.playhead + n / store.project.fps) * store.project.fps) / store.project.fps); },
  isPlaying() { return store.playing; },
};
const P = () => engine || fallback;

export const transport = {
  get hasEngine() { return !!engine; },
  play() { P().play(); },
  pause() { P().pause(); stopShuttle(); },
  toggle() { stopShuttle(); P().toggle(); },
  isPlaying() { return P().isPlaying?.() ?? store.playing; },
  seek(t) {
    t = Math.max(0, t);
    P().seek(t);
    if (Math.abs(store.playhead - t) > 1e-6) store.setPlayhead(t);
  },
  step(n) { stopShuttle(); P().stepFrames(n); },
  toStart() { this.pause(); this.seek(0); },
  toEnd() { this.pause(); this.seek(projectDuration(store.project)); },
  setLoop(on) { store.loop = !!on; engine?.setLoop?.(!!on); bus.emit('ui:loop', { loop: !!on }); },
  // J/K/L – L: odtwarzanie (kolejne L przyspiesza, jeśli silnik ma setRate), J: przewijanie wstecz, K: stop
  shuttle(dir) {
    if (dir === 0) { this.pause(); return; }
    if (dir > 0) {
      stopShuttle();
      if (this.isPlaying() && engine?.setRate) { rate = Math.min(4, rate * 2); engine.setRate(rate); }
      else { rate = 1; engine?.setRate?.(1); this.play(); }
      return;
    }
    if (this.isPlaying()) P().pause();
    back = back ? Math.min(4, back * 2) : 1;
    if (!backRaf) {
      let last = performance.now();
      const tick = now => {
        const t = store.playhead - (now - last) / 1000 * back; last = now;
        this.seek(t);
        if (t <= 0) { stopShuttle(); return; }
        backRaf = requestAnimationFrame(tick);
      };
      backRaf = requestAnimationFrame(tick);
    }
  },
};
let rate = 1, back = 0, backRaf = 0;
function stopShuttle() { if (backRaf) cancelAnimationFrame(backRaf); backRaf = 0; back = 0; }
