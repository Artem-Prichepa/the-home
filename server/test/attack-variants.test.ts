import { describe, expect, it } from 'vitest';
import { act, attackOptions, checkCommand } from '../src/engine/battle/commands';
import type { BattleLogEntry, BattleState } from '../src/engine/battle/types';
import { heroSheet } from '../src/engine/hero/stats';
import { battleOn, enemyOf, grid, mapOf, turnOf } from './battle-helpers';
import { codeOf, content, makeRun, ScriptedRng } from './helpers';

type AttackEntry = Extract<BattleLogEntry, { kind: 'attack' }>;
const lastAttack = (battle: BattleState): AttackEntry => {
  const entry = [...battle.log].reverse().find((e): e is AttackEntry => e.kind === 'attack');
  if (!entry) throw new Error('no attack in the log');
  return entry;
};
const part = (entry: AttackEntry, key: string) => entry.roll.parts.find((p) => p.key === key)?.value ?? 0;

/** A hero with `weapon` in hands and `bag` in the bag, next to a tough gnasher, at the start of their turn. */
function setup(weapon: string | null, bag: Record<string, number>) {
  const run = makeRun({ empty: true });
  run.equipment.weapon = weapon;
  run.inventory = { ...bag };
  const { env, battle } = battleOn(mapOf(['SE...', '.....']), [enemyOf('gnasher', { hp: 99, maxHp: 99 })], {}, run);
  turnOf(env, battle, 'hero');
  return { run, env, battle };
}

describe('attack variants (weaponId)', () => {
  it('a knife or a crowbar from the bag strikes without being equipped; equipment stays as it was', () => {
    const { run, env, battle } = setup('pistol_worn', { knife: 1, crowbar: 1, ammo_light: 8 });
    act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'crowbar' }, new ScriptedRng().d20(10));
    expect(lastAttack(battle)).toMatchObject({ weapon: 'crowbar', roll: { type: 'melee', damageDice: '1d8' } });
    act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'knife' }, new ScriptedRng().d20(10));
    expect(lastAttack(battle)).toMatchObject({ weapon: 'knife', roll: { type: 'melee', damageDice: '1d6' } });
    // The multiple-attack penalty counts every variant together.
    expect(part(lastAttack(battle), 'map')).toBe(-grid.rules.multipleAttackPenalty[1]);
    expect(run.equipment.weapon).toBe('pistol_worn');
    expect(run.inventory).toMatchObject({ knife: 1, crowbar: 1, ammo_light: 8 });
  });

  it('the gear bonus counts the potency of the weapon that strikes, not of the equipped one', () => {
    const { run, env, battle } = setup('pistol_worn', { hatchet: 1, ammo_light: 8 });
    const sheet = heroSheet(run, content);
    act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'hatchet' }, new ScriptedRng().d20(10));
    expect(part(lastAttack(battle), 'gear')).toBe(sheet.attackBonus + 1);
  });

  it('a shot from the pistol in the bag while a sledgehammer is in hands: rounds from its own magazine and the bag', () => {
    const { run, env, battle } = setup('sledgehammer', { pistol_worn: 1, ammo_light: 3 });
    expect(battle.loaded).toBe(0);
    act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'pistol_worn' }, new ScriptedRng().d20(10));
    expect(lastAttack(battle)).toMatchObject({ weapon: 'pistol_worn', roll: { type: 'attack', damageDice: '1d6' } });
    expect([battle.magazines?.pistol_worn, run.inventory.ammo_light, battle.loaded]).toEqual([2, 2, 0]);
    expect(attackOptions(run, grid, battle)).toEqual([
      { id: 'sledgehammer', kind: 'melee' },
      { id: 'pistol_worn', kind: 'ranged', ammo: 'ammo_light', loaded: 2 },
      { id: 'fist', kind: 'fist' },
    ]);
    // The sledgehammer still strikes as the equipped (heavy) weapon without weaponId.
    act(env, battle, 'hero', { type: 'attack', target: 'e1' }, new ScriptedRng().d20(10));
    expect(lastAttack(battle)).toMatchObject({ weapon: 'sledgehammer', roll: { damageDice: '1d12' } });
  });

  it('ammo is checked only for firearms: an empty pistol refuses, a blow does not care', () => {
    const { env, battle } = setup('pistol_worn', { knife: 1 });
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1' })).toMatchObject({ ok: false, code: 'no_ammo' });
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'pistol_worn' })).toMatchObject({ ok: false, code: 'no_ammo' });
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'knife' })).toMatchObject({ ok: true, cost: 1 });
    expect(checkCommand(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'fist' })).toMatchObject({ ok: true, cost: 1 });
  });

  it('fist with no weapon at all: the bare-hands die and no gear potency', () => {
    const { run, env, battle } = setup(null, {});
    expect(attackOptions(run, grid, battle)).toEqual([{ id: 'fist', kind: 'fist' }]);
    act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'fist' }, new ScriptedRng().d20(10));
    expect(lastAttack(battle)).toMatchObject({ weapon: 'fist', roll: { type: 'melee', damageDice: content.balance.hero.unarmedDice } });
  });

  it('a fist with a hatchet in hands drops the hatchet potency', () => {
    const { run, env, battle } = setup('hatchet', {});
    act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'fist' }, new ScriptedRng().d20(10));
    expect(part(lastAttack(battle), 'gear')).toBe(heroSheet(run, content).attackBonus - 1);
  });

  it('refusals: unknown_weapon, not_a_weapon, weapon_not_owned; nothing changes', () => {
    const { run, env, battle } = setup('pistol_worn', { ammo_light: 8 });
    const before = structuredClone({ battle, run });
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'laser_sword' }))).toBe('unknown_weapon');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'ammo_light' }))).toBe('not_a_weapon');
    expect(codeOf(() => act(env, battle, 'hero', { type: 'attack', target: 'e1', weaponId: 'crowbar' }))).toBe('weapon_not_owned');
    expect({ battle, run }).toEqual(before);
  });

  it('attackOptions: the equipped weapon first, the bag after it, every weapon once, fist always last', () => {
    const { run, env, battle } = setup('crowbar', { knife: 2, pistol_worn: 1, ammo_light: 5, medkit: 1 });
    expect(attackOptions(run, grid, battle)).toEqual([
      { id: 'crowbar', kind: 'melee' },
      { id: 'knife', kind: 'melee' },
      { id: 'pistol_worn', kind: 'ranged', ammo: 'ammo_light', loaded: 5 },
      { id: 'fist', kind: 'fist' },
    ]);
    // An equipped firearm reports battle.loaded.
    const armed = setup('pistol_worn', { ammo_light: 3 });
    expect(attackOptions(armed.run, grid, armed.battle)[0]).toEqual({ id: 'pistol_worn', kind: 'ranged', ammo: 'ammo_light', loaded: 3 });
    expect(env.ctx.run).toBe(run);
  });
});
