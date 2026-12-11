import { describe, expect, it } from 'vitest';
import { combatAction, startCombat } from '../src/engine/combat/combat';
import { EnemyFactory } from '../src/engine/combat/enemyFactory';
import { degreeOf, modOf, parseDice, rollDice } from '../src/engine/dice';
import { grantXp, xpForKill } from '../src/engine/hero/leveling';
import { buildStatSource, heroSheet, maxHpFor } from '../src/engine/hero/stats';
import { Rng } from '../src/engine/rng';
import { buyPrice, sellPrice } from '../src/engine/run/prices';
import { choose, sceneDc } from '../src/engine/scenes/scenes';
import type { CombatEnemy, RunState } from '../src/engine/types';
import { buildContentView, buildRunView } from '../src/engine/view';
import { addCamp, addUnit, advance, codeOf, content, ctxOf, engine, makeRun, placeAt, ScriptedRng } from './helpers';

const dummy = (patch: Partial<CombatEnemy> = {}): CombatEnemy => ({
  templateId: 'gnasher',
  kind: 'mutants',
  level: 1,
  hp: 30,
  maxHp: 30,
  ac: 14,
  attackBonus: 4,
  damageDice: '1d4',
  damageBonus: 0,
  fleeDc: 12,
  xp: 40,
  icon: 'enemy_mutant',
  ...patch,
});

/** Starts a fight where the player acts first; scripted values drive the following rolls. */
function fight(run: RunState, enemy: CombatEnemy, rng: ScriptedRng) {
  const ctx = ctxOf(run);
  startCombat(ctx, new ScriptedRng(), enemy, { origin: 'camp', returnMode: 'plan', surprise: 'player' });
  (run.combat as NonNullable<typeof run.combat>).aim = false;
  return { ctx, act: (action: string, itemId?: string) => combatAction(ctx, rng, action, itemId) };
}

describe('dice and degrees of success', () => {
  it('parses and rolls dice expressions', () => {
    expect(parseDice('2d6+1')).toEqual({ count: 2, sides: 6, bonus: 1 });
    const rng = new Rng(1);
    for (let i = 0; i < 200; i++) {
      const v = rollDice('2d6+1', rng);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(13);
    }
    expect(() => parseDice('banana')).toThrow();
  });

  it('modifier is value - 10: every point is +1', () => {
    expect([8, 9, 10, 11, 12, 13, 15].map(modOf)).toEqual([-2, -1, 0, 1, 2, 3, 5]);
  });

  it('four degrees: +-10 from the target, natural 20 and 1 shift one step', () => {
    expect(degreeOf(10, 25, 15)).toBe('crit_success');
    expect(degreeOf(10, 15, 15)).toBe('success');
    expect(degreeOf(10, 14, 15)).toBe('failure');
    expect(degreeOf(10, 5, 15)).toBe('crit_failure');
    expect(degreeOf(20, 22, 15)).toBe('crit_success');
    expect(degreeOf(20, 14, 15)).toBe('success');
    expect(degreeOf(20, 4, 15)).toBe('failure');
    expect(degreeOf(1, 16, 15)).toBe('failure');
    expect(degreeOf(1, 14, 15)).toBe('crit_failure');
    expect(degreeOf(1, 30, 15)).toBe('success');
  });
});

