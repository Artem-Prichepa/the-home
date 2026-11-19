import { describe, expect, it } from 'vitest';
import { GameEngine } from '../src/engine/game';
import { distance, graphOf, segmentCircle } from '../src/engine/graph';
import { Rng } from '../src/engine/rng';
import type { Camp } from '../src/engine/types';
import { campCap, growthStrategies } from '../src/engine/world/campStrategies';
import { effectiveDanger } from '../src/engine/world/common';
import { campAttackChance } from '../src/engine/world/encounters';
import { pickCampLocation, placeInitialCamps, zoneCanReachHub } from '../src/engine/world/placement';
import { resolveSkirmish } from '../src/engine/world/skirmish';
import { visibleLocations } from '../src/engine/world/visibility';
import { worldStep } from '../src/engine/world/world';
import { hourlyChance, roadSegments, stepChance, zonesOf } from '../src/engine/world/zones';
import { buildRunView } from '../src/engine/view';
import { addCamp, addUnit, advance, codeOf, content, ctxOf, engine, makeContent, makeRun, placeAt } from './helpers';

const graph = graphOf(content);

describe('camp placement', () => {
  it('starts with 2+2+2 camps on distinct non-hub locations', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const run = engine.createRun(1, seed);
      expect(run.camps).toHaveLength(6);
      for (const kind of ['mutants', 'mercs', 'allies']) expect(run.camps.filter((c) => c.kind === kind)).toHaveLength(2);
      const places = run.camps.map((c) => c.locationId);
      expect(new Set(places).size).toBe(6);
      for (const p of places) expect(content.locations.get(p)?.kind).toBe('point');
    }
  });

  it('keeps camps at least 2 roads apart while the map allows it', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const camps: Pick<Camp, 'locationId' | 'state'>[] = [];
      const rng = new Rng(seed);
      // Greedy placement always finds three pairwise non-adjacent points on this map.
      for (let i = 0; i < 3; i++) {
        const id = pickCampLocation(camps, content, graph, rng, 'mercs');
        expect(id).not.toBeNull();
        for (const c of camps) expect(graph.hops(id as string, c.locationId), `seed ${seed}`).toBeGreaterThanOrEqual(2);
        camps.push({ locationId: id as string, state: 'active' });
      }
    }
  });

  it('camp zones never cover a hub, even at maximum size', () => {
    for (const l of content.locationList.filter((x) => x.kind === 'point')) {
      expect(zoneCanReachHub(content, graph, l.id), l.id).toBe(false);
    }
    for (let seed = 1; seed <= 10; seed++) {
      const run = engine.createRun(1, seed);
      for (const camp of run.camps) camp.pop = 99;
      for (const zone of zonesOf(run, content, graph)) {
        for (const hub of graph.hubs) expect(distance(zone, graph.position(hub))).toBeGreaterThan(zone.r);
      }
    }
  });

  it('never places a camp in a hub or on an occupied location', () => {
    const run = makeRun({ empty: true });
    placeInitialCamps(run, content, graph, new Rng(3));
    const id = pickCampLocation(run.camps, content, graph, new Rng(4), 'mutants');
    expect(run.camps.some((c) => c.locationId === id)).toBe(false);
    expect(graph.hubs).not.toContain(id);
  });
});

