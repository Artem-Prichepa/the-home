/**
 * Random streams of the exploration that never shift the world's stream (run.tickCounter): each is derived from a
 * seed and a fixed key (a map id, a container), so the same enemies and the same loot come whatever the player did
 * before. What the world holds (loot, enemies) comes from the shared world's seed (mapWorldRng); what the player does
 * (what a quick search notices, the dice of a fight) from the run's own seed (keyedRng).
 */
import { deriveRng, type Rng } from '../rng';
import type { RunState } from '../types';
import { isLegacy, worldRng } from '../worldSeed';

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

/**
 * A stream of the shared world (engine/worldSeed) for a piece of a map: loot, enemies. Legacy runs keep the run's
 * keyed stream under its old key, so their maps stay as they were.
 */
export function mapWorldRng(run: Pick<RunState, 'rngSeed' | 'worldSeed' | 'season'>, legacyKey: string, namespace: string, ...keys: (string | number)[]): Rng {
  return isLegacy(run) ? keyedRng(run, legacyKey) : worldRng(run, namespace, ...keys);
}
