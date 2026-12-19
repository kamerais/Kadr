// Jedyne źródło prawdy: store.project. Każda zmiana przez store.update(fn, reason) => undo/redo + 'project:changed'.
import { bus } from './bus.js';
import { createProject } from './model.js';

const MAX_UNDO = 200;
export const store = {
  project: createProject(),
  selection: [],      // id zaznaczonych klipów
  playhead: 0,        // s
  playing: false,
  undoStack: [], redoStack: [],

  update(fn, reason = 'edit') {
    this.undoStack.push(JSON.stringify(this.project));
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack.length = 0;
    fn(this.project);
    bus.emit('project:changed', { reason });
  },
  // Zmiana "na żywo" (np. przeciąganie suwaka) bez wpisu do historii; wywołaj commit() na końcu gestu.
  live(fn) { fn(this.project); bus.emit('project:changed', { reason: 'live' }); },
  beginGesture() { this._gesture = JSON.stringify(this.project); },
  commitGesture() { if (this._gesture) { this.undoStack.push(this._gesture); this.redoStack.length = 0; this._gesture = null; } },
  undo() { if (!this.undoStack.length) return; this.redoStack.push(JSON.stringify(this.project)); this.project = JSON.parse(this.undoStack.pop()); bus.emit('project:changed', { reason: 'undo' }); },
  redo() { if (!this.redoStack.length) return; this.undoStack.push(JSON.stringify(this.project)); this.project = JSON.parse(this.redoStack.pop()); bus.emit('project:changed', { reason: 'redo' }); },
  load(p) { this.project = p; this.undoStack = []; this.redoStack = []; this.selection = []; bus.emit('project:changed', { reason: 'load' }); },

  select(ids) { this.selection = ids; bus.emit('selection:changed', { clipIds: ids }); },
  setPlayhead(t) { this.playhead = Math.max(0, t); bus.emit('playhead:changed', { t: this.playhead }); },

  findClip(id) { for (const tr of this.project.tracks) { const c = tr.clips.find(c => c.id === id); if (c) return { track: tr, clip: c }; } return null; },
  selectedClip() { return this.selection.length ? this.findClip(this.selection[0])?.clip : null; },
};
window.__store = store; // pomoc przy debugowaniu w konsoli
