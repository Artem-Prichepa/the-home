import { useCallback, useState } from 'react';
import { loadPref, savePref } from './storage';

/** State that survives a reload (see storage.ts). */
export function usePref<T>(key: string, parse: (raw: unknown) => T): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => loadPref(key, parse));
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        savePref(key, v);
        return v;
      });
    },
    [key],
  );
  return [value, set];
}
