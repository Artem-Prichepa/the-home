import { describe, expect, it } from 'vitest';
import { loadRawContent } from '../src/content/loader';
import { heroCommand, initiativeOrder } from '../src/engine/battle/battle';
import { act, checkCommand } from '../src/engine/battle/commands';
import { parseGridContent } from '../src/engine/battle/content';
import { battleGrid, hasLineOfSight } from '../src/engine/battle/field';
import { combatantOf, currentActor, heroOf } from '../src/engine/battle/state';
import { BEHAVIORS, type BattleEnv, type BattleLogEntry, type BattleState } from '../src/engine/battle/types';
import { heroSheet } from '../src/engine/hero/stats';
import { battleOn, enemyOf, grid, mapOf, place, turnOf } from './battle-helpers';
import { codeOf, content, makeRun, ScriptedRng } from './helpers';

type AttackEntry = Extract<BattleLogEntry, { kind: 'attack' }>;
const lastAttack = (battle: BattleState): AttackEntry => {
  const entry = [...battle.log].reverse().find((e): e is AttackEntry => e.kind === 'attack');
  if (!entry) throw new Error('no attack in the log');
  return entry;
};
const part = (entry: AttackEntry, key: string) => entry.roll.parts.find((p) => p.key === key)?.value ?? 0;
/** The hero's attacks with the distance rules on (`ignoreAttackRange: false`), for this battle only. */
const strictRange = (env: BattleEnv): void => {
  env.grid = { ...env.grid, rules: { ...env.grid.rules, ignoreAttackRange: false } };
};

describe('grid battle content', () => {
  it('gives every weapon grid properties and keeps the map-combat fields as they were', () => {
    const weapons = [...content.items.values()].filter((i) => i.weapon);
    expect(weapons.length).toBe(grid.weapons.size);
    for (const item of weapons) {
      const w = grid.weapons.get(item.id);
      expect(w, item.id).toBeDefined();
      if (!w) continue;
      // The map combat still sees the same class, dice and ammo.
      expect(item.weapon?.cls).toBe(w.tags.includes('melee') ? 'melee' : 'ranged');
      expect(item.weapon?.damageDice).toBe(w.damageDice);
      expect(item.weapon?.ammo).toBe(w.ammo);
      expect(w.range.min).toBeLessThanOrEqual(w.range.max);
      if (w.tags.includes('ranged')) {
        expect(w.ammo && content.items.get(w.ammo)?.type).toBe('ammo');
        expect(w.magazine).toBeGreaterThanOrEqual(w.ammoPerShot);
        expect(w.rangePenalty).toBeDefined();
      } else {
        expect([w.ammo, w.ammoPerShot, w.magazine]).toEqual([null, 0, undefined]);
      }
    }
    expect([...grid.weapons.values()].filter((w) => w.tags.includes('melee')).map((w) => w.id)).toEqual(['knife', 'hatchet', 'worn_hatchet', 'sledgehammer', 'crowbar']);
  });

  it('gives every enemy a behaviour, a speed, Dexterity and an attack; all three behaviours are used', () => {
    for (const e of content.enemies) expect(grid.enemies.get(e.id), e.id).toBeDefined();
    expect(new Set([...grid.enemies.values()].map((t) => t.behavior))).toEqual(new Set(BEHAVIORS));
    // The catalog of the map game (and so the database) does not get the grid fields.
    expect(loadRawContent().enemies.every((e) => !('tactics' in e))).toBe(true);
  });

  it('refuses broken grid data with a readable message', () => {
    const raw = { rules: structuredClone(grid.rules), weapons: [...grid.weapons.values()], enemies: content.enemies.map((e) => ({ id: e.id, tactics: grid.enemies.get(e.id) })) };
    const parse = (patch: (r: typeof raw) => void) => {
      const copy = structuredClone(raw);
      patch(copy);
      return () => parseGridContent(copy.rules, copy.weapons, copy.enemies);
    };
    expect(parse(() => {})).not.toThrow();
    expect(parse((r) => (r.weapons[0].ammo = null))).toThrow(/weapons\.json.*ranged weapon needs ammo/);
    expect(parse((r) => (r.weapons[0].tags = ['melee', 'ranged']))).toThrow(/exactly one of melee and ranged/);
    expect(parse((r) => (r.weapons[0].range = { min: 5, max: 2 }))).toThrow(/range\.min > range\.max/);
    expect(parse((r) => ((r.enemies[0].tactics as { behavior: string }).behavior = 'dance'))).toThrow(/enemies\.json/);
    expect(parse((r) => delete (r.enemies[0] as { tactics?: unknown }).tactics)).toThrow(/enemies\.json/);
    expect(parse((r) => (r.rules.actionsPerTurn = 0))).toThrow(/grid-combat\.json/);
  });
});

