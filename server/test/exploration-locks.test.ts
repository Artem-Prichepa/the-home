/**
 * Sub-locations, step 4: locks of containers, doors and portals (every method and degree, tools breaking, methods
 * closing, keys) and noise alerting the enemies out of sight. On the test maps through the fixture's test location.
 */
import { describe, expect, it } from 'vitest';
import type { LockMethod } from '../src/battlemap/core';
import { ensureContents, findContainer } from '../src/engine/explore/containers';
import { explorationView } from '../src/engine/explore/explore';
import { unlock, type LockTarget } from '../src/engine/explore/locks';
import { emitNoise, heroNoise } from '../src/engine/explore/noise';
import { createMapRunState, type MapRunState } from '../src/engine/explore/state';
import type { Degree, RunState } from '../src/engine/types';
import { exploreContent, exploreEngine, HALL1, HALL1_CONTAINERS, inHall1, placePlayer } from './explore-fixture';
import { codeOf } from './helpers';

const lib = exploreContent.exploration!;
const hall1 = lib.maps.get('test-hall-1')!;
const cfg = exploreContent.balance.exploration.lock;
const SAFE: LockTarget = { type: 'container', id: HALL1_CONTAINERS.safe };
const CRATE = HALL1_CONTAINERS.crate;
/** Under the safe (4, 1): 6 cells from the guard (4, 8), 8 from the sleeper (12, 8); both behind walls. */
const AT_SAFE = { x: 4, y: 2 };
/** Next to the crate (10..11, 1): 7 cells from the guard, 6 from the sleeper. */
const AT_CRATE = { x: 11, y: 2 };

/** The first attempt (over the run's random counter) that ends with `degree`: the rolls are deterministic. */
function attempt(run: RunState, target: LockTarget, method: LockMethod, degree: Degree) {
  for (let t = 0; t < 3000; t++) {
    const copy = structuredClone(run);
    copy.tickCounter = t;
    const r = exploreEngine.unlock(copy, target, method);
    if (r.unlock.degree === degree) return r;
  }
  throw new Error(`no ${degree} for ${method}`);
}

const hall = (run: RunState) => run.mapStates['test-hall-1'];
const safeState = (run: RunState) => hall(run).containers[HALL1_CONTAINERS.safe];
const withItem = (run: RunState, id: string, qty = 1): RunState => {
  run.inventory[id] = (run.inventory[id] ?? 0) + qty;
  return run;
};
const errorOf = (fn: () => unknown): { code: string; params: Record<string, unknown> } => {
  try {
    fn();
  } catch (e) {
    return e as { code: string; params: Record<string, unknown> };
  }
  throw new Error('no error');
};

describe('a key', () => {
  it('opens at once without a roll and is kept; without it: no_tool', () => {
    const run = inHall1(AT_SAFE);
    expect(errorOf(() => exploreEngine.unlock(run, SAFE, 'key'))).toMatchObject({ code: 'no_tool', params: { method: 'key', tool: 'key_tag' } });
    const r = exploreEngine.unlock(withItem(run, 'key_tag'), SAFE, 'key');
    expect(r.unlock).toMatchObject({ roll: null, degree: null, unlocked: true, minutes: cfg.times.key, noise: 0, broke: null, closed: false });
    expect(r.run.inventory.key_tag).toBe(1);
    expect(safeState(r.run)).toEqual({ unlocked: true, unlockedBy: 'key' });
    expect(codeOf(() => exploreEngine.unlock(r.run, SAFE, 'key'))).toBe('not_locked');
    expect(exploreEngine.search(r.run, HALL1_CONTAINERS.safe, 'normal').search.interrupted).toBe(false);
  });
});

