/**
 * Undo / redo of the battle map editor: a stack of whole states (maps are small, and the editing functions never
 * change a state in place, so keeping references is enough).
 */
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

/** Undo depth: older states are dropped. */
export const HISTORY_LIMIT = 200;

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/**
 * A new state. `merge` replaces the present without a new undo step (the cells of one brush stroke are undone
 * together). The same object as the present means "nothing changed" and leaves the history as it is.
 */
export function record<T>(h: History<T>, next: T, merge = false): History<T> {
  if (next === h.present) return h;
  if (merge && h.past.length) return { past: h.past, present: next, future: [] };
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
