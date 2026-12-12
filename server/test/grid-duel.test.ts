import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_DIR } from '../src/config';
import { loadGridContent } from '../src/content/loader';
import { heroSheet } from '../src/engine/hero/stats';
import { loadWithOverrides, parseOverride } from '../src/sim/grid-duel/overrides';
import { DuelBench, summarize, type DuelConfig } from '../src/sim/grid-duel/simulate';
import { content } from './helpers';

const bench = new DuelBench(content, loadGridContent());
const base: DuelConfig = { classId: 'melee', enemies: ['gnasher', 'gnasher'], map: 'open', fights: 40, seed: 7, policy: 'attack', healing: true };

describe('sim:grid-duel', () => {
  it('the same seed gives the same results; another seed other ones', () => {
    for (const policy of ['attack', 'smart', 'retreat'] as const) {
      const config = { ...base, policy, map: policy === 'smart' ? ('corridor' as const) : ('cover' as const) };
      expect(bench.run(config)).toEqual(bench.run(config));
    }
    expect(bench.run({ ...base, seed: 8 })).not.toEqual(bench.run(base));
  });

  it('the hero has the real start of the class: real max HP, the common kit plus the class items, and can die', () => {
    for (const classId of ['melee', 'tough', 'coward']) {
      const start = bench.startOf(classId);
      const max = heroSheet(start, content).maxHp;
      expect(start.hero.hp).toBe(max);
      expect(max).toBeLessThan(30);
      const def = content.classes!.find((c) => c.id === classId)!;
      expect(start.equipment.weapon).toBe(def.startWeapon ?? content.balance.start.weapon);
      for (const item of def.startItems) {
        const common = (content.balance.start.items as Record<string, number>)[item.id] ?? 0;
        if (content.items.get(item.id)?.type !== 'food') expect(start.inventory[item.id]).toBe(common + item.qty);
      }
    }
    const result = bench.run(base);
    expect(result.fights).toBe(40);
    expect(result.deaths).toBeGreaterThan(0);
    expect(result.wins + result.flees + result.deaths + result.timeouts).toBe(40);
  });

  it('a fight is the engine battle: the log of the rules, enemies made by EnemyFactory at danger 1', () => {
    const { battle, run } = bench.fight({ ...base, enemies: ['blindling', 'lock_gunner'] }, 0);
    expect(battle.status).not.toBe('active');
    expect(battle.log.filter((l) => l.kind === 'initiative')).toHaveLength(3);
    const enemies = battle.combatants.filter((c) => c.enemy);
    // Scaled to the target level 1 of danger 1: the level-2 blindling and the level-3 lock_gunner come down to level 1.
    expect(enemies.map((e) => e.enemy!.level)).toEqual([1, 1]);
    // blindling 13 − 3 and lock_gunner 16 − 2 × 3 (balance.enemy.scale.hpPerLevel).
    expect(enemies.map((e) => e.maxHp)).toEqual([10, 10]);
    if (battle.status === 'defeat') expect(run.status).toBe('dead');
  });

  it('smart heals and retreat escapes; the class weapon option puts the class weapon in hand', () => {
    const smart = bench.run({ ...base, policy: 'smart' });
    expect(smart.bandages).toBeGreaterThan(0);
    const attack = bench.run(base);
    expect(attack.bandages).toBe(0);
    const retreat = bench.run({ ...base, policy: 'retreat' });
    expect(retreat.flees).toBeGreaterThan(0);
    // The melee class holds its sledgehammer from the start; its other weapon of its own is the crowbar.
    expect(bench.startOf('melee').equipment.weapon).toBe('sledgehammer');
    expect(bench.startOf('melee', 'class').equipment.weapon).toBe('crowbar');
    expect(bench.startOf('melee', 'class').inventory.crowbar ?? 0).toBe(0);
    // A class without a weapon of its own takes the knife of the common kit in hand.
    expect(bench.startOf('coward', 'class').equipment.weapon).toBe('knife');
    expect(bench.startOf('coward', 'class').inventory.knife ?? 0).toBe(0);
    const s = summarize(smart);
    expect(s.win + s.flee + s.death + s.timeout).toBeCloseTo(1);
  });
});

/** A digest of every file of the content directory (the battle maps too): what `--set` must never change. */
function contentDigest(): string {
  const hash = crypto.createHash('sha256');
  const walk = (dir: string): void => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else hash.update(name).update(fs.readFileSync(full));
    }
  };
  walk(CONTENT_DIR);
  return hash.digest('hex');
}

const sets = (...specs: string[]) => specs.map(parseOverride);

