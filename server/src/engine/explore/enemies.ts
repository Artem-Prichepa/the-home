/**
 * Enemies of a battle map in exploration: placed once, at the first visit, on the spawn cells of `zones.enemySpawn`.
 * Who they are comes from the same code as the fights on the Zone map: `localKind` (who holds or lives at the
 * location) and `EnemyFactory` (a template by day / night weights near the level of the location's danger). The rolls
 * use an Rng of their own, derived from the run seed and the map id, so they never shift the world's random stream.
 * They do not move or attack yet.
 */
import type { BattleMap, Point } from '../../battlemap/core';
import { isNight } from '../clock';
import { EnemyFactory, localKind } from '../combat/enemyFactory';
import { deriveRng } from '../rng';
import type { Content, LocationDef, RunState } from '../types';
import { effectiveDanger } from '../world/common';
import type { EnemyGroupRunState, MapRunState } from './state';

/** FNV-1a of a string: turns a map id into a counter for deriveRng. */
function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Enemy groups of a map at the first visit, by group number (spawns without a group form group 0). */
export function placeEnemies(run: RunState, content: Content, location: LocationDef, map: BattleMap): Record<string, EnemyGroupRunState> {
  const spawns = map.zones.enemySpawn;
  if (!spawns.length) return {};
  const cfg = content.balance.exploration;
  const rng = deriveRng(run.rngSeed, hashId(map.id));
  const factory = new EnemyFactory(content);
  const danger = effectiveDanger(run, content, location.id);
  const night = isNight(run.elapsedMinutes, content.balance);
  const groups = [...new Set(spawns.map((s) => s.group ?? 0))].sort((a, b) => a - b);
  const out: Record<string, EnemyGroupRunState> = {};
  for (const group of groups) {
    const members = spawns.filter((s) => (s.group ?? 0) === group);
    const kind = localKind(run, content, location.id, rng);
    out[String(group)] = {
      group,
      enemies: members.map((s) => ({ type: factory.create({ kind, danger, night }, rng).templateId, x: s.x, y: s.y, alive: true })),
      behavior: members.find((s) => s.behavior)?.behavior ?? (cfg.defaultBehavior as EnemyGroupRunState['behavior']),
      alertRadius: members.find((s) => s.alertRadius)?.alertRadius ?? cfg.defaultAlertRadius,
      alerted: false,
    };
  }
  return out;
}

export interface SeenEnemy {
  group: number;
  /** Index in its group. */
  index: number;
  type: string;
  x: number;
  y: number;
  behavior: EnemyGroupRunState['behavior'];
  alerted: boolean;
}

/** Living enemies standing on the given cells (the visible ones: nothing is shown in the fog). */
export function enemiesOn(state: MapRunState, cells: ReadonlySet<number>, width: number): SeenEnemy[] {
  const out: SeenEnemy[] = [];
  for (const g of Object.values(state.enemies)) {
    g.enemies.forEach((e, index) => {
      if (e.alive && cells.has(e.y * width + e.x)) out.push({ group: g.group, index, type: e.type, x: e.x, y: e.y, behavior: g.behavior, alerted: g.alerted });
    });
  }
  return out.sort((a, b) => a.group - b.group || a.index - b.index);
}

/** Whether a living enemy stands on the cell. */
export function enemyAt(state: MapRunState, p: Point): boolean {
  return Object.values(state.enemies).some((g) => g.enemies.some((e) => e.alive && e.x === p.x && e.y === p.y));
}