describe('a lockpick', () => {
  const ready = () => withItem(inHall1(AT_SAFE), cfg.tools.lockpick);

  it('needs the tool in the bag', () => {
    expect(errorOf(() => exploreEngine.unlock(inHall1(AT_SAFE), SAFE, 'lockpick'))).toMatchObject({ code: 'no_tool', params: { tool: cfg.tools.lockpick } });
  });

  it('rolls Dexterity against the dc of the lock (+ the rarity of the container)', () => {
    const r = attempt(ready(), SAFE, 'lockpick', 'success');
    // The safe: dc 16 on the map, rare (+2).
    expect(r.unlock.roll).toMatchObject({ type: 'check', stat: 'dex', target: 16 + cfg.dcByRarity.rare, note: 'lock:lockpick' });
    expect(r.unlock).toMatchObject({ unlocked: true, minutes: cfg.times.lockpick, noise: cfg.noiseByMethod.lockpick });
    expect(safeState(r.run)).toEqual({ unlocked: true, unlockedBy: 'lockpick' });
    expect(r.run.elapsedMinutes - ready().elapsedMinutes).toBe(cfg.times.lockpick);
  });

  it('a critical success is quick and quiet', () => {
    const r = attempt(ready(), SAFE, 'lockpick', 'crit_success');
    expect(r.unlock).toMatchObject({ unlocked: true, minutes: Math.round(cfg.times.lockpick * cfg.critSuccess.timeFactor), noise: 0 });
  });

  it('a failure costs time and makes some noise; it can be tried again', () => {
    const r = attempt(ready(), SAFE, 'lockpick', 'failure');
    expect(r.unlock).toMatchObject({ unlocked: false, minutes: cfg.times.lockpick, noise: cfg.noiseByDegree.failure, broke: null, closed: false });
    expect(r.run.inventory[cfg.tools.lockpick]).toBe(1);
    expect(exploreEngine.unlock(r.run, SAFE, 'lockpick').unlock.interrupted).toBe(false);
  });

  it('a critical failure breaks the lockpick and closes the method for this lock (the others stay)', () => {
    const r = attempt(ready(), SAFE, 'lockpick', 'crit_failure');
    expect(r.unlock).toMatchObject({ unlocked: false, broke: cfg.tools.lockpick, closed: true, noise: cfg.noiseByDegree.crit_failure });
    expect(r.run.inventory[cfg.tools.lockpick]).toBeUndefined();
    expect(safeState(r.run)).toEqual({ closed: ['lockpick'] });
    expect(codeOf(() => exploreEngine.unlock(withItem(r.run, cfg.tools.lockpick), SAFE, 'lockpick'))).toBe('method_closed');
    const view = explorationView(r.run, exploreContent).containers.find((c) => c.id === SAFE.id)!;
    expect(view).toMatchObject({ locked: true, methods: ['knife', 'force', 'hands', 'key'], closed: ['lockpick'] });
    expect(exploreEngine.unlock(withItem(r.run, 'key_tag'), SAFE, 'key').unlock.unlocked).toBe(true);
  });
});

describe('a knife', () => {
  it('needs a knife (in the bag or in hand) and a higher dc; a critical failure breaks it', () => {
    const run = inHall1(AT_SAFE);
    // Every hero starts with a knife in the bag (balance.start.items): without it there is no tool.
    expect(run.inventory.knife).toBe(1);
    delete run.inventory.knife;
    expect(codeOf(() => exploreEngine.unlock(run, SAFE, 'knife'))).toBe('no_tool');
    run.equipment.weapon = 'knife';
    const fail = attempt(run, SAFE, 'knife', 'failure');
    expect(fail.unlock.roll).toMatchObject({ stat: 'dex', target: 16 + cfg.dcByRarity.rare + cfg.knifeDcBonus });
    expect(fail.unlock.unlocked).toBe(false);
    const crit = attempt(run, SAFE, 'knife', 'crit_failure');
    expect(crit.unlock).toMatchObject({ broke: 'knife', closed: true });
    expect(crit.run.equipment.weapon).toBeNull();
    // A spare knife in the bag breaks first.
    const spare = attempt(withItem(structuredClone(run), 'knife'), SAFE, 'knife', 'crit_failure');
    expect(spare.run.equipment.weapon).toBe('knife');
    expect(spare.run.inventory.knife).toBeUndefined();
    expect(attempt(run, SAFE, 'knife', 'crit_success').unlock.unlocked).toBe(true);
  });

  it('a failure breaks the knife only sometimes', () => {
    const run = inHall1(AT_SAFE);
    run.equipment.weapon = 'knife';
    let broke = 0;
    let failures = 0;
    for (let t = 0; t < 400; t++) {
      const copy = structuredClone(run);
      copy.tickCounter = t;
      const r = exploreEngine.unlock(copy, SAFE, 'knife').unlock;
      if (r.degree !== 'failure') continue;
      failures++;
      if (r.broke) broke++;
    }
    expect(failures).toBeGreaterThan(50);
    expect(broke / failures).toBeGreaterThan(cfg.breakChance.knife.failure - 0.15);
    expect(broke / failures).toBeLessThan(cfg.breakChance.knife.failure + 0.15);
  });
});

