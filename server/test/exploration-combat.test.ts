import { afterAll, beforeAll, describe, expect, it, it as vitestIt } from 'vitest';
import { seedCatalog } from '../src/db/seed';
import { catalogIndex, objectAt, type BattleMap } from '../src/battlemap/core';
import { createMap, placeObject, toggleZone } from '../src/battlemap/edit';
import { setCell } from '../src/battlemap/parts';
import { battleGrid, distance } from '../src/engine/battle/field';
import { enemyMode, tickEnemies } from '../src/engine/explore/ai';
import { explorationBattle, explorationCombatView } from '../src/engine/explore/combat';
import { emitNoise } from '../src/engine/explore/noise';
import { lookAround, visibleNow } from '../src/engine/explore/explore';
import { createMapRunState, decodeExplored, encodeExplored, isObjectOpen, withCorpses, type EnemyGroupRunState, type MapRunState } from '../src/engine/explore/state';
import { liveMap } from '../src/engine/explore/vision';
import { GameError, type CombatEnemy, type RunState } from '../src/engine/types';
import { GameService } from '../src/http/game';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { exploreContent, exploreEngine, HALL1, HALL1_CONTAINERS, HALL1_INDEX, inHall1, mapModeRaw, placePlayer } from './explore-fixture';

const library = exploreContent.exploration!;
const cfg = exploreContent.balance.exploration;

// ---------- a small map of its own for the enemy moves ----------

/**
 * 12x7 asphalt with a wall down column 6 (rows 0-6) and a wooden door in it at (6, 3); `locked` gives the door a lock.
 * The hero stands at (1, 3), west of the wall.
 */
function walledMap(locked: boolean): BattleMap {
  let map = createMap({ id: 'ai-map', name: 'AI', width: 12, height: 7, texture: 'asphalt' });
  for (let y = 0; y < 7; y++) if (y !== 3) map = setCell(map, 6, y, { passable: false, blocksLos: true, cover: 'full' });
  map = placeObject(map, library.catalog, 'door-wood', 6, 3);
  if (locked) map = { ...map, objects: map.objects.map((o) => ({ ...o, lock: { dc: 15, methods: ['lockpick' as const] } })) };
  return map;
}

/** A map state with one group of one enemy at `at`. */
function stateWith(map: BattleMap, behavior: EnemyGroupRunState['behavior'], at: { x: number; y: number }, hero = { x: 1, y: 3 }): MapRunState {
  const state = createMapRunState(map, hero);
  state.enemies = { '1': { group: 1, behavior, alertRadius: 3, alerted: false, enemies: [{ type: 'gnasher', x: at.x, y: at.y, alive: true }] } };
  return state;
}

/** Content whose library knows the extra map (the enemy moves read the catalogs from it). */
const content = exploreContent;
const enemy = (s: MapRunState) => s.enemies['1'].enemies[0];
const noise = (s: MapRunState, map: BattleMap, at: { x: number; y: number }, radius = 20) => emitNoise(s, at, radius, new Set(), map.width);

