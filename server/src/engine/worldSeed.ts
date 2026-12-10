/**
 * One world for every player. Each run keeps its own state, but what the world is made of comes from a seed shared
 * by every run of a season: the same containers hold the same loot, the same enemies stand on the same maps, the
 * camps and groups of the Zone move to the same schedule, a point holds the same scenario in the same refresh cycle.
 * Only what the player does differs (and what follows from it: a cleared camp stays cleared in that run only).
 *
 * The world is never one shared random stream: a stream would be shifted by the player's own actions. Each piece is a
 * pure function of (worldSeed, namespace, keys): `seedFor`. Player-side randomness (dice in fights and checks, noise,
 * what a quick search notices) stays on the run's own stream (rngSeed, tickCounter).
 *
 * Runs made before the shared world (season `legacy`) keep their old streams, so they play on exactly as before.
 */
import { Rng } from './rng';
import type { RunState } from './types';

/** The season of runs made before the shared world: every random stream comes from the run seed, as before. */
export const LEGACY_SEASON = 'legacy';

/** xmur3: a 32-bit hash of a string (stable across platforms and versions). */
function xmur3(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The seed of one piece of the world: the same inputs always give the same number, different ones a different one. */
export function seedFor(worldSeed: number, namespace: string, ...keys: (string | number)[]): number {
  return xmur3([worldSeed >>> 0, namespace, ...keys].join('\u0001'));
}

/** A world seed from the configured value (a number or any text); 31 bits, so it fits an `integer` column. */
export const worldSeedOf = (value: string | number): number => xmur3(`world:${value}`) >>> 1;

export const isLegacy = (run: Pick<RunState, 'season'>): boolean => run.season === LEGACY_SEASON;

/** A random stream of one piece of the run's world (see the module comment). */
export const worldRng = (run: Pick<RunState, 'worldSeed'>, namespace: string, ...keys: (string | number)[]): Rng =>
  new Rng(seedFor(run.worldSeed, namespace, ...keys));

/** The world of a new run: its seed and its season (from server/content/world.json or WORLD_SEED / WORLD_SEASON). */
export interface WorldConfig {
  seed: number;
  season: string;
}