describe('grid battle: initiative', () => {
  it('orders by the total; a tie goes to Dexterity, then to the hero, then to the order of the list', () => {
    expect(
      initiativeOrder([
        { id: 'hero', side: 'hero', initiative: 12, dexMod: 1 },
        { id: 'e1', side: 'enemy', initiative: 12, dexMod: 2 },
        { id: 'e2', side: 'enemy', initiative: 12, dexMod: 1 },
        { id: 'e3', side: 'enemy', initiative: 15, dexMod: 0 },
        { id: 'e4', side: 'enemy', initiative: 12, dexMod: 1 },
      ]),
    ).toEqual(['e3', 'e1', 'hero', 'e2', 'e4']);
  });

  it('rolls d20 + Dexterity modifier (value - 10) for everyone, the same for the same seed', () => {
    const map = mapOf(['S.....', '......', '....EE']);
    const start = (seed: number) => battleOn(map, ['gnasher', 'lock_scout'], { seed });
    const { env, battle } = start(7);
    expect(start(7).battle).toEqual(battle);
    const rolls = battle.log.flatMap((e) => (e.kind === 'initiative' ? [e] : []));
    expect(rolls.map((r) => r.who)).toEqual(['hero', 'e1', 'e2']);
    // Hero: Dexterity 11 -> +1; both enemies have Dexterity 12 -> +2 (enemies.json, tactics.dex).
    expect(rolls.map((r) => r.mod)).toEqual([heroSheet(env.ctx.run, content).mods.dex, 2, 2]);
    expect(rolls.map((r) => r.mod)).toEqual([1, 2, 2]);
    for (const r of rolls) {
      expect(r.d20).toBeGreaterThanOrEqual(1);
      expect(r.d20).toBeLessThanOrEqual(20);
      expect(r.total).toBe(r.d20 + r.mod);
    }
    expect(battle.order).toEqual(initiativeOrder(battle.combatants));
    expect(battle.round).toBe(1);
    expect(battle.actionsLeft).toBe(3);
    // Other seeds give other orders.
    expect(new Set(Array.from({ length: 20 }, (_, i) => start(i + 1).battle.order.join())).size).toBeGreaterThan(1);
  });
});