describe('hero: characteristics, levels, gear (Decorator)', () => {
  it('validates the starting allocation: 10 each, 1 point = +1, 6 points, 8..13 per characteristic', () => {
    expect(engine.createRun(1, 1, { str: 3 }).hero.stats.str).toBe(13);
    expect(engine.createRun(1, 1, { str: 1, dex: 1, con: 1 }).hero.stats).toEqual({ str: 11, dex: 11, con: 11, per: 10, cha: 10 });
    expect(engine.createRun(1, 1, { str: 3, dex: 3 }).hero.stats).toEqual({ str: 13, dex: 13, con: 10, per: 10, cha: 10 });
    // Lowering gives the point back, 1:1: two characteristics at 8 pay for +4 elsewhere.
    expect(engine.createRun(1, 1, { str: 3, dex: 3, con: 3, cha: -2, per: -1 }).hero.stats).toEqual({ str: 13, dex: 13, con: 13, per: 9, cha: 8 });
    expect(codeOf(() => engine.createRun(1, 1, { str: 4 }))).toBe('bad_stats');
    expect(codeOf(() => engine.createRun(1, 1, { str: 3, dex: 3, con: 1 }))).toBe('bad_stats');
    expect(codeOf(() => engine.createRun(1, 1, { str: -3 }))).toBe('bad_stats');
    expect(codeOf(() => engine.createRun(1, 1, { str: 3, dex: 3, con: 3, per: 3, cha: -2 }))).toBe('bad_stats');
    expect(codeOf(() => engine.createRun(1, 1, { str: 0.5 }))).toBe('bad_stats');
    // Points left at the start are not kept: the pool is for level-ups only.
    expect(engine.createRun(1, 1, { cha: -2 }).hero.statPoints).toBe(0);
  });

  it('max HP = 12 + (6 + Con mod) * (level - 1) + Con mod', () => {
    expect(maxHpFor(1, 0, content)).toBe(12);
    expect(maxHpFor(1, 2, content)).toBe(14);
    expect(maxHpFor(5, 2, content)).toBe(12 + 8 * 4 + 2);
    const run = makeRun();
    expect(heroSheet(run, content).maxHp).toBe(13);
    expect(run.hero.hp).toBe(13);
  });

  it('AC = 10 + level + min(Dex mod, armor cap) + armor + artifacts + temporary effects', () => {
    const run = makeRun();
    run.equipment.armor = null;
    run.hero.stats.dex = 14; // +4
    expect(heroSheet(run, content).ac).toBe(10 + 1 + 4);
    run.equipment.armor = 'plated'; // +3, cap 2, needs Str 12
    run.hero.stats.str = 12;
    expect(heroSheet(run, content).ac).toBe(10 + 1 + 2 + 3);
    run.equipment.artifact1 = 'echo_knot'; // +2 AC
    run.hero.level = 5;
    expect(heroSheet(run, content).ac).toBe(10 + 5 + 2 + 3 + 2);
    expect(heroSheet(run, content, [{ id: 'defend', mods: { ac: 2 } }]).ac).toBe(10 + 5 + 2 + 3 + 2 + 2);
  });

  it('armor heavier than Strength allows gives a penalty to Dexterity rolls', () => {
    const run = makeRun();
    run.equipment.armor = 'plated';
    run.hero.stats.str = 10;
    expect(heroSheet(run, content).dexPenalty).toBe(content.balance.hero.strReqPenalty);
    run.hero.stats.str = 14;
    expect(heroSheet(run, content).dexPenalty).toBe(0);
  });

  it('layers stack in order and each only adds modifiers; artifacts carry a downside', () => {
    const run = makeRun();
    run.equipment.armor = 'coverall';
    run.equipment.weapon = 'shotgun';
    run.equipment.artifact1 = 'echo_glass'; // per +1, cha -1
    run.equipment.artifact2 = 'echo_ember'; // con +1, hunger +25%
    const layers = buildStatSource(run, content, [{ id: 'aim', mods: { attack: 2 } }]).describe();
    expect(layers.map((l) => l.source)).toEqual(['base', 'armor', 'weapon', 'artifact', 'artifact', 'temp']);
    const sheet = heroSheet(run, content);
    expect(sheet.stats.per).toBe(run.hero.stats.per + 1);
    expect(sheet.stats.cha).toBe(run.hero.stats.cha - 1);
    expect(sheet.stats.con).toBe(run.hero.stats.con + 1);
    expect(sheet.mods.per).toBe(sheet.stats.per - 10);
    expect(sheet.hungerPct).toBe(25);
    expect(sheet.attackBonus).toBe(1);
    expect(sheet.anomalyResist).toBe(2);
    // The base hero is untouched by the layers.
    expect(run.hero.stats.per).toBe(11);
  });

  it('artifact slots: 1 at start, 2 from level 4, 3 from level 8', () => {
    let run = makeRun({ empty: true });
    run.inventory.echo_glass = 1;
    run.inventory.echo_ember = 1;
    expect(codeOf(() => engine.equip(run, 'artifact2', 'echo_ember'))).toBe('slot_locked');
    expect(codeOf(() => engine.equip(run, 'armor', 'echo_ember'))).toBe('wrong_slot');
    expect(codeOf(() => engine.equip(run, 'artifact1', 'echo_moth'))).toBe('not_enough_items');
    run = advance(engine.equip(run, 'artifact1', 'echo_glass').run, 2);
    expect(run.equipment.artifact1).toBe('echo_glass');
    run.hero.level = 4;
    expect(heroSheet(run, content).artifactSlots).toBe(2);
    run = advance(engine.equip(run, 'artifact2', 'echo_ember').run, 2);
    expect(run.equipment.artifact2).toBe('echo_ember');
    run.hero.level = 8;
    expect(heroSheet(run, content).artifactSlots).toBe(3);
  });

  it('levels up at 100 x level XP: pauses the clock, adds HP, levels 4 and 8 give a characteristic point', () => {
    let run = makeRun({ empty: true });
    const ctx = ctxOf(run);
    grantXp(ctx, 99);
    expect(run.hero.pendingLevelUps).toBe(0);
    grantXp(ctx, 1);
    expect(run.hero.pendingLevelUps).toBe(1);
    expect(run.hero.xp).toBe(0);
    run = engine.setClock(run, { paused: true }).run;
    expect(run.autoPause).toBe('levelup');
    expect(codeOf(() => engine.leavePlan(run))).toBe('level_up_pending');
    const hpBefore = run.hero.hp;
    run = engine.levelUp(run).run;
    expect(run.hero.level).toBe(2);
    expect(run.hero.statPoints).toBe(0); // level 2 gives no point
    expect(run.hero.hp).toBe(hpBefore + 7); // 6 per level + Con modifier 1
    expect(run.autoPause).toBeNull();
    expect(codeOf(() => engine.levelUp(run, 'con'))).toBe('no_level_up');
    // Level 3 (200 XP) gives no point; level 4 (300 XP) gives one, and the level-up window spends it at once.
    grantXp(ctxOf(run), 200);
    run = engine.levelUp(run, 'con').run;
    expect(run.hero.level).toBe(3);
    expect(run.hero.stats.con).toBe(11);
    grantXp(ctxOf(run), 300);
    expect(codeOf(() => engine.levelUp(run, 'luck' as never))).toBe('bad_stat');
    run = engine.levelUp(run, 'con').run;
    expect(run.hero.level).toBe(4);
    expect(run.hero.stats.con).toBe(12);
    expect(run.hero.statPoints).toBe(0);
  });

  it('never goes above the level cap', () => {
    const run = makeRun();
    run.hero.level = content.balance.hero.levelCap;
    grantXp(ctxOf(run), 100000);
    expect(run.hero.pendingLevelUps).toBe(0);
  });

  it('kill XP depends on the level difference', () => {
    expect(xpForKill(3, 3, 40, content)).toBe(40);
    expect(xpForKill(5, 3, 40, content)).toBe(80);
    expect(xpForKill(1, 5, 40, content)).toBe(10);
    expect(xpForKill(3, 3, 50, content)).toBe(50);
  });

  it('Charisma moves prices by up to 15%', () => {
    const run = makeRun();
    const base = buyPrice(run, content, 'north', 'medkit') as number;
    run.hero.stats.cha = 20;
    const charming = buyPrice(run, content, 'north', 'medkit') as number;
    expect(charming / base).toBeCloseTo(0.85, 1);
    expect(sellPrice(run, content, 'north', 'docs')).toBeGreaterThan(Math.round(40 * content.balance.trade.sellRatio));
    run.hero.stats.cha = 2;
    expect((buyPrice(run, content, 'north', 'medkit') as number) / base).toBeCloseTo(1.15, 1);
    expect(buyPrice(run, content, 'north', 'rifle_long')).toBeNull();
  });
});

