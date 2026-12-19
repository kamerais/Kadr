// Miejsce na przyszłego "reżysera AI".
// Wejście: transkrypcja (słowa z czasami) + opisy klatek. Wyjście: plan montażu (lista operacji),
// który applyPlan zamienia na zmiany w projekcie przez store.update – więc da się go cofnąć (Ctrl+Z).
//
// Format planu (wersja 0):
// { version: 0, ops: [
//   { op: 'cut',      trackId?, at: 12.4 },                          // przecięcie klipów w czasie
//   { op: 'remove',   from: 3.1, to: 4.0, ripple: true },              // usunięcie fragmentu (np. przejęzyczenie)
//   { op: 'template', templateId: 'counter', start: 20, duration: 3, params: { to: 1000000 } },
//   { op: 'color',    clipId, color: { contrast: .1 } },
//   { op: 'transition', clipId, type: 'crossfade', duration: .5 },
//   { op: 'marker',   t: 7.25, label: 'B-roll', note: '...' },
// ] }
import { store } from '../core/store.js';

export async function planEdit(/* { transcript, frames, style } */) {
  throw new Error('Reżyser AI nie jest jeszcze podłączony.');
}

export function applyPlan(plan, handlers) {
  // handlers: { cut, remove, template, color, transition, marker } – dostarczają moduły UI/timeline
  store.update(p => { p.ai.plan = plan; }, 'ai-plan');
  for (const op of plan.ops || []) handlers[op.op]?.(op);
}