describe('grid battle: actions and moves', () => {
  it('three actions a turn; one move action covers `speed` cells, a difficult cell costs 2; the hero then ends the turn', () => {
    const map = mapOf(['S.~~...', '####.##', '.......', '......E']);
    const { env, battle } = battleOn(map, ['gnasher']);
    turnOf(env, battle, 'hero');
    const hero = heroOf(battle);
    expect(hero.speed).toBe(grid.rules.hero.speed);
    // 1 + 2 + 2 + 1 + 1 + 1 = 8 cells of speed: two actions at speed 5.
    act(env, battle, 'hero', { type: 'move', x: 4, y: 2 });
    expect([hero.x, hero.y, battle.actionsLeft]).toEqual([4, 2, 1]);
    const firstMove = battle.log.at(-1);
    expect(firstMove).toMatchObject({ kind: 'move', who: 'hero', cost: 8, actions: 2 });
    // Back to the start would be 8 again: two actions, only one is left.
    expect(checkCommand(env, battle, 'hero', { type: 'move', x: 0, y: 0 })).toMatchObject({ ok: false, code: 'not_enough_actions', params: { need: 2, left: 1 } });
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 6, y: 3 }))).toBe('cell_occupied');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 0, y: 1 }))).toBe('cell_blocked');
    act(env, battle, 'hero', { type: 'move', x: 0, y: 2 });
    // The log keeps plain cells: later moves do not change what was written.
    expect(firstMove?.kind === 'move' && firstMove.path[0]).toEqual({ x: 0, y: 0 });
    // No action left: the turn stays the hero's until endTurn (it costs nothing), the enemy has not moved.
    expect(grid.rules.autoEndTurn).toBe(false);
    expect(currentActor(battle).id).toBe('hero');
    expect(battle.actionsLeft).toBe(0);
    expect(combatantOf(battle, 'e1')).toMatchObject({ x: 6, y: 3 });
    expect(checkCommand(env, battle, 'hero', { type: 'endTurn' })).toEqual({ ok: true, cost: 0 });
    expect(checkCommand(env, battle, 'hero', { type: 'block' })).toMatchObject({ ok: false, code: 'not_enough_actions' });
    act(env, battle, 'hero', { type: 'endTurn' });
    expect(currentActor(battle).id).toBe('e1');
    expect(battle.actionsLeft).toBe(3);
  });

  it('with autoEndTurn the hero’s turn passes on by itself once the actions are spent (the old rule)', () => {
    const map = mapOf(['S.~~...', '####.##', '.......', '......E']);
    const { env: base, battle } = battleOn(map, ['gnasher']);
    const env = { ...base, grid: { ...base.grid, rules: { ...base.grid.rules, autoEndTurn: true } } };
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'move', x: 4, y: 2 });
    act(env, battle, 'hero', { type: 'move', x: 0, y: 2 });
    expect(currentActor(battle).id).toBe('e1');
    expect(battle.actionsLeft).toBe(3);
  });

  it('a move passes through its own side but never through an opponent', () => {
    const { env, battle } = battleOn(mapOf(['EF..S', '#####']), ['gnasher', 'gnasher']);
    turnOf(env, battle, 'e1');
    act(env, battle, 'e1', { type: 'move', x: 2, y: 0 });
    expect(combatantOf(battle, 'e1')).toMatchObject({ x: 2, y: 0 });
    turnOf(env, battle, 'hero');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 0, y: 0 }))).toBe('no_path');
  });

  it('refuses out of turn, without enough actions, out of range or malformed, and a refusal changes nothing', () => {
    const { env, battle } = battleOn(mapOf(['S~~~~~~~~~~E', '~~~~~~~~~~~~']), ['gnasher']);
    turnOf(env, battle, 'hero');
    strictRange(env);
    delete env.ctx.run.inventory.medkit;
    const before = structuredClone({ battle, run: env.ctx.run });
    expect(codeOf(() => act(env, battle, 'e1', { type: 'endTurn' }))).toBe('not_your_turn');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1' }))).toBe('out_of_range');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 10, y: 1 }))).toBe('not_enough_actions');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 99, y: 0 }))).toBe('out_of_bounds');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'hero' }))).toBe('not_an_enemy');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'useItem', item: 'camp_kit' }))).toBe('not_usable');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'useItem', item: 'medkit' }))).toBe('no_items');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'fly' }))).toBe('bad_command');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 1.5, y: 0 }))).toBe('bad_command');
    expect(codeOf(() => act(env, battle, 'ghost', { type: 'endTurn' }))).toBe('unknown_combatant');
    expect({ battle, run: env.ctx.run }).toEqual(before);
    turnOf(env, battle, 'e1');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'endTurn' }))).toBe('not_your_turn');
  });

  it('a heavy weapon shoots for one action (costs.heavyAttack) but reloads for two; it cannot shoot closer than its minimum range', () => {
    expect(grid.rules.costs).toMatchObject({ attack: 1, heavyAttack: 1, heavyReload: 2 });
    const run = makeRun({ empty: true });
    run.equipment.weapon = 'rifle_long';
    run.inventory.ammo_rifle = 10;
    const { env, battle } = battleOn(mapOf(['S....E....', '..........']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })], {}, run);
    turnOf(env, battle, 'hero');
    expect(battle.loaded).toBe(5);
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    expect([battle.actionsLeft, battle.loaded, run.inventory.ammo_rifle]).toEqual([2, 4, 9]);
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(12));
    expect([battle.actionsLeft, battle.loaded, run.inventory.ammo_rifle]).toEqual([1, 3, 8]);
    expect(checkCommand(env, battle, 'hero', { type: 'useItem', item: 'ammo_rifle' })).toMatchObject({ ok: false, code: 'not_enough_actions', params: { need: 2 } });
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'useItem', item: 'ammo_rifle' });
    expect([battle.actionsLeft, battle.loaded]).toEqual([1, 5]);
    place(battle, 'e1', 1, 0);
    turnOf(env, battle, 'hero');
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1' })).toMatchObject({ ok: true, cost: 1 });
    strictRange(env);
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1' })).toMatchObject({ ok: false, code: 'out_of_range', params: { distance: 1, min: 2 } });
    // A blow with the rifle butt is still possible: the bare-hands die, Strength, no potency.
    act(env, battle, 'hero', { type: 'attack', target: 'e1', melee: true }, new ScriptedRng().d20(2));
    expect(lastAttack(battle).roll).toMatchObject({ type: 'melee', damageDice: content.balance.hero.unarmedDice });
    expect(part(lastAttack(battle), 'gear')).toBe(0);
    expect(battle.actionsLeft).toBe(2);
  });
});