describe('enemy factory', () => {
  const factory = new EnemyFactory(content);

  it('picks the level by danger and scales the template', () => {
    const rng = new Rng(5);
    for (const [danger, min, max] of [[1, 1, 1], [2, 2, 3], [3, 4, 5], [4, 6, 7]] as const) {
      for (let i = 0; i < 50; i++) {
        const e = factory.create({ kind: 'mutants', danger, night: false }, rng);
        expect(e.level).toBeGreaterThanOrEqual(min - 2);
        expect(e.level).toBeLessThanOrEqual(max + 2);
        expect(e.kind).toBe('mutants');
        const t = content.enemies.find((x) => x.id === e.templateId)!;
        expect(e.ac - t.ac).toBe(e.level - t.level);
        expect(e.maxHp - t.hp).toBe((e.level - t.level) * content.balance.enemy.scale.hpPerLevel);
      }
    }
  });

  it('respects day and night weights', () => {
    const rng = new Rng(8);
    for (let i = 0; i < 300; i++) {
      expect(factory.create({ kind: 'mutants', danger: 4, night: false }, rng).templateId).not.toBe('nightmoth');
    }
    const night = new Set<string>();
    for (let i = 0; i < 300; i++) night.add(factory.create({ kind: 'mutants', danger: 4, night: true }, rng).templateId);
    expect(night.has('nightmoth')).toBe(true);
  });
});