describe('force', () => {
  it('is Strength, loud, needs no tool; a critical failure damages the contents of a container', () => {
    const run = inHall1(AT_SAFE);
    const ok = attempt(run, SAFE, 'force', 'success');
    expect(ok.unlock.roll).toMatchObject({ stat: 'str', target: 16 + cfg.dcByRarity.rare + cfg.methodModifiers.force });
    expect(ok.unlock).toMatchObject({ unlocked: true, noise: cfg.noiseByMethod.force, minutes: cfg.times.force });

    const full = ensureContents(structuredClone(run), exploreContent, hall(structuredClone(run)), findContainer(exploreContent, hall1, HALL1_CONTAINERS.safe));
    expect(full.length).toBeGreaterThan(0);
    const crit = attempt(run, SAFE, 'force', 'crit_failure');
    expect(crit.unlock).toMatchObject({ unlocked: false, contentsDamaged: true, closed: true, noise: Math.max(cfg.noiseByMethod.force, cfg.noiseByDegree.crit_failure) });
    const left = safeState(crit.run).items!;
    expect(left).toHaveLength(full.length - 1);
    // Nothing is found by breaking a lock: the view shows no lines.
    expect(left.every((l) => !l.found)).toBe(true);
    expect(explorationView(crit.run, exploreContent).containers.find((c) => c.id === SAFE.id)!.items).toEqual([]);
  });
});

describe('bare hands', () => {
  it('have the highest dc; a failure hurts, a critical failure hurts more and closes the method', () => {
    const run = inHall1(AT_SAFE);
    const fail = attempt(run, SAFE, 'hands', 'failure');
    expect(fail.unlock.roll).toMatchObject({ stat: 'str', target: 16 + cfg.dcByRarity.rare + cfg.handsDcBonus });
    expect(fail.unlock.damage).toBeGreaterThanOrEqual(1);
    expect(fail.unlock.damage).toBeLessThanOrEqual(3);
    expect(fail.run.hero.hp).toBe(run.hero.hp - fail.unlock.damage);
    const crit = attempt(run, SAFE, 'hands', 'crit_failure');
    expect(crit.unlock).toMatchObject({ closed: true, unlocked: false });
    expect(crit.unlock.damage).toBeGreaterThanOrEqual(1);
    expect(crit.unlock.damage).toBeLessThanOrEqual(6);
    expect(attempt(run, SAFE, 'hands', 'success').unlock).toMatchObject({ unlocked: true, damage: 0 });
  });

  it('can kill the hero', () => {
    const run = inHall1(AT_SAFE);
    run.hero.hp = 1;
    const r = attempt(run, SAFE, 'hands', 'crit_failure');
    expect(r.run).toMatchObject({ status: 'dead', mode: 'dead', deathCause: 'lock:hands' });
  });
});