describe('grid battle: block', () => {
  it('costs one action, once a turn, only with actions left and only in one’s own turn', () => {
    expect(grid.rules).toMatchObject({ blockAc: 2, costs: { block: 1 } });
    const { env, battle } = battleOn(mapOf(['SE...', '.....']), ['gnasher']);
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'block' });
    expect(battle.actionsLeft).toBe(2);
    expect(heroOf(battle).blocking).toBe(true);
    expect(battle.log.at(-1)).toEqual({ kind: 'block', who: 'hero' });
    expect(codeOf(() => act(env, battle, 'hero', { type: 'block' }))).toBe('already_blocking');
    // Other actions after it keep the block.
    act(env, battle, 'hero', { type: 'move', x: 0, y: 1 });
    expect(heroOf(battle).blocking).toBe(true);
    delete heroOf(battle).blocking;
    battle.actionsLeft = 0;
    expect(checkCommand(env, battle, 'hero', { type: 'block' })).toMatchObject({ ok: false, code: 'not_enough_actions' });
    turnOf(env, battle, 'e1');
    expect(checkCommand(env, battle, 'hero', { type: 'block' })).toMatchObject({ ok: false, code: 'not_your_turn' });
  });

  it('an enemy attack on a blocking hero is against armor + 2: the roll that hits without the block misses with it', () => {
    const blow = (blocking: boolean, d20: number) => {
      const { env, battle } = battleOn(mapOf(['SE...', '.....']), ['gnasher']);
      if (blocking) heroOf(battle).blocking = true;
      turnOf(env, battle, 'e1');
      act(env, battle, 'e1', { type: 'attack', target: 'hero' }, new ScriptedRng().d20(d20));
      return lastAttack(battle);
    };
    const probe = blow(false, 10);
    // The die that makes the total exactly the hero's armor: a hit without the block.
    const d20 = 10 + probe.roll.target - probe.roll.total;
    expect(d20).toBeGreaterThan(1);
    expect(d20).toBeLessThan(20);
    const open = blow(false, d20);
    const guarded = blow(true, d20);
    expect(open.roll).toMatchObject({ total: open.roll.target, degree: 'success' });
    expect(open.block).toBeUndefined();
    expect(guarded.roll).toMatchObject({ total: open.roll.total, target: open.roll.target + 2, degree: 'failure' });
    expect(guarded.block).toBe(2);
  });

  it('the block holds through the enemies’ turns and ends at the start of the hero’s next turn', () => {
    const { env, battle } = battleOn(mapOf(['S...E', '.....']), ['gnasher']);
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'block' });
    act(env, battle, 'hero', { type: 'endTurn' });
    expect(currentActor(battle).id).toBe('e1');
    expect(heroOf(battle).blocking).toBe(true);
    act(env, battle, 'e1', { type: 'endTurn' });
    expect(currentActor(battle).id).toBe('hero');
    expect(heroOf(battle).blocking).toBeUndefined();
  });
});

