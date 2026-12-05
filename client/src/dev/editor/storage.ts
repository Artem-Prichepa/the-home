/**
 * Editor preferences in localStorage (keys, panel side, open folders...). Every access is in try/catch: with
 * storage blocked or full the editor still works, it just forgets the preferences.
 */
const PREFIX = 'battlemapEditor.';

export function loadPref<T>(key: string, parse: (raw: unknown) => T): T {
  let raw: unknown = undefined;
  try {
    const text = localStorage.getItem(PREFIX + key);
    if (text !== null) raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  return parse(raw);
}

export function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the preference lives until the page is reloaded.
  }
}

/** A parser that accepts one of the listed values and otherwise gives the fallback. */
export const oneOf =
  <T extends string | number | boolean>(values: readonly T[], fallback: T) =>
  (raw: unknown): T =>
    values.includes(raw as T) ? (raw as T) : fallback;