describe('enemy moves in exploration (tickEnemies)', () => {
  it('a sleeper stays asleep in silence and wakes from a noise; a guard walks to the noise one cell a minute', () => {
    const map = walledMap(false);
    const sleeper = stateWith(map, 'sleep', { x: 10, y: 3 });
    expect(tickEnemies(content, map, sleeper, 10).spotted).toBeNull();
    expect(enemy(sleeper)).toMatchObject({ x: 10, y: 3 });
    expect(enemyMode(sleeper.enemies['1'], enemy(sleeper))).toBe('sleep');

    noise(sleeper, map, { x: 8, y: 3 });
    tickEnemies(content, map, sleeper, 1);
    expect(enemy(sleeper)).toMatchObject({ x: 9, y: 3, mode: 'investigate' });

    const guard = stateWith(map, 'guard', { x: 11, y: 0 });
    noise(guard, map, { x: 8, y: 3 });
    for (let minute = 1; minute <= 3; minute++) {
      const before = { ...enemy(guard) };
      tickEnemies(content, map, guard, 1);
      // Exactly one step (a diagonal counts as one cell) each minute.
      expect(Math.max(Math.abs(enemy(guard).x - before.x), Math.abs(enemy(guard).y - before.y))).toBe(1);
    }
    expect(enemy(guard)).toMatchObject({ x: 8, y: 3 });
  });

  it('at the noise it searches for searchMinutes, then goes back to standing, calm', () => {
    const map = walledMap(false);
    const s = stateWith(map, 'guard', { x: 9, y: 3 });
    noise(s, map, { x: 8, y: 3 });
    tickEnemies(content, map, s, 1);
    expect(enemy(s)).toMatchObject({ x: 8, y: 3, mode: 'search', searchLeft: cfg.enemies.searchMinutes });
    tickEnemies(content, map, s, cfg.enemies.searchMinutes - 1);
    expect(enemy(s).mode).toBe('search');
    tickEnemies(content, map, s, 1);
    expect(enemy(s).mode).toBe('idle');
    expect(enemy(s).alerted).toBeUndefined();
    expect(enemy(s).heard).toBeUndefined();
  });

  it('a closed door is opened on the way; a locked one is not: the enemy searches at the door instead', () => {
    const open = walledMap(false);
    const s = stateWith(open, 'guard', { x: 9, y: 3 }, { x: 1, y: 0 });
    noise(s, open, { x: 3, y: 3 });
    tickEnemies(content, open, s, 3);
    // Three steps west: the third is into the doorway, and the door opens as it steps in.
    expect(enemy(s)).toMatchObject({ x: 6, y: 3 });
    expect(isObjectOpen(open, s, 0)).toBe(true);

    const locked = walledMap(true);
    const t = stateWith(locked, 'guard', { x: 9, y: 3 }, { x: 1, y: 0 });
    noise(t, locked, { x: 3, y: 3 });
    tickEnemies(content, locked, t, 10);
    expect(isObjectOpen(locked, t, 0)).toBe(false);
    expect(enemy(t).x).toBeGreaterThan(6);
    expect(['search', 'idle']).toContain(enemy(t).mode);
  });

  it('an enemy that sees the hero, or stands next to them, spots them; a sleeper wakes only near and not behind cover', () => {
    const map = walledMap(false);
    const seeing = stateWith(map, 'guard', { x: 5, y: 3 }, { x: 1, y: 3 });
    expect(tickEnemies(content, map, seeing, 0).spotted).toEqual({ group: 1, index: 0 });
    // Behind the wall it sees nothing.
    expect(tickEnemies(content, map, stateWith(map, 'guard', { x: 9, y: 1 }, { x: 1, y: 3 }), 5).spotted).toBeNull();
    // A sleeper 4 cells away (radius 3) sleeps on; at 3 it wakes.
    expect(tickEnemies(content, map, stateWith(map, 'sleep', { x: 5, y: 3 }, { x: 1, y: 3 }), 5).spotted).toBeNull();
    expect(tickEnemies(content, map, stateWith(map, 'sleep', { x: 4, y: 3 }, { x: 1, y: 3 }), 0).spotted).toEqual({ group: 1, index: 0 });
    // Full cover between them (a low wall next to the hero: it hides, but does not block the sight) keeps a sleeper
    // asleep; a crate is only half cover and does not.
    const covered = setCell(map, 2, 3, { passable: false, blocksLos: false, cover: 'full' });
    expect(tickEnemies(content, covered, stateWith(covered, 'sleep', { x: 4, y: 3 }, { x: 1, y: 3 }), 3).spotted).toBeNull();
  });

  it('a patrol walks its route round and round; without a route it stands', () => {
    let map = toggleZone(createMap({ id: 'patrol-map', name: 'P', width: 10, height: 6, texture: 'asphalt' }), 'enemySpawn', 8, 0, 1);
    map = { ...map, zones: { ...map.zones, enemySpawn: [{ ...map.zones.enemySpawn[0], behavior: 'patrol', patrol: [{ x: 8, y: 2 }, { x: 8, y: 0 }] }] } };
    const s = stateWith(map, 'patrol', { x: 8, y: 0 }, { x: 0, y: 5 });
    const cells: string[] = [];
    for (let i = 0; i < 6; i++) {
      tickEnemies(content, map, s, 1);
      cells.push(`${enemy(s).x},${enemy(s).y}`);
    }
    expect(cells).toEqual(['8,1', '8,2', '8,1', '8,0', '8,1', '8,2']);
    const still = stateWith(createMap({ id: 'still', name: 'S', width: 10, height: 6, texture: 'asphalt' }), 'patrol', { x: 8, y: 0 }, { x: 0, y: 5 });
    tickEnemies(content, createMap({ id: 'still', name: 'S', width: 10, height: 6, texture: 'asphalt' }), still, 5);
    expect(enemy(still)).toMatchObject({ x: 8, y: 0 });
  });

  it('the same state gives the same moves (no dice)', () => {
    const map = walledMap(false);
    const runOnce = () => {
      const s = stateWith(map, 'sleep', { x: 11, y: 6 }, { x: 0, y: 0 });
      noise(s, map, { x: 2, y: 2 });
      tickEnemies(content, map, s, 7);
      return s;
    };
    expect(runOnce()).toEqual(runOnce());
  });
});