describe('grid battle: attacks', () => {
  /** One shot of the hero's pistol at a gnasher (armor 12) with the d20 that makes the total exactly 12. */
  function shoot(rows: string[], cells: BattleState['open'] | null = null, override?: { x: number; y: number; cover: 'full' }) {
    const map = mapOf(rows);
    if (override) map.cells = [override];
    const { env, battle } = battleOn(map, ['gnasher']);
    if (cells) Object.assign(battle.open, cells);
    turnOf(env, battle, 'hero');
    const sheet = heroSheet(env.ctx.run, content);
    const bonus = sheet.mods.dex + sheet.level + sheet.attackBonus - sheet.dexPenalty;
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(12 - bonus));
    const entry = lastAttack(battle);
    return { cover: entry.cover, target: entry.roll.target, total: entry.roll.total, degree: entry.roll.degree, hp: combatantOf(battle, 'e1')?.hp };
  }

  it('cover adds +2 (half) or +4 (full) to the armor and turns the same roll from a hit into a miss', () => {
    const open = shoot(['..S..', '.....', '.....', '..E..']);
    const half = shoot(['..S..', '.....', '..c..', '..E..']);
    const full = shoot(['..S..', '.....', '.....', '..E..'], null, { x: 2, y: 3, cover: 'full' });
    const hp = content.enemies.find((e) => e.id === 'gnasher')!.hp;
    expect(open).toMatchObject({ cover: 'none', total: 12, target: 12, degree: 'success' });
    expect(open.hp).toBeLessThan(hp);
    expect(half).toMatchObject({ cover: 'half', total: 12, target: 14, degree: 'failure', hp });
    expect(full).toMatchObject({ cover: 'full', total: 12, target: 16, degree: 'failure', hp });
  });

  it('ignoreAttackRange is on in the content (and when absent); a hero shot 10 or 13 cells away rolls the d20 with no range penalty and spends ammo', () => {
    expect(grid.rules.ignoreAttackRange).toBe(true);
    const { ignoreAttackRange: _flag, ...rules } = structuredClone(grid.rules);
    const parsed = parseGridContent(rules, [...grid.weapons.values()], content.enemies.map((e) => ({ id: e.id, tactics: grid.enemies.get(e.id) })));
    expect(parsed.rules.ignoreAttackRange).toBe(true);

    const run = makeRun({ empty: true });
    const ammo = grid.weapons.get(run.equipment.weapon ?? '')?.ammo;
    if (!ammo) throw new Error('the test hero needs a firearm');
    run.inventory[ammo] = 10;
    const { env, battle } = battleOn(mapOf(['S......E......', '..............']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })], {}, run);
    for (const x of [10, 13]) {
      place(battle, 'e1', x, 0);
      turnOf(env, battle, 'hero');
      const loaded = battle.loaded;
      expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1' })).toMatchObject({ ok: true });
      act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(7));
      const entry = lastAttack(battle);
      expect(entry).toMatchObject({ distance: x, target: 'e1' });
      expect(entry.roll.d20).toBe(7);
      expect(part(entry, 'range')).toBe(0);
      expect(battle.loaded).toBe(loaded - 1);
    }
    expect(run.inventory[ammo]).toBe(8);
    // Enemies keep their ranges: a gnasher (melee) cannot bite the hero 13 cells away.
    turnOf(env, battle, 'e1');
    expect(checkCommand(env, battle, 'e1', { type: 'attack', target: 'hero' })).toMatchObject({ ok: false, code: 'out_of_range' });
  });

  it('with ignoreAttackRange off the maximum range holds, the distance penalty grows every `step` cells, and attacks in one turn get worse', () => {
    const { env, battle } = battleOn(mapOf(['S......E......', '..............']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })]);
    strictRange(env);
    turnOf(env, battle, 'hero');
    place(battle, 'e1', 11, 0);
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1' })).toMatchObject({ ok: false, code: 'out_of_range', params: { distance: 11, max: 10 } });
    place(battle, 'e1', 10, 0);
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    // Pistol: -2 for every full 4 cells beyond the first 4 -> distance 10 gives -4.
    expect(part(lastAttack(battle), 'range')).toBe(-4);
    place(battle, 'e1', 4, 0);
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    expect([part(lastAttack(battle), 'range'), part(lastAttack(battle), 'map')]).toEqual([0, -5]);
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    expect(part(lastAttack(battle), 'map')).toBe(-10);
  });

  it('a critical hit (10 over the armor, a natural 20 on a hit) doubles the damage', () => {
    const { env, battle } = battleOn(mapOf(['S...E', '.....']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })]);
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(20));
    // The die of the damage falls back to 0.5 in ScriptedRng: 1d6 -> 4, doubled.
    expect(lastAttack(battle).roll).toMatchObject({ degree: 'crit_success', damage: 8 });
    expect(combatantOf(battle, 'e1')?.hp).toBe(91);
  });

  it('a shot takes rounds from the magazine and the bag; an empty magazine is reloaded with useItem of the ammo', () => {
    const run = makeRun({ empty: true });
    run.equipment.weapon = 'zip_gun';
    run.inventory.ammo_shell = 3;
    const { env, battle } = battleOn(mapOf(['S...E', '.....']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })], {}, run);
    turnOf(env, battle, 'hero');
    expect(battle.loaded).toBe(1);
    expect(codeOf(() => act(env, battle, 'hero', { type: 'useItem', item: 'ammo_shell' }))).toBe('already_loaded');
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    expect([battle.loaded, run.inventory.ammo_shell]).toEqual([0, 2]);
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1' }))).toBe('reload_needed');
    act(env, battle, 'hero', { type: 'useItem', item: 'ammo_shell' });
    expect([battle.loaded, run.inventory.ammo_shell]).toEqual([1, 2]);
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    act(env, battle, 'hero', { type: 'useItem', item: 'ammo_shell' });
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(2));
    expect([battle.loaded, run.inventory.ammo_shell]).toEqual([0, undefined]);
    turnOf(env, battle, 'hero');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1' }))).toBe('no_ammo');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'useItem', item: 'ammo_shell' }))).toBe('no_items');
    expect(battle.deltas.items).toEqual([{ id: 'ammo_shell', qty: -3 }]);
  });

  it('a critical miss with a firearm wastes one more round (a jam)', () => {
    const { env, battle } = battleOn(mapOf(['S...E', '.....']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })]);
    turnOf(env, battle, 'hero');
    const ammo = env.ctx.run.inventory.ammo_light;
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(1));
    expect(lastAttack(battle).roll).toMatchObject({ degree: 'crit_failure', note: 'jam' });
    expect([battle.loaded, env.ctx.run.inventory.ammo_light]).toEqual([6, ammo - 2]);
  });
});