describe('lock rules', () => {
  it('refuses what cannot be tried', () => {
    const run = withItem(inHall1(AT_SAFE), cfg.tools.lockpick);
    // A target without a lock is `not_locked` wherever the hero stands.
    expect(codeOf(() => exploreEngine.unlock(run, { type: 'container', id: CRATE }, 'force'))).toBe('not_locked');
    placePlayer(run, 10, 2);
    expect(codeOf(() => exploreEngine.unlock(run, { type: 'container', id: 'nope' }, 'force'))).toBe('container_not_found');
    expect(codeOf(() => exploreEngine.unlock(run, SAFE, 'force'))).toBe('too_far');
    placePlayer(run, 9, 5);
    expect(errorOf(() => exploreEngine.unlock(run, { type: 'door', id: HALL1.lockedDoor }, 'knife'))).toMatchObject({
      code: 'method_not_allowed',
      params: { methods: ['lockpick', 'force'] },
    });
    expect(codeOf(() => exploreEngine.unlock(run, { type: 'door', id: HALL1.doorA }, 'force'))).toBe('not_locked');
    placePlayer(run, 2, 4);
    expect(codeOf(() => exploreEngine.unlock(run, { type: 'door', id: HALL1.lockedDoor }, 'force'))).toBe('too_far');
    expect(codeOf(() => exploreEngine.unlock(run, { type: 'portal', id: 'nope' }, 'force'))).toBe('portal_not_found');
  });

  it('when the world interrupts, nothing changes (no roll, no broken tool)', () => {
    const run = withItem(inHall1(AT_SAFE), cfg.tools.lockpick);
    const r = unlock(run, exploreContent, SAFE, 'lockpick', () => 0);
    expect(r).toMatchObject({ interrupted: true, roll: null, unlocked: false, broke: null });
    expect(safeState(run)).toBeUndefined();
    expect(run.inventory[cfg.tools.lockpick]).toBe(1);
  });

  it('is deterministic', () => {
    const run = withItem(inHall1(AT_SAFE, 11), cfg.tools.lockpick);
    expect(exploreEngine.unlock(run, SAFE, 'lockpick')).toEqual(exploreEngine.unlock(run, SAFE, 'lockpick'));
  });
});

describe('doors and portals with a lock', () => {
  it('a locked door says how it may be opened; unlocked, it opens with toggle', () => {
    const run = inHall1({ x: 9, y: 5 });
    expect(errorOf(() => exploreEngine.toggleObject(run, HALL1.lockedDoor))).toMatchObject({ code: 'locked', params: { methods: ['lockpick', 'force'] } });
    const forced = attempt(run, { type: 'door', id: HALL1.lockedDoor }, 'force', 'success');
    // Doors have no rarity: the map's dc 15 + the method's modifier.
    expect(forced.unlock.roll!.target).toBe(15 + cfg.methodModifiers.force);
    expect(hall(forced.run).objects[HALL1.lockedDoor]).toEqual({ open: false, unlocked: true, unlockedBy: 'force' });
    const opened = exploreEngine.toggleObject(forced.run, HALL1.lockedDoor).run;
    expect(hall(opened).objects[HALL1.lockedDoor]).toEqual({ open: true, unlocked: true, unlockedBy: 'force' });
    expect(explorationView(opened, exploreContent).locks).toEqual([{ objectRef: HALL1.lockedDoor, locked: false, methods: [] }]);

    const broken = attempt(run, { type: 'door', id: HALL1.lockedDoor }, 'force', 'crit_failure');
    expect(hall(broken.run).objects[HALL1.lockedDoor]).toEqual({ open: false, closed: ['force'] });
    expect(errorOf(() => exploreEngine.toggleObject(broken.run, HALL1.lockedDoor))).toMatchObject({ params: { methods: ['lockpick'] } });
  });

  it('a locked portal opens after unlock', () => {
    let run = inHall1({ x: 10, y: 5 });
    run = exploreEngine.usePortal(run, 'stairs-up').run;
    expect(errorOf(() => exploreEngine.usePortal(run, 'roof-hatch'))).toMatchObject({ code: 'locked', params: { methods: ['force'] } });
    expect(explorationView(run, exploreContent).portals.find((p) => p.id === 'roof-hatch')).toMatchObject({ locked: true, methods: ['force'] });
    const forced = attempt(run, { type: 'portal', id: 'roof-hatch' }, 'force', 'success');
    expect(forced.run.mapStates['test-hall-2'].portals['roof-hatch']).toEqual({ unlocked: true, unlockedBy: 'force' });
    const out = exploreEngine.usePortal(forced.run, 'roof-hatch').run;
    expect(out.mode).toBe('map');
    expect(out.exploration).toBeNull();
  });
});