// ---------- fights on the test maps ----------

/** The first floor with its lower room's locked door open, the hero at `at`. */
function lowerRoomOpen(at: { x: number; y: number }): RunState {
  const run = inHall1(at);
  const state = run.mapStates['test-hall-1'];
  state.objects[HALL1.lockedDoor] = { open: true, unlocked: true };
  lookAround(exploreContent, library.maps.get('test-hall-1')!, state);
  return run;
}

const hall1 = (run: RunState) => run.mapStates['test-hall-1'];
const guardOf = (run: RunState) => hall1(run).enemies['1'].enemies[0];
const sleeperOf = (run: RunState) => hall1(run).enemies['2'].enemies[0];

/** A weak stat block for a test enemy (one hit kills it). */
function weak(run: RunState, group: string): void {
  const e = hall1(run).enemies[group].enemies[0];
  const stats: CombatEnemy = { templateId: e.type, kind: 'mutants', level: 1, hp: 1, maxHp: 1, ac: 5, attackBonus: 0, damageDice: '1d2', damageBonus: 0, fleeDc: 10, xp: 5, icon: 'x' };
  e.stats = stats;
}

/** Plays the hero's turns (shooting the first enemy it sees, else ending the turn) until the fight is over. */
function fightOut(run: RunState): RunState {
  for (let i = 0; i < 60 && explorationBattle(run); i++) {
    const view = explorationCombatView(run, exploreContent)!;
    const target = view.combatants.find((c) => c.side === 'enemy');
    try {
      run = target ? exploreEngine.combat(run, 'attack', undefined, { target: target.id }).run : exploreEngine.combat(run, 'endTurn').run;
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      run = exploreEngine.combat(run, 'endTurn').run;
    }
  }
  return run;
}