describe('grid battle: items and objects', () => {
  it('useItem heals with an item from the bag through the usual HP rules', () => {
    const run = makeRun({ empty: true });
    run.hero.hp = 3;
    run.inventory.bandage = 3;
    const { env, battle } = battleOn(mapOf(['S...E', '.....']), ['gnasher'], {}, run);
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'useItem', item: 'bandage' });
    expect([run.hero.hp, heroOf(battle).hp, run.inventory.bandage, battle.actionsLeft]).toEqual([8, 8, 2, 2]);
    expect(battle.deltas).toEqual({ hp: 5, items: [{ id: 'bandage', qty: -1 }] });
  });

  it('opens and closes a door next to the actor for one action; a closed door stops moves and sight', () => {
    const map = mapOf(['..#..', 'S.D.E', '..#..']);
    const door = map.objects.findIndex((o) => o.id === 'door-wood');
    const wall = map.objects.findIndex((o) => o.id === 'wall-test');
    const { env, battle } = battleOn(map, ['gnasher']);
    turnOf(env, battle, 'hero');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'move', x: 3, y: 1 }))).toBe('no_path');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1' }))).toBe('no_line_of_sight');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'openObject', object: door }))).toBe('too_far');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'openObject', object: wall }))).toBe('not_openable');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'openObject', object: 99 }))).toBe('unknown_object');
    act(env, battle, 'hero', { type: 'move', x: 1, y: 1 });
    act(env, battle, 'hero', { type: 'openObject', object: door });
    expect(battle.open[door]).toBe(true);
    expect(hasLineOfSight(battleGrid(env, battle), heroOf(battle), { x: 4, y: 1 })).toBe(true);
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1' }).ok).toBe(true);
    act(env, battle, 'hero', { type: 'move', x: 2, y: 1 });
    turnOf(env, battle, 'hero');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'openObject', object: door, open: false }))).toBe('object_blocked');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'openObject', object: door, open: true }))).toBe('already_open');
    act(env, battle, 'hero', { type: 'move', x: 1, y: 1 });
    act(env, battle, 'hero', { type: 'openObject', object: door });
    expect(battle.open[door]).toBe(false);
    expect(battle.log.at(-1)).toMatchObject({ kind: 'object', who: 'hero', object: door, open: false });
  });
});