describe('noise', () => {
  const state = (): MapRunState => {
    const s = createMapRunState(hall1, { x: 1, y: 4 });
    s.enemies = {
      '1': { group: 1, enemies: [{ type: 'rat', x: 4, y: 8, alive: true }, { type: 'rat', x: 5, y: 8, alive: false }], behavior: 'guard', alertRadius: 4, alerted: false },
      '2': { group: 2, enemies: [{ type: 'rat', x: 12, y: 8, alive: true }], behavior: 'sleep', alertRadius: 3, alerted: false },
    };
    return s;
  };

  it('alerts living enemies out of sight within the radius; they remember where it came from', () => {
    const s = state();
    expect(emitNoise(s, { x: 4, y: 2 }, 6, new Set(), hall1.width)).toBe(1);
    expect(s.enemies['1'].enemies[0]).toMatchObject({ alerted: true, heard: { x: 4, y: 2 } });
    expect(s.enemies['1'].enemies[1].alerted).toBeUndefined();
    expect(s.enemies['2'].enemies[0].alerted).toBeUndefined();
    // The group's own flag (noticing the hero) is a later step.
    expect(s.enemies['1'].alerted).toBe(false);
  });

  it('does not reach beyond the radius, does not mark visible enemies, silence is nothing', () => {
    const s = state();
    expect(emitNoise(s, { x: 4, y: 2 }, 5, new Set(), hall1.width)).toBe(0);
    expect(emitNoise(s, { x: 4, y: 2 }, 0, new Set(), hall1.width)).toBe(0);
    expect(emitNoise(s, { x: 4, y: 2 }, 20, new Set([8 * hall1.width + 4]), hall1.width)).toBe(1);
    expect(s.enemies['1'].enemies[0].alerted).toBeUndefined();
    expect(s.enemies['2'].enemies[0].alerted).toBe(true);
  });

  it('a quick search wakes the enemies behind the wall within its radius, a normal one is quiet', () => {
    const run = inHall1(AT_CRATE);
    const quick = exploreEngine.search(run, CRATE, 'quick').run;
    expect(hall(quick).enemies['2'].enemies[0]).toMatchObject({ alerted: true, heard: AT_CRATE });
    expect(hall(quick).enemies['1'].enemies[0].alerted).toBeUndefined();
    // Hidden enemies are not revealed by the alarm.
    expect(explorationView(quick, exploreContent).enemies).toEqual([]);
    const normal = exploreEngine.search(run, CRATE, 'normal').run;
    expect(Object.values(hall(normal).enemies).every((g) => g.enemies.every((e) => !e.alerted))).toBe(true);
    // Seen later, the alerted one shows it.
    placePlayer(quick, 8, 8);
    const seen = explorationView(quick, exploreContent).enemies;
    expect(seen.map((e) => [e.group, e.alerted])).toEqual([
      [1, false],
      [2, true],
    ]);
  });

  it('forcing a lock is loud, a failed lockpick is a little noise', () => {
    const run = inHall1(AT_SAFE);
    const forced = attempt(run, SAFE, 'force', 'success').run;
    expect(hall(forced).enemies['1'].enemies[0].alerted).toBe(true);
    expect(hall(forced).enemies['2'].enemies[0].alerted).toBe(true);
    const picked = attempt(withItem(run, cfg.tools.lockpick), SAFE, 'lockpick', 'failure').run;
    expect(Object.values(hall(picked).enemies).every((g) => g.enemies.every((e) => !e.alerted))).toBe(true);
  });

  it('the hero standing among enemies does not mark the ones in sight', () => {
    const run = inHall1({ x: 8, y: 8 });
    expect(heroNoise(exploreContent, hall1, hall(run), 20)).toBe(0);
  });
});
