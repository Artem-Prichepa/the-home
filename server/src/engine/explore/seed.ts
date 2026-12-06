/**
 * Random streams of the exploration that never shift the world's stream (run.tickCounter): each is derived from the
 * run seed and a fixed key (a map id, a container), so the same run gets the same enemies and the same loot whatever
 * the player did before.
 */
import { deriveRng, type Rng } from '../rng';
import type { RunState } from '../types';

/** FNV-1a of a string: turns a key into a counter for deriveRng. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The stream of a key: the same for the same run seed and key. */
export function keyedRng(run: Pick<RunState, 'rngSeed'>, key: string): Rng {
  return deriveRng(run.rngSeed, hashId(key));
}
