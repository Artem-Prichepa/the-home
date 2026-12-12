/**
 * Enemies of a battle map in exploration: placed once, at the first visit, on the spawn cells of `zones.enemySpawn`.
 * Who they are comes from the same code as the fights on the Zone map: `localKind` (who holds or lives at the
 * location) and `EnemyFactory` (a template by day / night weights near the level of the location's danger). The rolls
 * use an Rng of their own, derived from the shared world's seed and the map id (the run seed in legacy runs), so they
 * never shift the run's random stream.
 * They do not move or attack yet.
 */
import type { BattleMap, Point } from '../../battlemap/core';
import { isNight } from '../clock';
import { EnemyFactory, localKind } from '../combat/enemyFactory';
import type { Content, LocationDef, RunState } from '../types';
import { effectiveDanger } from '../world/common';
import { mapWorldRng } from './seed';
import type { EnemyGroupRunState, MapRunState } from './state';

/** Enemy groups of a map at the first visit, by group number (spawns without a group form group 0). */
export function placeEnemies(run: RunState, content: Content, location: LocationDef, map: BattleMap): Record<string, EnemyGroupRunState> {
  const spawns = map.zones.enemySpawn;
  if (!spawns.length) return {};
  const cfg = content.balance.exploration;
  // Who stands on the map is the shared world's: the same in every run of a season (for the same danger and time).
  const rng = mapWorldRng(run, map.id, 'enemies', map.id);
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
  /** `g<group>-<index>`: what POST …/exploration/engage names. */
  uid: string;
  group: number;
  /** Index in its group. */
  index: number;
  type: string;
  x: number;
  y: number;
  behavior: EnemyGroupRunState['behavior'];
  alerted: boolean;
  /** Its group was talked down in a standoff: it will not attack unless attacked. */
  peaceful: boolean;
}

/** Living enemies standing on the given cells (the visible ones: nothing is shown in the fog). */
export function enemiesOn(state: MapRunState, cells: ReadonlySet<number>, width: number): SeenEnemy[] {
  const out: SeenEnemy[] = [];
  for (const g of Object.values(state.enemies)) {
    g.enemies.forEach((e, index) => {
      if (e.alive && cells.has(e.y * width + e.x)) {
        out.push({ uid: `g${g.group}-${index}`, group: g.group, index, type: e.type, x: e.x, y: e.y, behavior: g.behavior, alerted: g.alerted || !!e.alerted, peaceful: !!g.peaceful });
      }
    });
  }
  return out.sort((a, b) => a.group - b.group || a.index - b.index);
}

/** Whether a living enemy stands on the cell. */
export function enemyAt(state: MapRunState, p: Point): boolean {
  return Object.values(state.enemies).some((g) => g.enemies.some((e) => e.alive && e.x === p.x && e.y === p.y));
}
