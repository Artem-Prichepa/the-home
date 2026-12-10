import { describe, expect, it } from 'vitest';
import { loadGridContent } from '../src/content/loader';
import { heroSheet } from '../src/engine/hero/stats';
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
      expect(start.equipment.weapon).toBe(content.balance.start.weapon);
      const def = content.classes!.find((c) => c.id === classId)!;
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
    expect(enemies.map((e) => e.maxHp)).toEqual([8, 8]);
    if (battle.status === 'defeat') expect(run.status).toBe('dead');
  });

  it('smart heals and retreat escapes; the class weapon option puts the class weapon in hand', () => {
    const smart = bench.run({ ...base, policy: 'smart' });
    expect(smart.bandages).toBeGreaterThan(0);
    const attack = bench.run(base);
    expect(attack.bandages).toBe(0);
    const retreat = bench.run({ ...base, policy: 'retreat' });
    expect(retreat.flees).toBeGreaterThan(0);
    expect(bench.startOf('melee', 'class').equipment.weapon).toBe('hatchet');
    expect(bench.startOf('melee', 'class').inventory.hatchet ?? 0).toBe(0);
    const s = summarize(smart);
    expect(s.win + s.flee + s.death + s.timeout).toBeCloseTo(1);
  });
});