describe('combat', () => {
  it('ranged attack: d20 + Dex + level + potency vs AC, spends a round, full breakdown returned', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    const ammo = run.inventory.ammo_light;
    const { act } = fight(run, dummy({ ac: 14 }), new ScriptedRng().d20(12).push(0.99).d20(2));
    act('attack');
    const [, attack, reply] = run.combat!.log;
    expect(attack).toMatchObject({ type: 'attack', who: 'player', d20: 12, total: 12 + 1 + 1, target: 14, degree: 'success', damage: 6 });
    expect(attack.parts).toEqual([
      { key: 'dex', value: 1 },
      { key: 'level', value: 1 },
    ]);
    expect(run.inventory.ammo_light).toBe(ammo - 1);
    expect(run.combat!.enemy.hp).toBe(24);
    expect(reply).toMatchObject({ type: 'enemy_attack', who: 'enemy', degree: 'failure' });
    expect(run.combat!.round).toBe(2);
  });

  it('a critical success doubles the damage; a critical failure jams the weapon', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    const { act } = fight(run, dummy({ ac: 14 }), new ScriptedRng().d20(20).push(0.5).d20(2).d20(1).d20(2));
    act('attack');
    expect(run.combat!.log[1]).toMatchObject({ degree: 'crit_success', damage: 8 });
    const ammo = run.inventory.ammo_light;
    act('attack');
    const miss = run.combat!.log[3];
    expect(miss).toMatchObject({ degree: 'crit_failure', note: 'jam' });
    expect(miss.damage).toBeUndefined();
    expect(run.inventory.ammo_light).toBe(ammo - 2);
  });

  it('aim gives +2 to the next attack, defend gives +2 AC until the next turn', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    const ac = heroSheet(run, content).ac;
    const { act } = fight(run, dummy(), new ScriptedRng().d20(2).d20(10).push(0.5).d20(2).d20(2).d20(2));
    act('aim');
    expect(run.combat!.aim).toBe(true);
    act('attack');
    expect(run.combat!.log[2].parts).toContainEqual({ key: 'aim', value: 2 });
    expect(run.combat!.aim).toBe(false);
    act('defend');
    expect(run.combat!.log.at(-1)).toMatchObject({ type: 'enemy_attack', target: ac + 2 });
    act('aim');
    expect(run.combat!.log.at(-1)).toMatchObject({ type: 'enemy_attack', target: ac });
  });

  it('melee uses Strength and adds it to damage; no ammo needed', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    run.hero.stats.str = 13; // +3
    run.inventory = {};
    const { act } = fight(run, dummy({ ac: 10 }), new ScriptedRng().d20(10).push(0.99).d20(2));
    expect(codeOf(() => act('attack'))).toBe('combat_action_unavailable');
    act('melee');
    expect(run.combat!.log[1]).toMatchObject({ type: 'melee', stat: 'str', total: 10 + 3 + 1, damage: 4 + 3 });
  });

  it('the enemy hits with d20 + attack bonus against the hero AC and can kill', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    run.hero.hp = 3;
    const { ctx, act } = fight(run, dummy({ attackBonus: 20, damageDice: '2d6' }), new ScriptedRng().d20(2).d20(10));
    act('aim');
    expect(run.status).toBe('dead');
    expect(run.mode).toBe('dead');
    expect(run.deathCause).toBe('killed:gnasher');
    expect(ctx.collected.some((e) => e.type === 'PlayerDied')).toBe(true);
  });

  it('initiative is d20 + Perception + level; a surprised hero is hit first', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    startCombat(ctxOf(run), new ScriptedRng().d20(5).d20(15), dummy(), { origin: 'camp', returnMode: 'plan' });
    const init = run.combat!.log[0];
    expect(init).toMatchObject({ type: 'initiative', d20: 15, total: 15 + 1 + 1, target: 5 + 1 + 2 });
    expect(run.combat!.playerFirst).toBe(true);
    expect(run.combat!.log).toHaveLength(1);

    const second = makeRun({ empty: true });
    placeAt(second, 'depot');
    startCombat(ctxOf(second), new ScriptedRng().d20(19).d20(2).d20(3), dummy(), { origin: 'camp', returnMode: 'plan' });
    expect(second.combat!.playerFirst).toBe(false);
    expect(second.combat!.log[1].type).toBe('enemy_attack');
  });

  it('a successful escape ends on the previous location without a clear; a critical failure costs a free hit', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot', 'greenhouse');
    run.points.depot.state = 'in_progress';
    const { act } = fight(run, dummy({ fleeDc: 12 }), new ScriptedRng().d20(1).d20(2).d20(2).d20(15));
    act('flee');
    expect(run.combat!.log.filter((r) => r.type === 'enemy_attack')).toHaveLength(2);
    act('flee');
    expect(run.combat).toBeNull();
    expect(run.locationId).toBe('greenhouse');
    expect(run.prevLocationId).toBe('depot');
    expect(run.mode).toBe('plan');
    expect(run.points.depot.state).toBe('recovering');
    expect(run.points.depot.cleared).toBe(false);
    expect(run.clears).toBe(0);
    expect(run.lastOutcome?.textKey).toBe('combat.fled');
  });

  it('victory gives XP and a kill for the leaderboard; healing items work in a fight', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'depot');
    run.hero.hp = 5;
    run.inventory.bandage = 2;
    const bandages = run.inventory.bandage;
    const { ctx, act } = fight(run, dummy({ hp: 1 }), new ScriptedRng().d20(2).d20(19));
    act('item', 'bandage');
    expect(run.hero.hp).toBe(10);
    expect(run.inventory.bandage).toBe(bandages - 1);
    act('melee');
    expect(run.combat).toBeNull();
    expect(run.kills).toBe(1);
    expect(run.hero.xp).toBe(40);
    expect(run.mode).toBe('plan');
    expect(run.lastOutcome).toMatchObject({ context: 'combat', textKey: 'combat.victory' });
    expect(ctx.collected.some((e) => e.type === 'EnemyKilled')).toBe(true);
  });
});