describe('a fight starts in exploration', () => {
  it('a walk stops (interrupted) when an enemy spots the hero; the fight is on this map, with its doors and containers', () => {
    const run = lowerRoomOpen({ x: 9, y: 5 });
    // In the doorway the hero sees the guard (and stops, as before), the guard does not see the hero yet.
    const first = exploreEngine.move(run, 9, 7);
    expect(first.move).toMatchObject({ to: { x: 9, y: 6 }, stop: 'enemy_spotted' });
    expect(first.run.mode).toBe('plan');
    // One more step into the room and the guard sees the hero: the walk is interrupted and the fight begins.
    const r = exploreEngine.move(first.run, 9, 8);
    expect(r.move.stop).toBe('interrupted');
    expect(r.move.to).toEqual({ x: 9, y: 7 });
    expect(r.run.mode).toBe('combat');
    expect(r.run.autoPause).toBe('combat');
    const state = hall1(r.run);
    const pending = state.pendingCombat!;
    expect(pending.trigger).toBe('spotted');
    const battle = pending.battle;
    const hero = battle.combatants.find((c) => c.side === 'hero')!;
    expect(hero).toMatchObject({ x: state.player.x, y: state.player.y });
    // The guard fights from where it stood (or from where it got on its first turn).
    expect(pending.participants).toContainEqual({ group: 1, index: 0 });
    // Doors as in the run: the opened lower door is open, the upper one closed; containers block.
    const map = withCorpses(library.maps.get('test-hall-1')!, state);
    const grid = battleGrid({ map: liveMap(map, state), catalog: library.catalog, containers: library.containers }, battle);
    const door = objectAt(map, library.catalog, 9, 6);
    expect(battle.open[String(door)]).toBe(true);
    expect(battle.open[String(objectAt(map, library.catalog, 2, 3))]).toBe(false);
    expect(grid[1][4].passable).toBe(false); // the safe
    expect(grid[3][2].passable).toBe(false); // the closed upper door
    expect(catalogIndex(library.catalog).objects.get(map.objects[door].id)?.openable).toBe(true);
  });

  it('a search is interrupted (nothing found) when an enemy comes into the room and sees the hero', () => {
    const run = inHall1({ x: 11, y: 2 });
    Object.assign(guardOf(run), { x: 13, y: 0, mode: 'idle' });
    const r = exploreEngine.search(run, HALL1_CONTAINERS.crate, 'normal');
    expect(r.search.interrupted).toBe(true);
    expect(r.search.found).toEqual([]);
    expect(hall1(r.run).containers[HALL1_CONTAINERS.crate]?.searched).toBeUndefined();
    expect(r.run.mode).toBe('combat');
  });

  it('enemies within the join radius of the hero take part, the others do not', () => {
    const near = lowerRoomOpen({ x: 7, y: 8 });
    // The sleeper (12, 8) is 5 cells away: within the radius (8).
    const a = exploreEngine.engage(near, 'g1-0').run;
    expect(hall1(a).pendingCombat!.participants).toEqual([
      { group: 1, index: 0 },
      { group: 2, index: 0 },
    ]);
    const far = lowerRoomOpen({ x: 1, y: 8 });
    // From (1, 8) the sleeper is 11 cells away.
    const b = exploreEngine.engage(far, 'g1-0').run;
    expect(hall1(b).pendingCombat!.participants).toEqual([{ group: 1, index: 0 }]);
    expect(distance(sleeperOf(b), hall1(b).player)).toBeGreaterThan(cfg.combat.joinRadius);
  });

  it('engage: an enemy out of sight or unknown is refused; during the fight every exploration action is in_combat', () => {
    const run = inHall1({ x: 1, y: 4 });
    expect(() => exploreEngine.engage(run, 'g1-0')).toThrow(expect.objectContaining({ code: 'enemy_not_visible' }));
    expect(() => exploreEngine.engage(run, 'g9-0')).toThrow(expect.objectContaining({ code: 'enemy_not_found' }));
    expect(() => exploreEngine.engage(run, 'boss')).toThrow(expect.objectContaining({ code: 'enemy_not_found' }));
    const fighting = exploreEngine.engage(lowerRoomOpen({ x: 7, y: 8 }), 'g1-0').run;
    for (const act of [
      () => exploreEngine.move(fighting, 7, 7),
      () => exploreEngine.search(fighting, HALL1_CONTAINERS.crate, 'quick'),
      () => exploreEngine.toggleObject(fighting, HALL1.doorA),
      () => exploreEngine.usePortal(fighting, 'to-yard'),
      () => exploreEngine.engage(fighting, 'g1-0'),
    ]) {
      expect(act).toThrow(expect.objectContaining({ code: 'in_combat' }));
    }
    expect(() => exploreEngine.advance(fighting, 10)).toThrow(expect.objectContaining({ code: 'clock_blocked' }));
  });
});

