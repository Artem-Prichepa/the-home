import { describe, expect, it } from 'vitest';
import { behaviors, nearestOpponent } from '../src/engine/battle/ai';
import { heroCommand, runEnemyTurns, startBattle } from '../src/engine/battle/battle';
import { act, checkCommand } from '../src/engine/battle/commands';
import { battleGrid, coverBetween, distance, hasLineOfSight } from '../src/engine/battle/field';
import { combatantOf, currentActor, heroOf, isAlive } from '../src/engine/battle/state';
import type { BattleEnv, BattleState, CommandInput } from '../src/engine/battle/types';
import { EnemyFactory } from '../src/engine/combat/enemyFactory';
import { Rng } from '../src/engine/rng';
import { battleOn, enemyOf, grid, loadDepot, mapOf, place, realCatalog, testCatalog, turnOf } from './battle-helpers';
import { content, ctxOf, makeRun } from './helpers';

const self = (battle: BattleState, id: string) => {
  const c = combatantOf(battle, id);
  if (!c) throw new Error(`no ${id}`);
  return c;
};

describe('grid battle: enemy strategies', () => {
  it('rush runs at the hero over two moves and strikes with the third action', () => {
    const { env, battle } = battleOn(mapOf(['S.........', '..........', '.........E']), ['gnasher']);
    turnOf(env, battle, 'e1');
    const first = behaviors.rush.decide(env, battle, self(battle, 'e1'));
    expect(first?.type).toBe('move');
    runEnemyTurns(env, battle);
    const moves = battle.log.filter((e) => e.kind === 'move' && e.who === 'e1');
    expect(moves).toHaveLength(2);
    expect(distance(self(battle, 'e1'), heroOf(battle))).toBe(1);
    expect(battle.log.some((e) => e.kind === 'attack' && e.who === 'e1' && e.target === 'hero')).toBe(true);
    // The hero's turn now, with a full set of actions.
    expect(currentActor(battle).id).toBe('hero');
    expect(battle.actionsLeft).toBe(3);
    // Next to the hero the first choice is a blow.
    turnOf(env, battle, 'e1');
    expect(behaviors.rush.decide(env, battle, self(battle, 'e1'))).toEqual({ type: 'attack', target: 'hero' });
  });

  it('rush opens a closed door on its way', () => {
    const map = mapOf(['S.#..', '..D.E', '..#..']);
    const door = map.objects.findIndex((o) => o.id === 'door-wood');
    const { env, battle } = battleOn(map, ['gnasher']);
    turnOf(env, battle, 'e1');
    const steps: (CommandInput | null)[] = [];
    for (let i = 0; i < 3; i++) {
      const next = behaviors.rush.decide(env, battle, self(battle, 'e1'));
      steps.push(next);
      if (next) act(env, battle, 'e1', next);
    }
    expect(steps).toEqual([
      { type: 'move', x: 3, y: 1 },
      { type: 'openObject', object: door, open: true },
      { type: 'move', x: 1, y: 1 },
    ]);
    expect(battle.open[door]).toBe(true);
  });

  it('keepDistance steps back from a hero who came close, then shoots; from far enough it shoots at once', () => {
    const { env, battle } = battleOn(mapOf(['..........', '..........', '..S.E.....', '..........', '..........']), ['lock_gunner']);
    place(battle, 'e1', 3, 2);
    turnOf(env, battle, 'e1');
    const step = behaviors.keepDistance.decide(env, battle, self(battle, 'e1'));
    expect(step?.type).toBe('move');
    if (step?.type !== 'move') return;
    const d = distance(step, heroOf(battle));
    expect(d).toBeGreaterThanOrEqual(grid.rules.ai.keepDistanceMin);
    // Within the first `step` of the range: no distance penalty for the next shot.
    expect(d).toBeLessThanOrEqual(5);
    expect(hasLineOfSight(battleGrid(env, battle), step, heroOf(battle))).toBe(true);
    act(env, battle, 'e1', step);
    expect(behaviors.keepDistance.decide(env, battle, self(battle, 'e1'))).toEqual({ type: 'attack', target: 'hero' });
    place(battle, 'e1', 7, 2);
    turnOf(env, battle, 'e1');
    expect(behaviors.keepDistance.decide(env, battle, self(battle, 'e1'))).toEqual({ type: 'attack', target: 'hero' });
  });

  it('keepDistance comes into sight when a wall hides the hero', () => {
    const { env, battle } = battleOn(mapOf(['..........', 'S...#...E.', '..........']), ['lock_gunner']);
    place(battle, 'e1', 5, 1);
    turnOf(env, battle, 'e1');
    expect(hasLineOfSight(battleGrid(env, battle), self(battle, 'e1'), heroOf(battle))).toBe(false);
    const step = behaviors.keepDistance.decide(env, battle, self(battle, 'e1'));
    expect(step?.type).toBe('move');
    if (step?.type === 'move') expect(hasLineOfSight(battleGrid(env, battle), step, heroOf(battle))).toBe(true);
  });

  it('seekCover moves behind cover within one move, then shoots from there', () => {
    const { env, battle } = battleOn(mapOf(['.......E..', '..........', 'S.....c...', '..........']), ['lock_scout']);
    turnOf(env, battle, 'e1');
    const grid0 = battleGrid(env, battle);
    expect(coverBetween(grid0, heroOf(battle), self(battle, 'e1'))).toBe('none');
    const step = behaviors.seekCover.decide(env, battle, self(battle, 'e1'));
    expect(step?.type).toBe('move');
    if (step?.type !== 'move') return;
    expect(coverBetween(grid0, heroOf(battle), step)).toBe('half');
    act(env, battle, 'e1', step);
    expect(behaviors.seekCover.decide(env, battle, self(battle, 'e1'))).toEqual({ type: 'attack', target: 'hero' });
  });

  it('seekCover without any cover on the map keeps its distance instead', () => {
    const { env, battle } = battleOn(mapOf(['S...................', '...................E']), ['lock_scout']);
    turnOf(env, battle, 'e1');
    const scout = self(battle, 'e1');
    expect(checkCommand(env, battle, 'e1', { type: 'attack', target: 'hero' })).toMatchObject({ ok: false, code: 'out_of_range' });
    expect(behaviors.seekCover.decide(env, battle, scout)).toEqual(behaviors.keepDistance.decide(env, battle, scout));
    expect(behaviors.seekCover.decide(env, battle, scout)?.type).toBe('move');
  });

  it('enemies of one battle act one after another, each by its own behaviour', () => {
    const map = mapOf(['S.........', '..........', '......c...', '.........E', '.........F']);
    const { env, battle } = startBattleWith(map, [
      { id: 'gnasher', group: 1 },
      { id: 'lock_scout', group: 2 },
    ]);
    turnOf(env, battle, 'hero');
    heroCommand(env, battle, { type: 'endTurn' });
    expect(currentActor(battle).id).toBe('hero');
    expect(battle.round).toBe(2);
    for (const id of ['e1', 'e2']) expect(battle.log.some((e) => e.kind === 'turn' && e.who === id)).toBe(true);
    expect(self(battle, 'e1').behavior).toBe('rush');
    expect(self(battle, 'e2').behavior).toBe('seekCover');
  });
});