describe('points, scenarios and checks', () => {
  function atScenarioSpot(locationId: string, scenarioId: string): { run: RunState; spotId: string } {
    const run = makeRun({ empty: true });
    run.food = 99;
    placeAt(run, locationId);
    const point = run.points[locationId];
    point.scenarioId = scenarioId;
    const spotId = Object.keys(point.spots)[0];
    for (const s of Object.values(point.spots)) s.content = 'spot_empty_dust';
    point.spots[spotId].content = 'scenario';
    return { run, spotId };
  }

  it('searching a spot is a lasting action that opens the first choice of the scenario', () => {
    const { run: start, spotId } = atScenarioSpot('tower', 'tw_nest');
    let run = engine.searchSpot(start, spotId).run;
    expect(run.action?.type).toBe('search');
    expect(run.points.tower.state).toBe('in_progress');
    const minutes = run.action?.duration ?? 0;
    expect(minutes).toBeGreaterThanOrEqual(20);
    expect(minutes).toBeLessThanOrEqual(90);
    run = advance(run, minutes - 1);
    expect(run.scene).toBeNull();
    run = advance(run, 1);
    expect(run.mode).toBe('scene');
    expect(run.autoPause).toBe('scene');
    expect(run.scene).toMatchObject({ context: 'scenario', eventId: 'tw_nest_1', scenarioId: 'tw_nest' });
    expect(codeOf(() => engine.searchSpot(run, spotId))).toBe('action_not_allowed');
  });

  it('leaving the plan before the first choice is free; leaving a started point puts it on cooldown', () => {
    const { run: start, spotId } = atScenarioSpot('tower', 'tw_nest');
    const untouched = engine.travel(engine.leavePlan(start).run, 'north').run;
    expect(untouched.points.tower.state).toBe('fresh');

    let run = advance(engine.searchSpot(start, spotId).run, 90);
    run = engine.choice(run, '__leave').run;
    expect(run.mode).toBe('plan');
    expect(run.points.tower).toMatchObject({ state: 'recovering', cleared: false });
    expect(run.clears).toBe(0);
    expect(codeOf(() => engine.searchSpot(run, Object.keys(run.points.tower.spots)[1]))).toBe('point_recovering');
  });

  it('a full walkthrough is a clear: points, XP, cooldown, then the point refreshes with a new scenario', () => {
    const { run: start, spotId } = atScenarioSpot('tower', 'tw_nest');
    let run = advance(engine.searchSpot(start, spotId).run, 90);
    run.hero.hp = 999;
    run = engine.choice(run, 'smoke').run;
    expect(run.mode).toBe('combat');
    run.combat!.enemy.hp = 1;
    while (run.combat) run = engine.combat(run, 'melee').run;
    expect(run.mode).toBe('scene');
    expect(run.scene?.eventId).toBe('tw_nest_2');
    const cleared = engine.choice(run, 'dig');
    run = cleared.run;
    expect(cleared.events.some((e) => e.type === 'PointCleared')).toBe(true);
    expect(run.clears).toBe(1);
    expect(run.clearScore).toBe(1);
    expect(run.points.tower).toMatchObject({ state: 'recovering', cleared: true });
    expect(run.lastOutcome?.cleared).toBe(true);
    expect(run.lastOutcome?.deltas.items?.some((i) => i.id === 'gland')).toBe(true);
    expect(run.points.tower.refreshAt - run.elapsedMinutes).toBe(content.balance.points.clearedRefreshHours * 60);
    if (run.hero.pendingLevelUps) run = engine.levelUp(run, 'str').run;

    run = engine.travel(engine.leavePlan(run).run, 'north').run;
    run.hero.hp = 20;
    let refreshed = false;
    for (let i = 0; i < 60 && !refreshed; i++) {
      const r = engine.advance(run, 30);
      run = r.run;
      refreshed = r.events.some((e) => e.type === 'ScenarioRefreshed' && e.data.locationId === 'tower');
    }
    expect(refreshed).toBe(true);
    expect(run.points.tower.state).toBe('fresh');
    expect(run.points.tower.scenarioId).not.toBe('tw_nest');
  });

  it('an anomaly guarantees an artifact at the final stage', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { run: start, spotId } = atScenarioSpot('greenhouse', 'gh_bloom');
      start.rngSeed = seed;
      let run = advance(engine.searchSpot(start, spotId).run, 90);
      run.hero.hp = 999;
      run = engine.choice(run, 'push').run;
      expect(run.scene?.eventId).toBe('gh_bloom_2');
      run = engine.choice(run, 'wait').run;
      expect(run.points.greenhouse.cleared).toBe(true);
      const artifacts = Object.keys(run.inventory).filter((id) => content.items.get(id)?.type === 'artifact');
      expect(artifacts).toHaveLength(1);
    }
  });

  it('checks roll d20 + modifier + level against DC = 10 + 2 x danger + scenario level and branch four ways', () => {
    const outcomeFor = (d20: number): RunState => {
      const { run: start, spotId } = atScenarioSpot('greenhouse', 'gh_bloom');
      const run = advance(engine.searchSpot(start, spotId).run, 90);
      run.hero.hp = 999;
      choose(ctxOf(run), new ScriptedRng().d20(d20), 'probe');
      return run;
    };
    const success = outcomeFor(12);
    const scene = { ...success.scene!, eventId: 'gh_bloom_1' };
    const probe = content.events.get('gh_bloom_1')!.choices[0];
    expect(sceneDc(success, content, scene, probe)).toBe(10 + 2 * 1 + 1);
    expect(success.lastOutcome?.roll).toMatchObject({ type: 'check', stat: 'per', d20: 12, total: 14, target: 13, degree: 'success' });
    expect(success.lastOutcome?.textKey).toBe('ev.gh_bloom_1.o.probe.success');
    expect(success.scene?.eventId).toBe('gh_bloom_2');

    expect(outcomeFor(20).lastOutcome?.textKey).toBe('ev.gh_bloom_1.o.probe.crit_success');
    const fail = outcomeFor(5);
    expect(fail.lastOutcome?.textKey).toBe('ev.gh_bloom_1.o.probe.failure');
    expect(fail.lastOutcome?.deltas.hp).toBeLessThan(0);
    expect(fail.scene?.eventId).toBe('gh_bloom_2');
    const crit = outcomeFor(1);
    expect(crit.lastOutcome?.textKey).toBe('ev.gh_bloom_1.o.probe.crit_failure');
    expect(crit.scene).toBeNull();
    expect(crit.points.greenhouse).toMatchObject({ state: 'recovering', cleared: false });
  });

  it('saving throws get the anomaly resistance bonus', () => {
    const { run: start, spotId } = atScenarioSpot('greenhouse', 'gh_bloom');
    const run = advance(engine.searchSpot(start, spotId).run, 90);
    run.equipment.armor = 'coverall';
    choose(ctxOf(run), new ScriptedRng().d20(10), 'push');
    expect(run.lastOutcome?.roll).toMatchObject({ type: 'save', stat: 'con' });
    expect(run.lastOutcome?.roll?.parts).toContainEqual({ key: 'resist', value: 2 });
  });

  it('clearing a scenario on mercenary ground hurts the holders', () => {
    const { run: start, spotId } = atScenarioSpot('greenhouse', 'gh_bloom');
    const unit = addUnit(start, 'mercs', 'greenhouse', { size: 5 });
    start.control.push({ locationId: 'greenhouse', by: 'mercs', unitId: unit.id, since: 0 });
    start.cooldowns.push({ sourceKey: `unit:${unit.id}`, until: 1e9 });
    let run = advance(engine.searchSpot(start, spotId).run, 90);
    run.hero.hp = 999;
    run = engine.choice(run, 'push').run;
    run = engine.choice(run, 'wait').run;
    expect(run.clearScore).toBe(2); // danger 1 + 1 for the control
    expect(run.units[0].size).toBe(5 - content.balance.points.controlHarm.unit);
  });

  it('the view exposes choices with their DC but not the outcomes', () => {
    const { run: start, spotId } = atScenarioSpot('greenhouse', 'gh_bloom');
    const run = advance(engine.searchSpot(start, spotId).run, 90);
    const view = buildRunView(run, content);
    expect(view.scene?.choices.map((c) => c.id)).toEqual(['probe', 'push']);
    expect(view.scene?.choices[0].check).toEqual({ stat: 'per', dc: 13, save: false });
    expect(JSON.stringify(view.scene)).not.toContain('damage');
  });
});