describe('the end of a fight in exploration', () => {
  it('block through POST …/combat: the hero’s view shows blocking and the log the block', () => {
    let run = exploreEngine.engage(lowerRoomOpen({ x: 7, y: 8 }), 'g1-0').run;
    expect(explorationCombatView(run, exploreContent)!.turn).toBe('hero');
    run = exploreEngine.combat(run, 'block').run;
    // The view tells how many actions a turn has, for the dots of what is left.
    expect(explorationCombatView(run, exploreContent)).toMatchObject({ actionsMax: 3, actionsLeft: 2 });

    const view = explorationCombatView(run, exploreContent)!;
    expect(view.combatants.find((c) => c.side === 'hero')).toMatchObject({ blocking: true });
    expect(view.combatants.filter((c) => c.side === 'enemy').every((c) => c.blocking === false)).toBe(true);
    expect(view.log.at(-1)).toEqual({ kind: 'block', who: 'hero' });
    expect(() => exploreEngine.combat(run, 'block')).toThrow(expect.objectContaining({ code: 'already_blocking' }));
  });

  it('victory: the fallen become corpse containers with loot, the map keeps its doors, containers and fog', () => {
    let run = lowerRoomOpen({ x: 7, y: 8 });
    weak(run, '1');
    weak(run, '2');
    hall1(run).containers[HALL1_CONTAINERS.crate] = { searched: 'quick', opened: true, items: [] };
    const explored = hall1(run).explored;
    run = exploreEngine.engage(run, 'g1-0').run;
    run = fightOut(run);
    const state = hall1(run);
    expect(state.pendingCombat).toBeNull();
    expect(run.mode).toBe('plan');
    expect(run.autoPause).toBeNull();
    expect(guardOf(run).alive).toBe(false);
    expect(sleeperOf(run).alive).toBe(false);
    expect(state.cleared).toBe(true);
    expect(state.corpses!.map((c) => c.id)).toEqual(['corpse-1', 'corpse-2']);
    expect(state.corpses!.every((c) => c.type === cfg.combat.corpseType)).toBe(true);
    for (const c of state.corpses!) expect(state.containers[c.id]?.items).toBeDefined();
    // Nothing else changed on the map: the open door, the searched crate, the explored cells (only more of them).
    expect(state.objects[HALL1.lockedDoor]).toMatchObject({ open: true, unlocked: true });
    expect(state.containers[HALL1_CONTAINERS.crate]).toMatchObject({ searched: 'quick' });
    expect(state.explored.length).toBeGreaterThanOrEqual(explored.length);
    // The corpses are searchable like any container; the exploration view shows them.
    const view = exploreEngine.move(run, state.corpses![0].x, Math.max(0, state.corpses![0].y - 1));
    expect(view.run.mode).toBe('plan');
    const corpse = state.corpses![0];
    placePlayer(run, corpse.x + 1 < 14 ? corpse.x + 1 : corpse.x - 1, corpse.y);
    const searched = exploreEngine.search(run, corpse.id, 'normal');
    expect(searched.search.interrupted).toBe(false);
    expect(hall1(searched.run).containers[corpse.id]).toMatchObject({ searched: 'normal' });
    // No kill loot in the bag besides what the corpses hold: the fight's deltas carry XP, not items.
    expect(Object.keys(run.inventory).filter((id) => id.startsWith('kill'))).toEqual([]);
  });

  it('an escape through an exit: the hero gets away from the enemies, who stay alerted', () => {
    let run = inHall1({ x: 1, y: 4 });
    Object.assign(guardOf(run), { x: 3, y: 5, mode: 'idle' });
    // The sleeper behind the wall would keep the whole hallway within the escape radius (see the next test).
    sleeperOf(run).alive = false;
    run = exploreEngine.engage(run, 'g1-0').run;
    for (let i = 0; i < 10 && explorationBattle(run); i++) {
      try {
        run = exploreEngine.combat(run, 'move', undefined, { x: 0, y: 4 }).run;
      } catch (e) {
        if (!(e instanceof GameError)) throw e;
        run = exploreEngine.combat(run, 'endTurn').run;
      }
    }
    expect(run.status).toBe('active');
    const state = hall1(run);
    expect(state.pendingCombat).toBeNull();
    expect(run.mode).toBe('plan');
    expect(guardOf(run)).toMatchObject({ alive: true, alerted: true, mode: 'investigate' });
    expect(distance(guardOf(run), state.player)).toBeGreaterThan(cfg.combat.escapeRadius);
  });

  it('an escape with no cell out of every enemy’s radius: the reachable cell farthest from them', () => {
    let run = inHall1({ x: 1, y: 4 });
    Object.assign(guardOf(run), { x: 3, y: 5, mode: 'idle' });
    run = exploreEngine.engage(run, 'g1-0').run;
    for (let i = 0; i < 10 && explorationBattle(run); i++) {
      try {
        run = exploreEngine.combat(run, 'move', undefined, { x: 0, y: 4 }).run;
      } catch (e) {
        if (!(e instanceof GameError)) throw e;
        run = exploreEngine.combat(run, 'endTurn').run;
      }
    }
    expect(run.status).toBe('active');
    const state = hall1(run);
    // The sleeper at (12, 8) behind the wall and the guard in the hallway leave no cell farther than 6 from both.
    const away = (p: { x: number; y: number }) => Math.min(distance(guardOf(run), p), distance(sleeperOf(run), p));
    expect(away(state.player)).toBeGreaterThan(away({ x: 0, y: 4 }));
    expect(run.mode).toBe('plan');
  });

  it('escape through a portal: next to it for one action, the run goes on the next map, the enemies stay alive', () => {
    let run = inHall1({ x: 1, y: 4 });
    Object.assign(guardOf(run), { x: 3, y: 5, mode: 'idle' });
    run = exploreEngine.engage(run, 'g1-0').run;
    expect(explorationCombatView(run, exploreContent)!.turn).toBe('hero');
    const battle = () => hall1(run).pendingCombat!.battle;
    expect(exploreContent.exploration!.grid!.rules.costs.escape).toBe(1);
    // Refusals change nothing: far from the stairs (11, 4), no such portal, no action left.
    expect(() => exploreEngine.combat(run, 'escape', undefined, { portalId: 'stairs-up' })).toThrow(expect.objectContaining({ code: 'too_far' }));
    expect(() => exploreEngine.combat(run, 'escape', undefined, { portalId: 'nowhere' })).toThrow(expect.objectContaining({ code: 'unknown_portal' }));
    const left = battle().actionsLeft;
    battle().actionsLeft = 0;
    expect(() => exploreEngine.combat(run, 'escape', undefined, { portalId: 'to-yard' })).toThrow(expect.objectContaining({ code: 'not_enough_actions' }));
    battle().actionsLeft = 1;
    expect(left).toBeGreaterThanOrEqual(1);
    const guardAt = battle().combatants.find((c) => c.side === 'enemy')!;
    const where = { x: guardAt.x, y: guardAt.y, hp: guardAt.hp };
    const r = exploreEngine.combat(run, 'escape', undefined, { portalId: 'to-yard' });
    run = r.run;
    // Out through the door into the yard, as a usual portal would take the hero.
    expect(run.exploration).toMatchObject({ mapId: 'test-yard' });
    const entry = library.maps.get('test-yard')!.entries!.find((e) => e.id === 'from-hall')!;
    expect(run.mapStates['test-yard'].player).toEqual({ x: entry.x, y: entry.y });
    expect(r.events.map((e) => e.type)).toEqual(expect.arrayContaining(['ExplorationCombatEnded', 'MapEntered']));
    expect(r.events.find((e) => e.type === 'ExplorationCombatEnded')).toMatchObject({ data: { status: 'escaped' } });
    // The fight is over; the guard stays where the fight left it, alive, with its wounds, alerted.
    expect(hall1(run).pendingCombat).toBeNull();
    expect(guardOf(run)).toMatchObject({ alive: true, alerted: true, x: where.x, y: where.y });
    expect(guardOf(run).stats?.hp).toBe(where.hp);
    expect(explorationBattle(run)).toBeNull();
  });

  it('escape: a locked portal is refused (no lock opens in a fight); the usual portal action stays in_combat', () => {
    const portal = library.maps.get('test-hall-1')!.portals!.find((p) => p.id === 'to-yard')!;
    portal.lock = { dc: 12, methods: ['force'] };
    try {
      let run = inHall1({ x: 1, y: 4 });
      Object.assign(guardOf(run), { x: 3, y: 5, mode: 'idle' });
      run = exploreEngine.engage(run, 'g1-0').run;
      expect(() => exploreEngine.combat(run, 'escape', undefined, { portalId: 'to-yard' })).toThrow(expect.objectContaining({ code: 'locked' }));
      expect(() => exploreEngine.usePortal(run, 'to-yard')).toThrow(expect.objectContaining({ code: 'in_combat' }));
      expect(hall1(run).pendingCombat).not.toBeNull();
    } finally {
      delete portal.lock;
    }
  });

  it('the fog lifts in a fight: the hero’s step and an opened door add explored cells, the view gives them', () => {
    const map = library.maps.get('test-hall-1')!;
    const count = (s: string) => decodeExplored(s, map.width, map.height).length;
    let run = inHall1({ x: 1, y: 4 });
    Object.assign(guardOf(run), { x: 3, y: 5, mode: 'idle' });
    run = exploreEngine.engage(run, 'g1-0').run;
    // Only what the hero sees now is explored: behind the closed upper door (2, 3) the room is dark.
    const state = hall1(run);
    state.explored = encodeExplored(visibleNow(exploreContent, withCorpses(map, state), state), map.width, map.height);
    const before = count(state.explored);
    run = exploreEngine.combat(run, 'openObject', undefined, { object: HALL1_INDEX.doorA }).run;
    const afterDoor = count(hall1(run).explored);
    expect(afterDoor).toBeGreaterThan(before);
    // Back to the cells seen from the hero's cell, then a step: the fog lifts around the new cell.
    hall1(run).explored = '';
    run = exploreEngine.combat(run, 'move', undefined, { x: 1, y: 5 }).run;
    const explored = hall1(run).explored;
    expect(count(explored)).toBeGreaterThan(0);
    expect(decodeExplored(explored, map.width, map.height)).toContainEqual({ x: 1, y: 5 });
    // The fight's view carries the fog and what the hero sees now (a fight still on, or the map's state after it).
    const view = explorationCombatView(run, exploreContent);
    if (view) {
      expect(view.explored).toBe(explored);
      expect(decodeExplored(view.visible, map.width, map.height)).toContainEqual({ x: 1, y: 5 });
    }
  });

  it('defeat is the run’s own death: the fight is gone and the run is over', () => {
    let run = lowerRoomOpen({ x: 5, y: 8 });
    run.hero.hp = 1;
    run = exploreEngine.engage(run, 'g1-0').run;
    for (let i = 0; i < 40 && run.status === 'active'; i++) run = exploreEngine.combat(run, 'endTurn').run;
    expect(run.status).toBe('dead');
    expect(run.mode).toBe('dead');
    expect(hall1(run).pendingCombat).toBeNull();
  });
});