function startBattleWith(map: ReturnType<typeof mapOf>, list: { id: string; group: number }[]): { env: BattleEnv; battle: BattleState } {
  const env: BattleEnv = { ctx: ctxOf(makeRun({ empty: true })), grid, map, catalog: testCatalog };
  const battle = startBattle(env, { seed: 3, enemies: list.map(({ id, group }) => ({ enemy: enemyOf(id), group })), runEnemies: false });
  return { env, battle };
}

// ---------- A whole battle ----------

/** A simple player: a bandage below half HP, otherwise the keepDistance behaviour with the hero's weapon. */
function heroBot(env: BattleEnv, battle: BattleState): CommandInput {
  const hero = heroOf(battle);
  const heal: CommandInput = { type: 'useItem', item: 'bandage' };
  if (hero.hp * 2 < hero.maxHp && checkCommand(env, battle, 'hero', heal).ok) return heal;
  const decided = behaviors.keepDistance.decide(env, battle, hero);
  let next = decided;
  // The bot fights it out: instead of stepping back onto an exit it shoots the nearest enemy.
  if (decided?.type === 'move' && env.map.zones.exit.some((e) => e.x === decided.x && e.y === decided.y)) {
    const target = nearestOpponent(battle, hero);
    next = target ? { type: 'attack', target: target.id } : null;
  }
  return next && checkCommand(env, battle, 'hero', next).ok ? next : { type: 'endTurn' };
}