describe('hubs: doctor, trader, death and the boards', () => {
  it('the trader buys and sells at hub prices; only sales count as money earned', () => {
    let run = makeRun({ empty: true });
    run.inventory.docs = 2;
    expect(codeOf(() => engine.npc(run, 'trader', 'buy', { itemId: 'ration' }))).toBe('trade_not_open');
    run = engine.npc(run, 'trader', 'open').run;
    expect(run.autoPause).toBe('trade');
    const coupons = run.coupons;
    const food = run.food;
    const price = buyPrice(run, content, 'north', 'ration') as number;
    run = engine.npc(run, 'trader', 'buy', { itemId: 'ration', qty: 2 }).run;
    expect(run.coupons).toBe(coupons - price * 2);
    expect(run.food).toBe(food + 6);
    expect(run.couponsEarnedTotal).toBe(0);
    const sell = sellPrice(run, content, 'north', 'docs') as number;
    run = engine.npc(run, 'trader', 'sell', { itemId: 'docs', qty: 2 }).run;
    expect(run.couponsEarnedTotal).toBe(sell * 2);
    expect(run.inventory.docs).toBeUndefined();
    expect(codeOf(() => engine.npc(run, 'trader', 'buy', { itemId: 'rifle_long' }))).toBe('not_in_stock');
    expect(codeOf(() => engine.npc(run, 'trader', 'buy', { itemId: 'shotgun', qty: 50 }))).toBe('need_coupons');
    expect(codeOf(() => engine.npc(run, 'trader', 'sell', { itemId: 'docs' }))).toBe('not_enough_items');
    run = engine.npc(run, 'trader', 'close').run;
    expect(run.autoPause).toBeNull();
    expect(run.action?.type).toBe('trade');
    expect(advance(run, content.balance.actions.tradeMinutes).action).toBeNull();
  });

  it('the two hubs have different stock and prices', () => {
    const run = makeRun();
    expect(buyPrice(run, content, 'south', 'rifle_long')).not.toBeNull();
    expect(buyPrice(run, content, 'north', 'rifle_long')).toBeNull();
    expect(sellPrice(run, content, 'south', 'docs')).toBeGreaterThan(sellPrice(run, content, 'north', 'docs') as number);
  });

  it('the doctor heals for money over half an hour; payment is due at the end', () => {
    let run = makeRun({ empty: true });
    run.hero.hp = 5;
    run.coupons = 100;
    run = engine.npc(run, 'doctor', 'open').run;
    expect(run.autoPause).toBe('doctor');
    const cost = buildRunView(run, content).plan?.hub?.doctorCost ?? 0;
    expect(cost).toBe(8 * content.balance.doctor.pricePerHp);
    run = engine.npc(run, 'doctor', 'heal').run;
    expect(run.action).toMatchObject({ type: 'heal', duration: 30 });
    expect(run.coupons).toBe(100);
    run = advance(run, 30);
    expect(run.hero.hp).toBe(13);
    expect(run.coupons).toBe(100 - cost);
    expect(codeOf(() => engine.npc(run, 'doctor', 'heal'))).toBe('already_healthy');
  });

  it('services exist only in hubs', () => {
    const run = makeRun({ empty: true });
    placeAt(run, 'tower');
    expect(codeOf(() => engine.npc(run, 'trader', 'open'))).toBe('not_in_hub');
    expect(codeOf(() => engine.rest(run))).toBe('not_in_hub');
  });

  it('counters for the four boards come from domain events', () => {
    let run = makeRun({ empty: true });
    addCamp(run, 'mercs', 'mine', 5);
    placeAt(run, 'depot');
    addUnit(run, 'mutants', 'depot');
    run = engine.advance(run, 10).run;
    run = engine.encounter(run, 'fight').run;
    run.hero.hp = 999;
    run.combat!.enemy.hp = 1;
    while (run.combat) run = engine.combat(run, 'melee').run;
    const view = buildRunView(run, content);
    expect(view.counters).toMatchObject({ days: 1, kills: 1, clears: 0, couponsEarned: 0 });
  });
});