describe('camps over time', () => {
  it('growth follows the strategy of the kind and respects the cap', () => {
    const b = content.balance;
    const count = (kind: 'mutants' | 'mercs' | 'allies', night: boolean): number => {
      const rng = new Rng(9);
      let total = 0;
      for (let i = 0; i < 4000; i++) {
        total += growthStrategies[kind].grow({ camp: { pop: 1 } as Camp, night, cap: 50, rng, balance: b });
      }
      return total;
    };
    expect(count('mutants', true)).toBeGreaterThan(count('mutants', false) * 2);
    expect(count('allies', false)).toBeGreaterThan(count('allies', true));
    expect(Math.abs(count('mercs', true) - count('mercs', false))).toBeLessThan(200);
    const full = { pop: campCap('mercs', 2, b) } as Camp;
    expect(growthStrategies.mercs.grow({ camp: full, night: false, cap: campCap('mercs', 2, b), rng: new Rng(1), balance: b })).toBe(0);
  });

  it('a camp sends out a group when its population passes the threshold', () => {
    let run = makeRun({ empty: true });
    run.food = 999;
    const camp = addCamp(run, 'mercs', 'dock', 12);
    camp.spawnReadyAt = 0;
    run = advance(run, 120);
    const unit = run.units.find((u) => u.homeCampId === camp.id);
    expect(unit).toBeDefined();
    expect(unit?.kind).toBe('mercs');
    expect((run.camps[0].pop ?? 0) + (unit?.size ?? 0)).toBeGreaterThanOrEqual(12);
  });

  it('a camp with too few survivors collapses and is re-founded elsewhere after the cooldown', () => {
    let run = makeRun({ empty: true });
    run.food = 9999;
    const camp = addCamp(run, 'mutants', 'den', 1);
    addCamp(run, 'allies', 'grove', 8);
    const events: string[] = [];
    const hours = content.balance.world.camps.vacantHours;
    for (let i = 0; i < (hours * 60) / 30 + 6; i++) {
      const r = engine.advance(run, 30);
      run = r.run;
      // Let the player "see" everything for this test.
      run.misc.scouted = content.locationList.map((l) => l.id);
      for (const e of r.events) events.push(e.type);
      if (i === 0) expect(run.camps.find((c) => c.id === camp.id)?.state).toBe('vacant');
    }
    const reborn = run.camps.find((c) => c.id === camp.id);
    expect(reborn?.state).toBe('active');
    expect(reborn?.pop).toBeGreaterThanOrEqual(content.balance.world.camps.foundPop);
    expect(reborn?.locationId).not.toBe('grove');
    expect(graph.hubs).not.toContain(reborn?.locationId);
    expect(events).toContain('CampFounded');
  });
});

describe('groups', () => {
  it('move along graph edges with progress and arrive at the next node', () => {
    const run = makeRun({ empty: true });
    const unit = addUnit(run, 'mercs', 'dock', { state: 'moving', target: 'shoal', waitUntil: 0 });
    const ctx = ctxOf(run);
    run.elapsedMinutes += 10;
    worldStep(ctx, new Rng(1));
    expect(unit.at).toBeNull();
    expect(unit.edge).toMatchObject({ from: 'dock', to: 'shoal', elapsed: 0 });
    const total = unit.edge?.total ?? 0;
    expect(total).toBe(graph.hours('dock', 'shoal') * 60);
    for (let t = 0; t < total; t += 10) {
      expect(unit.at).toBeNull();
      run.elapsedMinutes += 10;
      worldStep(ctx, new Rng(1));
    }
    expect(unit.at).toBe('shoal');
    expect(unit.state).toBe('holding');
  });

  it('hostile groups never enter a hub', () => {
    let run = makeRun({ seed: 3 });
    run.food = 9999;
    for (let i = 0; i < 4 * 48; i++) {
      run = engine.advance(run, 30).run;
      for (const u of run.units) {
        if (u.kind === 'allies') continue;
        expect(graph.hubs).not.toContain(u.at);
        if (u.edge) expect(graph.hubs).not.toContain(u.edge.to);
      }
    }
  });

  it('mutants go hunting at night and come home by day', () => {
    let run = makeRun({ empty: true });
    run.food = 9999;
    const camp = addCamp(run, 'mutants', 'den', 12);
    camp.spawnReadyAt = 0;
    run = advance(run, 6 * 60); // 14:00, daytime: nobody leaves the lair
    expect(run.units).toHaveLength(0);
    run = advance(run, 10 * 60); // midnight
    expect(run.units.filter((u) => u.kind === 'mutants').length).toBeGreaterThan(0);
    run = advance(run, 13 * 60); // next day, 13:00
    expect(run.units.filter((u) => u.kind === 'mutants')).toHaveLength(0);
  });

  it('mercenaries that hold a location long enough seize it: danger +1 while they stay', () => {
    let run = makeRun({ empty: true });
    run.food = 9999;
    const base = content.locations.get('depot')?.danger ?? 0;
    const unit = addUnit(run, 'mercs', 'depot', { waitUntil: run.elapsedMinutes + 6 * 60 });
    run = advance(run, content.balance.world.units.captureHours * 60 + 10);
    expect(run.control).toEqual([expect.objectContaining({ locationId: 'depot', by: 'mercs', unitId: unit.id })]);
    expect(effectiveDanger(run, content, 'depot')).toBe(base + 1);
    run.units = [];
    run = advance(run, 10);
    expect(run.control).toHaveLength(0);
    expect(effectiveDanger(run, content, 'depot')).toBe(base);
  });
});

