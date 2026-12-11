import fs from 'node:fs';
import path from 'node:path';
import type { BattleCatalog, BattleMap, MapObject, MapZones } from '../src/battlemap/core';
import { BATTLEMAPS_DIR } from '../src/battlemap/store';
import { validateBattleMap, validateCatalog } from '../src/battlemap/validate';
import { loadGridContent } from '../src/content/loader';
import { startBattle, type BattleSetup } from '../src/engine/battle/battle';
import type { BattleEnv, BattleState } from '../src/engine/battle/types';
import type { CombatEnemy, RunState } from '../src/engine/types';
import { FIXTURE_MAPS_DIR } from './fixtures';
import { content, ctxOf, makeRun } from './helpers';

export const grid = loadGridContent();

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(BATTLEMAPS_DIR, file), 'utf8'));
}

const catalogResult = validateCatalog(readJson('objects.json'));
if (!catalogResult.ok) throw new Error('objects.json is broken');
/** The real object catalog. */
export const realCatalog = catalogResult.catalog;

/** The real catalog plus a 1x1 wall that blocks movement and sight (the catalog has no such small piece yet). */
export const testCatalog: BattleCatalog = {
  ...realCatalog,
  objects: [
    ...realCatalog.objects,
    { id: 'wall-test', footprint: { w: 1, h: 1 }, passable: false, blocksLos: true, cover: 'full', sprite: '/art/battle/objects/wall-test.webp' },
  ],
};

/** The version 1 sample `depot-1` (test fixture): the field of the whole-battle tests and their fixed seeds. */
export function loadDepot(): BattleMap {
  const result = validateBattleMap(JSON.parse(fs.readFileSync(path.join(FIXTURE_MAPS_DIR, 'depot-1.json'), 'utf8')), realCatalog);
  if (!result.ok) throw new Error('depot-1.json is broken');
  return result.map;
}

/**
 * A map drawn with characters: `.` asphalt, `~` mud (difficult), `#` wall, `c` crate (half cover), `D`/`d` closed /
 * open door, `W`/`w` closed / open window, `S` player start, `E` enemy spawn (group 1), `F` enemy spawn (group 2),
 * `X` exit (the zone cells are asphalt).
 */
export function mapOf(rows: string[]): BattleMap {
  const objects: MapObject[] = [];
  const zones: MapZones = { playerStart: [], enemySpawn: [], exit: [] };
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === '#') objects.push({ id: 'wall-test', x, y, rot: 0 });
      if (ch === 'c') objects.push({ id: 'crate-wood', x, y, rot: 0 });
      if (ch === 'D' || ch === 'd') objects.push({ id: 'door-wood', x, y, rot: 0, open: ch === 'd' });
      if (ch === 'W' || ch === 'w') objects.push({ id: 'window-frame', x, y, rot: 0, open: ch === 'w' });
      if (ch === 'S') zones.playerStart.push({ x, y });
      if (ch === 'E') zones.enemySpawn.push({ x, y, group: 1 });
      if (ch === 'F') zones.enemySpawn.push({ x, y, group: 2 });
      if (ch === 'X') zones.exit.push({ x, y });
    }),
  );
  return {
    version: 1,
    id: 'test',
    name: 'test',
    tags: [],
    width: rows[0].length,
    height: rows.length,
    ground: rows.map((row) => [...row].map((ch) => (ch === '~' ? 'mud' : 'asphalt'))),
    objects,
    cells: [],
    zones,
  };
}

/** An enemy straight from its template, at its own level (what EnemyFactory gives without scaling). */
export function enemyOf(id: string, patch: Partial<CombatEnemy> = {}): CombatEnemy {
  const t = content.enemies.find((e) => e.id === id);
  if (!t) throw new Error(`no enemy ${id}`);
  return {
    templateId: t.id,
    kind: t.kind,
    level: t.level,
    hp: t.hp,
    maxHp: t.hp,
    ac: t.ac,
    attackBonus: t.attackBonus,
    damageDice: t.damageDice,
    damageBonus: 0,
    fleeDc: 0,
    xp: t.xp,
    icon: t.icon,
    ...patch,
  };
}

export function envOf(map: BattleMap, run: RunState = makeRun({ empty: true }), catalog: BattleCatalog = testCatalog): BattleEnv {
  return { ctx: ctxOf(run), grid, map, catalog };
}

/** A battle on `map` with the enemies' first turns not played yet. */
export function battleOn(map: BattleMap, enemies: (CombatEnemy | string)[], setup: Partial<BattleSetup> = {}, run?: RunState): { env: BattleEnv; battle: BattleState } {
  const env = envOf(map, run);
  const battle = startBattle(env, {
    seed: 1,
    enemies: enemies.map((e) => ({ enemy: typeof e === 'string' ? enemyOf(e) : e })),
    runEnemies: false,
    ...setup,
  });
  return { env, battle };
}

/** Gives the turn to `id` with a full set of actions (tests set up the moment they look at). */
export function turnOf(env: BattleEnv, battle: BattleState, id: string): void {
  battle.turn = battle.order.indexOf(id);
  battle.actionsLeft = env.grid.rules.actionsPerTurn;
  battle.attacksThisTurn = 0;
}

export function place(battle: BattleState, id: string, x: number, y: number): void {
  const c = battle.combatants.find((b) => b.id === id);
  if (!c) throw new Error(`no combatant ${id}`);
  c.x = x;
  c.y = y;
}