describe('grid battle: the end', () => {
  it('an escape: the hero steps on an exit cell; nothing is gained and nothing more can be done', () => {
    const { env, battle } = battleOn(mapOf(['X.S..E', '......']), ['gnasher']);
    turnOf(env, battle, 'hero');
    heroCommand(env, battle, { type: 'move', x: 0, y: 0 });
    expect(battle.status).toBe('escaped');
    expect(battle.log.at(-1)).toEqual({ kind: 'end', status: 'escaped' });
    expect(battle.deltas).toEqual({});
    expect(env.ctx.run.status).toBe('active');
    expect(codeOf(() => heroCommand(env, battle, { type: 'endTurn' }))).toBe('battle_over');
  });

  it('a victory when the last enemy falls: XP for every kill and the usual kill loot, through the engine', () => {
    const run = makeRun({ empty: true });
    const coupons = run.coupons;
    const { env, battle } = battleOn(mapOf(['S...E', '....F']), [enemyOf('lock_scout', { hp: 1 }), enemyOf('lock_scout', { hp: 1 })], {}, run);
    turnOf(env, battle, 'hero');
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(20));
    expect(battle.status).toBe('active');
    expect(run.kills).toBe(1);
    act(env, battle, 'hero', { type: 'attack', target: 'e2' }, new ScriptedRng().d20(20));
    expect(battle.status).toBe('victory');
    expect(run.kills).toBe(2);
    // Same level as the hero: 40 XP each (balance.combat.xpByLevelDiff); mercs drop coupons (kill_mercs).
    expect(battle.deltas.xp).toBe(80);
    expect(run.hero.xp).toBe(80);
    expect(battle.deltas.coupons).toBeGreaterThan(0);
    expect(run.coupons).toBe(coupons + (battle.deltas.coupons ?? 0));
    expect(env.ctx.collected.filter((e) => e.type === 'EnemyKilled')).toHaveLength(2);
    expect(battle.log.at(-1)).toEqual({ kind: 'end', status: 'victory' });
  });

  it('a defeat when the hero falls: the run ends like any other death', () => {
    const run = makeRun({ empty: true });
    run.hero.hp = 1;
    const { env, battle } = battleOn(mapOf(['SE...', '.....']), ['gnasher'], {}, run);
    turnOf(env, battle, 'e1');
    act(env, battle, 'e1', { type: 'attack', target: 'hero' }, new ScriptedRng().d20(20));
    expect(battle.status).toBe('defeat');
    expect(run.status).toBe('dead');
    expect(run.deathCause).toBe('killed:gnasher');
    expect(env.ctx.collected.map((e) => e.type)).toContain('PlayerDied');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'endTurn' }))).toBe('battle_over');
  });
});