describe('sim:grid-duel --set and --weapon best', () => {
  it('--set changes the content of the run and the results, never the files', () => {
    const before = contentDigest();
    const { content: patched, grid } = loadWithOverrides(
      sets('balance.start.items.bandage=0', 'enemy.gnasher.hp+=2', 'weapon.hatchet.damageDice=1d6', 'class.tough.stats.dex=10', 'class.tough.stats.per=11', 'item.bandage.heal=4'),
    );
    expect(contentDigest()).toBe(before);
    expect((patched.balance.start.items as Record<string, number>).bandage).toBe(0);
    expect(patched.enemies.find((e) => e.id === 'gnasher')!.hp).toBe(content.enemies.find((e) => e.id === 'gnasher')!.hp + 2);
    expect(patched.items.get('hatchet')!.weapon!.damageDice).toBe('1d6');
    expect(patched.items.get('bandage')!.heal).toBe(4);
    expect(patched.classes!.find((c) => c.id === 'tough')!.stats).toMatchObject({ dex: 10, per: 11 });
    // The plain load is untouched by the patched one.
    expect((content.balance.start.items as Record<string, number>).bandage).toBe(1);

    const config: DuelConfig = { ...base, classId: 'coward', policy: 'smart', fights: 60 };
    const patchedBench = new DuelBench(patched, grid);
    expect(patchedBench.startOf('coward').inventory.bandage ?? 0).toBe(0);
    const plain = bench.run(config);
    const changed = patchedBench.run(config);
    expect(changed.bandages).toBe(0);
    expect(plain.bandages).toBeGreaterThan(0);
    expect(summarize(changed).win).not.toBe(summarize(plain).win);
    expect(contentDigest()).toBe(before);
  });

  it('a copied record and array paths; a typo, an unknown record or a broken class rule is an error', () => {
    const { content: patched, grid } = loadWithOverrides(
      sets('weapon.test_hatchet=@hatchet', 'weapon.test_hatchet.damageDice=1d8', 'weapon.test_hatchet.potency=0', 'class.melee.startItems.0.id=test_hatchet'),
    );
    expect(patched.items.get('test_hatchet')!.weapon).toMatchObject({ cls: 'melee', damageDice: '1d8', potency: 0 });
    expect(patched.items.get('hatchet')!.weapon).toMatchObject({ damageDice: '1d10', potency: 1 });
    expect(new DuelBench(patched, grid).startOf('melee', 'class').equipment.weapon).toBe('test_hatchet');
    expect(() => loadWithOverrides(sets('weapon.worn_hatchet=@hatchet'))).toThrow(/already exists/);
    expect(() => loadWithOverrides(sets('enemy.gnasher.hpp=9'))).toThrow(/no field hpp/);
    expect(() => loadWithOverrides(sets('enemy.nobody.hp=9'))).toThrow(/no nobody/);
    expect(() => parseOverride('hero.hpBase=10')).toThrow(/starts with one of/);
    expect(() => parseOverride('enemy.gnasher.icon+=x')).toThrow(/takes a number/);
    // The game's own class rules still apply: more than the free points is refused.
    expect(() => loadWithOverrides(sets('class.tough.stats.dex=12'))).toThrow(/spends 8 points/);
  });

  it('--weapon best keeps the weapon with more victories: the pistol or the other start weapon', () => {
    const config: DuelConfig = { ...base, fights: 60, policy: 'smart' };
    const pistol = bench.run({ ...config, weapon: 'start' });
    const hatchet = bench.run({ ...config, weapon: 'class' });
    const best = bench.run({ ...config, weapon: 'best' });
    expect(best.weapon).toBe(hatchet.wins > pistol.wins ? 'crowbar' : 'sledgehammer');
    expect(best.wins).toBe(Math.max(pistol.wins, hatchet.wins));
    expect(best.config.weapon).toBe('best');
    const coward = bench.run({ ...config, classId: 'coward', weapon: 'best' });
    const cowardPistol = bench.run({ ...config, classId: 'coward', weapon: 'start' });
    const cowardKnife = bench.run({ ...config, classId: 'coward', weapon: 'class' });
    expect(coward.weapon).toBe(cowardKnife.wins > cowardPistol.wins ? 'knife' : 'pistol_worn');
    expect(coward.wins).toBe(Math.max(cowardPistol.wins, cowardKnife.wins));
  });

  it('--level: a hero of that level against enemies of the danger that holds the level', () => {
    const start = bench.startOf('melee', 'start', 3);
    expect(start.hero.level).toBe(3);
    expect(start.hero.hp).toBe(heroSheet(start, content).maxHp);
    expect(start.hero.hp).toBeGreaterThan(bench.startOf('melee').hero.hp);
    const { battle } = bench.fight({ ...base, level: 3 }, 0);
    for (const e of battle.combatants.filter((c) => c.enemy)) expect(e.enemy!.level).toBeGreaterThanOrEqual(2);
  });
});