describe('skirmishes', () => {
  it('the pure skirmish function favours the stronger side', () => {
    const rng = new Rng(2);
    let strongWins = 0;
    for (let i = 0; i < 500; i++) {
      const r = resolveSkirmish({ kind: 'mercs', units: 8, garrison: 0 }, { kind: 'mutants', units: 3, garrison: 0 }, rng, content.balance);
      if (r.winner === 'mercs') strongWins++;
      expect(r.loserLoss).toBeGreaterThanOrEqual(1);
    }
    expect(strongWins).toBe(500);
  });

  it('hostile groups on one location fight every step until one is gone; groups on roads do not', () => {
    let run = makeRun({ empty: true });
    run.food = 9999;
    addUnit(run, 'mercs', 'rail', { size: 8 });
    addUnit(run, 'mutants', 'rail', { size: 3, waitUntil: 0, state: 'holding' });
    addUnit(run, 'mutants', null as unknown as string, { at: null, edge: { from: 'dock', to: 'mine', elapsed: 0, total: 9999 }, size: 2 });
    run = advance(run, 60);
    expect(run.units.some((u) => u.kind === 'mutants' && u.at === 'rail')).toBe(false);
    expect(run.units.find((u) => u.kind === 'mercs')?.size).toBeGreaterThan(0);
    expect(run.units.find((u) => u.edge)?.size).toBe(2);
  });

  it('allies fight both hostile kinds, and a camp defends its ground', () => {
    let run = makeRun({ empty: true });
    run.food = 9999;
    const camp = addCamp(run, 'allies', 'tower', 12);
    addUnit(run, 'mutants', 'tower', { size: 3 });
    run = advance(run, 60);
    expect(run.units.filter((u) => u.kind === 'mutants')).toHaveLength(0);
    expect(run.camps.find((c) => c.id === camp.id)?.state).toBe('active');
  });
});