function playDepot(seed: number): { env: BattleEnv; battle: BattleState; commands: number } {
  const run = makeRun({ seed, empty: true });
  run.equipment.weapon = 'rifle_auto';
  run.inventory.ammo_rifle = 60;
  const factory = new EnemyFactory(content);
  const rng = new Rng(seed);
  const enemies = [
    { enemy: factory.create({ kind: 'mutants', danger: 1, night: false, enemyId: 'gnasher' }, rng), group: 1 },
    { enemy: factory.create({ kind: 'mercs', danger: 1, night: false, enemyId: 'lock_scout' }, rng), group: 1 },
    { enemy: factory.create({ kind: 'mercs', danger: 2, night: false, enemyId: 'lock_gunner' }, rng), group: 2 },
  ];
  // The bot never ends a turn itself: the turn passes on when its actions are spent (the simulator's rule).
  const env: BattleEnv = { ctx: ctxOf(run), grid: { ...grid, rules: { ...grid.rules, autoEndTurn: true } }, map: loadDepot(), catalog: realCatalog };
  const battle = startBattle(env, { seed, enemies });
  let commands = 0;
  for (; commands < 600 && battle.status === 'active'; commands++) {
    heroCommand(env, battle, heroBot(env, battle));
    // Nobody shares a cell, nobody stands inside an obstacle.
    const alive = battle.combatants.filter(isAlive);
    expect(new Set(alive.map((c) => `${c.x},${c.y}`)).size).toBe(alive.length);
    const cells = battleGrid(env, battle);
    for (const c of alive) expect(cells[c.y][c.x].passable).toBe(true);
  }
  return { env, battle, commands };
}

describe('grid battle: a whole battle on depot-1', () => {
  it('puts the hero on the start zone and the enemies on the spawn cells of their groups', () => {
    const env: BattleEnv = { ctx: ctxOf(makeRun({ empty: true })), grid, map: loadDepot(), catalog: realCatalog };
    const battle = startBattle(env, {
      seed: 1,
      runEnemies: false,
      enemies: [
        { enemy: enemyOf('gnasher'), group: 1 },
        { enemy: enemyOf('lock_scout'), group: 1 },
        { enemy: enemyOf('lock_gunner'), group: 2 },
      ],
    });
    expect(battle.combatants.map((c) => [c.id, c.x, c.y])).toEqual([
      ['hero', 2, 7],
      ['e1', 20, 6],
      ['e2', 21, 6],
      ['e3', 20, 11],
    ]);
    // The gate (closed) and the window (closed) start as the map says, the door open.
    expect(Object.values(battle.open).sort()).toEqual([false, false, true]);
  });

  // Fixed seeds: a level-1 hero with an automatic rifle against a gnasher, a scout and a gunner. Seed 1 is won,
  // seed 3 is lost; if the rules change, pick new seeds with the same outcomes.
  it('plays a won battle from the start to the end: kills, XP and loot go to the run', () => {
    const { env, battle } = playDepot(1);
    const run = env.ctx.run;
    expect(battle.status).toBe('victory');
    expect(battle.round).toBeGreaterThan(2);
    expect(battle.log.some((e) => e.kind === 'attack' && e.who === 'hero')).toBe(true);
    expect(battle.log.some((e) => e.kind === 'attack' && e.who !== 'hero')).toBe(true);
    expect(battle.combatants.filter((c) => c.side === 'enemy').every((c) => c.hp === 0)).toBe(true);
    expect(run.kills).toBe(3);
    expect(battle.deltas.xp).toBeGreaterThan(0);
    expect(run.hero.xp + 100 * run.hero.pendingLevelUps).toBe(battle.deltas.xp);
    expect(battle.deltas.items?.find((i) => i.id === 'ammo_rifle')?.qty).toBeLessThan(0);
    expect(run.status).toBe('active');
    expect(heroOf(battle).hp).toBe(run.hero.hp);
    expect(battle.log.at(-1)).toEqual({ kind: 'end', status: 'victory' });
  });

  it('plays a lost battle from the start to the end: the hero dies as in any fight', () => {
    const { env, battle } = playDepot(3);
    expect(battle.status).toBe('defeat');
    expect(env.ctx.run.status).toBe('dead');
    expect(env.ctx.run.deathCause).toMatch(/^killed:(gnasher|lock_scout|lock_gunner)$/);
    expect(battle.log.at(-1)).toMatchObject({ kind: 'end', status: 'defeat' });
  });

  it('is the same battle for the same seed, and the seed matters', () => {
    const a = playDepot(5);
    const b = playDepot(5);
    expect(b.battle).toEqual(a.battle);
    expect(b.env.ctx.run).toEqual(a.env.ctx.run);
    const others = [6, 7, 8].map((seed) => JSON.stringify(playDepot(seed).battle.log));
    expect(others.some((log) => log !== JSON.stringify(a.battle.log))).toBe(true);
  });
});