describe('characteristic points: 1 point = +1', () => {
  const levelTo = (target: number) => {
    let run = makeRun({ empty: true });
    while (run.hero.level < target) {
      const ctx = ctxOf(run);
      grantXp(ctx, 100 * run.hero.level);
      run = engine.levelUp(run).run;
    }
    return run;
  };

  it('a level from statLevels gives one point into the pool (the level-up without a choice keeps it)', () => {
    expect(levelTo(3).hero.statPoints).toBe(0);
    const run = levelTo(4);
    expect(run.hero.statPoints).toBe(1);
    expect(run.journal.at(-1)).toMatchObject({ type: 'LevelUp', data: { level: 4, stat: null, statPoints: 1 } });
    // By level 10 there are two (levels 4 and 8).
    expect(levelTo(10).hero.statPoints).toBe(content.balance.hero.statLevels.length);
    expect(content.balance.hero.statLevels).toEqual([4, 8]);
  });

  it('spending: +1 to the chosen characteristic whatever its value, one point each, announced', () => {
    let run = levelTo(8);
    expect(run.hero.statPoints).toBe(2);
    const dex = run.hero.stats.dex;
    const dexMod = heroSheet(run, content).mods.dex;
    run = engine.raiseStat(run, 'dex').run;
    expect(run.hero.stats.dex).toBe(dex + 1);
    // +1 to the characteristic is +1 to its modifier too.
    expect(heroSheet(run, content).mods.dex).toBe(dexMod + 1);
    expect(run.hero.statPoints).toBe(1);
    expect(run.journal.at(-1)).toMatchObject({ type: 'StatRaised', data: { stat: 'dex', value: dex + 1, left: 1 } });
    // Constitution raises max HP and keeps the wounds: the gain goes to current HP too.
    const before = run.hero.hp;
    run = engine.raiseStat(run, 'con').run;
    expect(run.hero.statPoints).toBe(0);
    expect(run.hero.hp).toBeGreaterThanOrEqual(before);
  });

  it('never below zero points, never above maxStat, only real characteristics, not after death', () => {
    let run = levelTo(4);
    run = engine.raiseStat(run, 'str').run;
    expect(codeOf(() => engine.raiseStat(run, 'str'))).toBe('no_stat_points');
    expect(run.hero.statPoints).toBe(0);
    const capped = levelTo(4);
    capped.hero.stats.cha = content.balance.hero.maxStat;
    expect(codeOf(() => engine.raiseStat(capped, 'cha'))).toBe('stat_maxed');
    expect(codeOf(() => engine.raiseStat(capped, 'strength'))).toBe('bad_stat');
    // A refused level-up choice changes nothing.
    const pending = makeRun({ empty: true });
    pending.hero.level = 3;
    grantXp(ctxOf(pending), 300);
    pending.hero.stats.con = content.balance.hero.maxStat;
    expect(codeOf(() => engine.levelUp(pending, 'con'))).toBe('stat_maxed');
    expect(pending.hero).toMatchObject({ level: 3, pendingLevelUps: 1, statPoints: 0 });
    const dead = engine.abandon(levelTo(4)).run;
    expect(codeOf(() => engine.raiseStat(dead, 'str'))).toBe('run_over');
  });

  it('the view tells the client the free points, the values and the limits', () => {
    const run = levelTo(4);
    const view = buildRunView(run, content);
    expect(view.hero.statPoints).toBe(1);
    expect(view.hero.statMax).toBe(content.balance.hero.maxStat);
    expect(view.hero.baseStats).toEqual(run.hero.stats);
    const config = buildContentView(content).config.hero;
    expect(config).toMatchObject({ baseStat: 10, minStartStat: 8, maxStartStat: 13, freePoints: 6, maxStat: 15 });
  });
});