describe('zones and road events', () => {
  it('segment-circle intersection finds the stretch of road inside a zone', () => {
    expect(segmentCircle({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }, 10)).toEqual([0.4, 0.6]);
    expect(segmentCircle({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, 25)).toEqual([0, 0.25]);
    expect(segmentCircle({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 30 }, 10)).toBeNull();
    const run = makeRun({ empty: true });
    addCamp(run, 'mutants', 'tower', 10);
    const zones = zonesOf(run, content, graph);
    const seg = roadSegments('north', 'tower', zones, graph, run.elapsedMinutes, content.balance);
    expect(seg).toHaveLength(1);
    expect(seg[0].t1).toBe(1);
    expect(seg[0].t0).toBeGreaterThan(0.4);
    expect(roadSegments('north', 'east', zones, graph, run.elapsedMinutes, content.balance)).toHaveLength(0);
  });

  it('the per-step chance is derived from the hourly rate and does not depend on the step size', () => {
    for (const p of [0.05, 0.2, 0.6]) {
      for (const step of [5, 10, 20, 30]) {
        const perStep = stepChance(p, step);
        expect(1 - Math.pow(1 - perStep, 60 / step)).toBeCloseTo(p, 10);
      }
    }
  });

  it('the hourly rate depends on kind, numbers and time of day, within the configured limits', () => {
    const run = makeRun({ empty: true });
    const zoneOf = (camp: Camp) => zonesOf(run, content, graph).find((z) => z.key === `camp:${camp.id}`)!;
    const mutants = zoneOf(addCamp(run, 'mutants', 'den', 10));
    const mercs = zoneOf(addCamp(run, 'mercs', 'dock', 10));
    const noon = 12 * 60;
    const midnight = 24 * 60;
    expect(hourlyChance(mutants, midnight, content.balance)).toBeGreaterThan(hourlyChance(mutants, noon, content.balance));
    expect(hourlyChance(mercs, noon, content.balance)).toBeGreaterThan(hourlyChance(mercs, midnight, content.balance));
    const big = { ...mutants, strength: 1000 };
    expect(hourlyChance(big, midnight, content.balance)).toBe(content.balance.world.road.maxChance);
  });

  const certain = new GameEngine(
    makeContent((b) => {
      b.world.road.baseChance.mutants = 1;
      b.world.road.maxChance = 1;
      b.world.road.timeOfDay.mutants.day = 1;
    }),
  );

  it('an event happens only inside a zone, once per passage, and the source goes on cooldown', () => {
    let run = makeRun({ empty: true, engine: certain });
    run.food = 99;
    addCamp(run, 'mutants', 'tower', 10);
    run = certain.travel(certain.leavePlan(run).run, 'tower').run;
    const seen: string[] = [];
    let scenes = 0;
    for (let i = 0; i < 40 && run.locationId !== 'tower'; i++) {
      if (run.scene) {
        scenes++;
        expect(run.scene.context).toBe('road');
        expect(run.autoPause).toBe('scene');
        // Inside the zone only: the camp zone covers the last part of this road.
        expect((run.edge?.elapsed ?? 0) / (run.edge?.total ?? 1)).toBeGreaterThan(0.4);
        run.hero.hp = 999;
        const event = certain.content.events.get(run.scene.eventId);
        const choice = event?.choices.find((c) => c.id !== 'retreat' && !c.requires);
        run = certain.choice(run, choice?.id ?? '').run;
        if (run.combat) {
          run.combat.enemy.hp = 1;
          run.inventory.ammo_light = 99;
          while (run.combat) run = certain.combat(run, 'melee').run;
        }
        if (run.hero.pendingLevelUps) run = certain.levelUp(run).run;
        continue;
      }
      const r = certain.advance(run, 10);
      run = r.run;
      for (const e of r.events) seen.push(e.type);
    }
    expect(run.locationId).toBe('tower');
    expect(scenes).toBe(1);
    expect(seen.filter((t) => t === 'RoadEncounter')).toHaveLength(1);
    expect(seen.filter((t) => t === 'RoadZoneEntered')).toHaveLength(1);
    expect(run.cooldowns.some((c) => c.sourceKey.startsWith('camp:'))).toBe(true);

    // Walking straight back through the same zone: the source is on cooldown, nothing happens.
    run = certain.travel(certain.leavePlan(run).run, 'north').run;
    run = advance(run, 120, certain);
    expect(run.locationId).toBe('north');
    expect(run.scene).toBeNull();
  });

  it('retreating from a road event leads back to where the road started', () => {
    let run = makeRun({ empty: true, engine: certain });
    addCamp(run, 'mutants', 'tower', 10);
    run = certain.travel(certain.leavePlan(run).run, 'tower').run;
    run = advance(run, 120, certain);
    expect(run.scene?.context).toBe('road');
    run = certain.choice(run, 'retreat').run;
    expect(run.mode).toBe('travel');
    expect(run.edge?.to).toBe('north');
    run = advance(run, 120, certain);
    expect(run.locationId).toBe('north');
  });

  it('hubs and their approaches are safe even when a group passes by', () => {
    let run = makeRun({ empty: true, engine: certain });
    addUnit(run, 'mutants', 'north', { size: 10 });
    run = certain.travel(certain.leavePlan(run).run, 'tower').run;
    run = advance(run, 30, certain);
    expect(run.scene).toBeNull();
  });
});

describe('encounters with the player', () => {
  it('a hostile group on the player location: auto-pause and a standoff, the action is interrupted; fighting starts combat', () => {
    let run = makeRun({ empty: true });
    placeAt(run, 'depot');
    run = engine.searchSpot(run, 'crates').run;
    const unit = addUnit(run, 'mercs', 'depot');
    const r = engine.advance(run, 10);
    expect(r.applied).toBe(10);
    expect(r.run.mode).toBe('encounter');
    expect(r.run.autoPause).toBe('encounter');
    expect(r.run.encounter).toMatchObject({ unitId: unit.id, kind: 'mercs', locationId: 'depot' });
    expect(r.run.action).toBeNull();
    expect(r.events.map((e) => e.type)).toEqual(expect.arrayContaining(['GroupArrivedAtPlayer', 'ActionInterrupted']));
    expect(codeOf(() => engine.advance(r.run, 10))).toBe('clock_blocked');
    const fight = engine.encounter(r.run, 'fight').run;
    expect(fight.mode).toBe('combat');
    expect(fight.combat?.enemy.kind).toBe('mercs');
    expect(fight.combat?.unitId).toBe(unit.id);
    expect(fight.encounter).toBeNull();
  });

  it('winning thins the group out and it leaves the player alone for a while', () => {
    let run = makeRun({ empty: true });
    placeAt(run, 'depot');
    addUnit(run, 'mercs', 'depot', { size: 5 });
    run = engine.advance(run, 10).run;
    run = engine.encounter(run, 'fight').run;
    run.hero.hp = 999;
    (run.combat as NonNullable<typeof run.combat>).enemy.hp = 1;
    while (run.combat) run = engine.combat(run, 'melee').run;
    expect(run.kills).toBe(1);
    expect(run.units[0].size).toBe(5 - content.balance.world.encounter.unitLossOnWin);
    if (run.hero.pendingLevelUps) run = engine.levelUp(run).run;
    run = advance(run, 60);
    expect(run.combat).toBeNull();
  });

  it('allies on the same location bring a friendly event instead of a fight', () => {
    let run = makeRun({ empty: true });
    placeAt(run, 'depot');
    addUnit(run, 'allies', 'depot');
    run = engine.advance(run, 10).run;
    expect(run.scene?.context).toBe('friendly');
    run = engine.choice(run, 'nod').run;
    expect(run.mode).toBe('plan');
    expect(advance(run, 60).scene).toBeNull();
  });

  it('a hostile group one road away slows the clock to x1 and warns once', () => {
    let run = makeRun({ empty: true });
    placeAt(run, 'depot');
    run = engine.setClock(run, { speed: 4 }).run;
    addUnit(run, 'mutants', 'rail');
    const first = engine.advance(run, 10);
    expect(first.events.filter((e) => e.type === 'ThreatNear')).toHaveLength(1);
    expect(first.run.speed).toBe(1);
    const second = engine.advance(first.run, 10);
    expect(second.events.filter((e) => e.type === 'ThreatNear')).toHaveLength(0);
  });

  it('the auto-pause-on-threat flag pauses instead of slowing', () => {
    const strict = new GameEngine(makeContent((b) => (b.autoPause.threat = true)));
    const run = makeRun({ empty: true, engine: strict });
    placeAt(run, 'depot');
    addUnit(run, 'mutants', 'rail');
    const r = strict.advance(run, 30);
    expect(r.run.paused).toBe(true);
    expect(r.applied).toBe(10);
  });

  it('night raids on a field camp depend on danger, time of day, Perception and cover', () => {
    const base = makeRun({ empty: true });
    base.inventory.camp_kit = 5;
    const chanceAt = (loc: string, patch: (r: typeof base) => void = () => undefined): number => {
      const run = structuredClone(base);
      placeAt(run, loc);
      patch(run);
      const camped = engine.camp(run, 8).run;
      return campAttackChance(ctxOf(camped));
    };
    const day = chanceAt('rail');
    const night = chanceAt('rail', (r) => (r.elapsedMinutes = 23 * 60));
    expect(night).toBeGreaterThan(day);
    expect(chanceAt('den', (r) => (r.food = 9))).toBeGreaterThan(chanceAt('tower'));
    expect(chanceAt('rail', (r) => (r.hero.stats.per = 18))).toBeLessThan(day);
    const alliesNear = chanceAt('rail', (r) => addCamp(r, 'allies', 'depot', 8));
    expect(alliesNear).toBeLessThan(day);
  });
});

describe('fog of war', () => {
  it('shows camps and groups only on visited, adjacent and allied locations', () => {
    const run = makeRun({ empty: true });
    addCamp(run, 'mutants', 'mine', 9);
    addCamp(run, 'mercs', 'tower', 9);
    addCamp(run, 'allies', 'dock', 9);
    addUnit(run, 'mutants', 'den');
    addUnit(run, 'mercs', 'greenhouse');
    const seen = visibleLocations(run, content, graph);
    expect([...seen].sort()).toEqual(['dock', 'east', 'greenhouse', 'north', 'tower'].sort());
    const view = buildRunView(run, content);
    expect(view.world.camps.map((c) => c.locationId).sort()).toEqual(['dock', 'tower']);
    expect(view.world.units.map((u) => u.at)).toEqual(['greenhouse']);
    expect(view.world.zones.some((z) => z.kind === 'mutants')).toBe(false);
    run.visited.push('mine');
    expect(buildRunView(run, content).world.camps).toHaveLength(3);
  });

  it('the plan shows only an approximate risk, never the content of a spot', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    const view = buildRunView(run, content);
    expect(view.plan?.spots).toHaveLength(5);
    for (const s of view.plan?.spots ?? []) {
      expect([0, 1, 2]).toContain(s.hint);
      expect(Object.keys(s)).not.toContain('content');
    }
  });
});