// ---------- storage: the memory repositories and PostgreSQL ----------

const raw = mapModeRaw();
let pgDb: TestDatabase | null = null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  ['memory', async () => createMemoryRepositories(raw), async () => {}, true],
  [
    'prisma (PostgreSQL)',
    async () => {
      pgDb = await createTestDatabase('explore_combat');
      await seedCatalog(pgDb.db, raw);
      return createPrismaRepositories(pgDb.db);
    },
    async () => pgDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
])('a fight in exploration in the run repository: %s', (_name, makeRepos, dropRepos, enabled) => {
  const it = enabled ? vitestIt : vitestIt.skip;
  let repos: Repositories;
  beforeAll(async () => {
    if (enabled) repos = await makeRepos();
  }, 60_000);
  afterAll(async () => dropRepos());

  it('the fight in progress and, after it, the corpses come back from storage; leaving the map and coming back keeps everything', async () => {
    let run = lowerRoomOpen({ x: 7, y: 8 });
    weak(run, '1');
    weak(run, '2');
    run = exploreEngine.engage(run, 'g1-0').run;
    run.userId = (await repos.users.create(`fighter-${_name.length}`, 'x')).id;
    run = await repos.runs.create(run);
    expect(await repos.runs.findById(run.id)).toEqual(run);
    expect(hall1((await repos.runs.findById(run.id))!).pendingCombat?.battle.combatants.length).toBe(3);
    run = fightOut(run);
    await repos.runs.save(run);
    const back = (await repos.runs.findById(run.id))!;
    expect(back).toEqual(run);
    expect(hall1(back).corpses).toHaveLength(2);
    // Out through the portal to the yard and back in.
    placePlayer(back, 1, 4);
    let next = exploreEngine.usePortal(back, 'to-yard').run;
    placePlayer(next, 12, 6);
    next = exploreEngine.usePortal(next, 'to-hall').run;
    const again = hall1(next);
    expect(again.corpses).toEqual(hall1(run).corpses);
    expect(again.enemies).toEqual(hall1(run).enemies);
    expect(again.objects).toEqual(hall1(run).objects);
    expect(again.containers).toEqual(hall1(run).containers);
  });
});

describe('the API during a fight', () => {
  it('GET exploration gives the fight instead of the map; an exploration action is in_combat; the fight hides unseen enemies', async () => {
    const repos = createMemoryRepositories();
    const service = new GameService(repos, exploreContent);
    const user = await repos.users.create('api-fighter', 'x');
    let run = lowerRoomOpen({ x: 1, y: 8 });
    run.userId = user.id;
    run = await repos.runs.create(run);
    const started = await service.explore(user.id, run.id, (e, r) => e.engage(r, 'g1-0'));
    expect(started.exploration).toBeNull();
    expect(started.combatStarted).toBe(true);
    expect(started.combat).toMatchObject({ mapId: 'test-hall-1', trigger: 'engage' });
    expect(started.run!.battle).toEqual(started.combat);
    const got = await service.exploration(user.id, run.id);
    expect(got).toEqual({ exploration: null, combat: started.combat });
    await expect(service.explore(user.id, run.id, (e, r) => e.move(r, 1, 7))).rejects.toMatchObject({ code: 'in_combat' });
    // The sleeper far away in the dark is not in the fight and not shown.
    expect(started.combat!.combatants.map((c) => c.id)).not.toContain('e2');
  });
});
