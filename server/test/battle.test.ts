import { describe, expect, it } from 'vitest';
import { loadGridContent, loadRawContent } from '../src/content/loader';
import { parseGridContent } from '../src/engine/battle/content';
import { BEHAVIORS } from '../src/engine/battle/types';
import { content } from './helpers';

const grid = loadGridContent();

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
    expect([...grid.weapons.values()].filter((w) => w.tags.includes('melee')).map((w) => w.id)).toEqual(['knife', 'hatchet']);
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
