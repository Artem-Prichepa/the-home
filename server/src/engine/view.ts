import { campBlocked, campCost } from './actions/commands';
import { clockStateOf, dayOf, hourOf, isNight, minuteOf } from './clock';
import { availableCombatActions } from './combat/combat';
import { encounterActionsView } from './encounter/encounter';
import { createCtx } from './events';
import { explorationCombatView } from './explore/combat';
import { activeExploration } from './explore/explore';
import { linkKey } from './graph';
import { currentAmmo } from './hero/inventory';
import { needsStatChoice, xpThreshold } from './hero/leveling';
import { pendingSpecialization } from './hero/specializations';
import { heroSheet } from './hero/stats';
import { buyPrice, doctorCost, sellPrice } from './run/prices';
import { choiceBlocked, sceneDc } from './scenes/scenes';
import type { Content, Kind, RunState } from './types';
import { activeCampAt, areHostile, effectiveDanger, HOSTILE_PAIRS, hostileToPlayer, isHub, unitsAt } from './world/common';
import { campAttackChance } from './world/encounters';
import { visibleLocations } from './world/visibility';
import { hourlyChance, riskLevel, roadSegments, zonesOf } from './world/zones';

/**
 * Builds what the client is allowed to see. The server never sends ready-made text: only ids and
 * localisation keys, and nothing that is hidden by the fog of war or by the "approximate risk" rule.
 */
export function buildRunView(run: RunState, content: Content) {
  const ctx = createCtx(run, content);
  const { graph } = ctx;
  const b = content.balance;
  const sheet = heroSheet(run, content);
  const visible = visibleLocations(run, content, graph);
  const now = run.elapsedMinutes;
  const onRoad = run.edge !== null;
  const location = content.locations.get(run.locationId);
  const exploring = activeExploration(run);
  const battle = explorationCombatView(run, content);

  // ----- current location plan -----
  let plan = null;
  if (!onRoad && location) {
    const point = run.points[location.id];
    const hub = content.hubs.get(location.id);
    plan = {
      id: location.id,
      kind: location.kind,
      type: location.type,
      danger: effectiveDanger(run, content, location.id),
      pointState: point ? point.state : null,
      cleared: point ? point.cleared : false,
      refreshAt: point && point.state === 'recovering' ? point.refreshAt : null,
      spots: location.spots.map((s) => ({
        id: s.id,
        x: s.x,
        y: s.y,
        npc: s.npc ?? null,
        icon: s.icon ?? null,
        searchMinutes: s.searchMinutes ?? null,
        cover: s.cover ?? null,
        // Only the approximate risk is revealed, never the content.
        hint: point ? (point.spots[s.id]?.hint ?? 0) : null,
        searched: point ? (point.spots[s.id]?.searched ?? false) : false,
        // What the search produced (only after the spot was searched): keys and numbers, no text.
        results: point ? (point.spots[s.id]?.results ?? []) : [],
      })),
      hub: hub
        ? {
            stock: hub.stock.map((s) => ({ id: s.id, price: buyPrice(run, content, location.id, s.id) ?? 0 })),
            sell: Object.keys(run.inventory)
              .sort()
              .map((id) => ({ id, price: sellPrice(run, content, location.id, id) ?? 0 })),
            doctorCost: doctorCost(run, content),
            restFee: b.rest.hubFee,
          }
        : null,
    };
  }

  // ----- camp availability -----
  const campReason = run.mode === 'plan' || (run.mode === 'travel' && !run.action) ? campBlocked(ctx) : 'not_here';
  const campDanger = onRoad ? b.camp.roadDanger : effectiveDanger(run, content, run.locationId);
  const camp = {
    blocked: campReason,
    cost: campCost(ctx, campDanger),
    hoursOptions: b.camp.hoursOptions,
    attackRisk: run.action?.type === 'camp' ? riskLevel(campAttackChance(ctx), b) : null,
  };

  // ----- scene -----
  let scene = null;
  if (run.scene) {
    const event = content.events.get(run.scene.eventId);
    const s = run.scene;
    scene = {
      context: s.context,
      eventId: s.eventId,
      scenarioId: s.scenarioId,
      locationId: s.locationId,
      spotId: s.spotId,
      sourceKind: s.sourceKind,
      step: s.step,
      canLeave: s.context === 'scenario' || s.context === 'spot',
      choices: (event?.choices ?? []).map((c) => ({
        id: c.id,
        check: c.check ? { stat: c.check.stat, dc: sceneDc(run, content, s, c), save: c.check.save === true } : null,
        requires: c.requires ?? null,
        disabled: choiceBlocked(run, content, c),
      })),
    };
  }

  // ----- combat -----
  let combat = null;
  if (run.combat) {
    const c = run.combat;
    combat = {
      enemy: {
        id: c.enemy.templateId,
        kind: c.enemy.kind,
        level: c.enemy.level,
        hp: c.enemy.hp,
        maxHp: c.enemy.maxHp,
        ac: c.enemy.ac,
        icon: c.enemy.icon,
      },
      round: c.round,
      playerFirst: c.playerFirst,
      aim: c.aim,
      defend: c.defend,
      fleeDc: c.enemy.fleeDc,
      log: c.log,
      actions: availableCombatActions(ctx),
    };
  }

  // ----- standoff with a group on the player's location -----
  let encounter = null;
  if (run.encounter) {
    const e = run.encounter;
    encounter = {
      kind: e.kind,
      size: e.size,
      locationId: e.locationId,
      phase: e.phase,
      noticed: e.noticed,
      arrivedBy: e.arrivedBy,
      cover: e.cover,
      round: e.round,
      lastKey: e.lastKey,
      log: e.log,
      actions: encounterActionsView(ctx),
    };
  }

  // ----- world under the fog of war -----
  const zones = zonesOf(run, content, graph);
  const visibleZones = zones.filter((z) => {
    if (z.key.startsWith('camp:')) return z.locationId !== null && visible.has(z.locationId);
    const unit = run.units.find((u) => `unit:${u.id}` === z.key);
    if (!unit) return false;
    return unit.at ? visible.has(unit.at) : unit.edge ? visible.has(unit.edge.from) || visible.has(unit.edge.to) : false;
  });
  const zoneRisk = (key: string) => {
    const z = zones.find((x) => x.key === key);
    return z ? riskLevel(hourlyChance(z, now, b), b) : 'low';
  };
  const world = {
    locations: content.locationList.map((l) => {
      const seen = visible.has(l.id);
      const point = run.points[l.id];
      const control = run.control.find((c) => c.locationId === l.id);
      return {
        id: l.id,
        visited: run.visited.includes(l.id),
        visible: seen,
        danger: seen ? effectiveDanger(run, content, l.id) : l.danger,
        controlledBy: seen && control ? control.by : null,
        pointState: point && run.visited.includes(l.id) ? point.state : null,
        cleared: point && run.visited.includes(l.id) ? point.cleared : false,
        refreshAt: point && run.visited.includes(l.id) && point.state === 'recovering' ? point.refreshAt : null,
      };
    }),
    camps: run.camps
      .filter((c) => c.state === 'active' && visible.has(c.locationId))
      .map((c) => ({ id: c.id, kind: c.kind, locationId: c.locationId, pop: c.pop, risk: zoneRisk(`camp:${c.id}`) })),
    units: run.units
      .filter((u) => (u.at ? visible.has(u.at) : u.edge ? visible.has(u.edge.from) || visible.has(u.edge.to) : false))
      .map((u) => ({
        id: u.id,
        kind: u.kind,
        size: u.size,
        at: u.at,
        edge: u.edge,
        state: u.state,
        hostile: hostileToPlayer(u.kind),
      })),
    // A fight in progress is shown only as a fact: who clashes where, never who is winning.
    clashes: [...visible]
      .sort()
      .flatMap((locationId) => {
        const here = unitsAt(run, locationId);
        if (!here.length) return [];
        const camp = activeCampAt(run, locationId);
        const present = (kind: Kind) => here.some((u) => u.kind === kind) || (camp?.kind === kind && camp.pop > 0);
        return HOSTILE_PAIRS.filter(([a, c]) => areHostile(a, c) && present(a) && present(c)).map(([a, c]) => ({
          locationId,
          a,
          b: c,
        }));
      }),
    zones: visibleZones.map((z) => ({
      key: z.key,
      kind: z.kind,
      x: z.x / b.map.unitsPerPercent,
      y: z.y / b.map.unitsPerPercent,
      r: z.r / b.map.unitsPerPercent,
      risk: zoneRisk(z.key),
    })),
    roads: content.links
      .map((l) => ({
        key: linkKey(l),
        a: l.a,
        b: l.b,
        segments: roadSegments(l.a, l.b, visibleZones, graph, now, b).map((s) => ({ kind: s.kind, t0: s.t0, t1: s.t1, risk: s.risk })),
      }))
      .filter((r) => r.segments.length > 0),
  };

  const nextLevel = run.hero.level + 1;
  const ammo = currentAmmo(run, content);
  return {
    id: run.id,
    status: run.status,
    mode: run.mode,
    clock: {
      elapsedMinutes: now,
      day: dayOf(now),
      hour: hourOf(now),
      minute: minuteOf(now),
      night: isNight(now, b),
      paused: run.paused,
      speed: run.speed,
      autoPause: run.autoPause,
      state: clockStateOf(run).name,
    },
    /** The season of the run's world (the label; the seed itself is never sent). */
    season: run.season,
    hero: {
      level: run.hero.level,
      xp: run.hero.xp,
      xpNext: xpThreshold(run.hero.level + run.hero.pendingLevelUps, content),
      hp: run.hero.hp,
      maxHp: sheet.maxHp,
      ac: sheet.ac,
      baseStats: run.hero.stats,
      stats: sheet.stats,
      mods: sheet.mods,
      attackBonus: sheet.attackBonus,
      dexPenalty: sheet.dexPenalty,
      hungerPct: sheet.hungerPct,
      regenPerHour: sheet.regenPerHour,
      anomalyResist: sheet.anomalyResist,
      artifactSlots: sheet.artifactSlots,
      layers: sheet.layers,
      pendingLevelUps: run.hero.pendingLevelUps,
      /** Free characteristic points: each one is "+1" to a characteristic (POST /runs/:id/stat). */
      statPoints: run.hero.statPoints,
      /** The highest value a characteristic can reach with points (balance.hero.maxStat). */
      statMax: content.balance.hero.maxStat,
      nextLevel,
      nextLevelNeedsStat: needsStatChoice(nextLevel, content),
      levelCap: b.hero.levelCap,
      /** The class the run started with (`custom` for the own allocation; absent in runs made before classes). */
      classId: run.misc.classId ?? null,
      /** Ids of the chosen specializations (specializations.json), in the order chosen. */
      specializations: run.hero.specializations ?? [],
      /** The level (4 or 8) whose specialization waits to be chosen (GET/POST /runs/:id/specialization), or null. */
      pendingSpecialization: pendingSpecialization(run, content),
      /** Situation bonuses of the specializations: checks, attacks by weapon class, critical range, noise, prices. */
      bonuses: sheet.bonuses,
    },
    resources: {
      food: run.food,
      coupons: run.coupons,
      ammo: ammo ? { id: ammo.id, count: ammo.count } : null,
    },
    counters: {
      days: dayOf(now),
      kills: run.kills,
      clears: run.clears,
      clearScore: run.clearScore,
      couponsEarned: run.couponsEarnedTotal,
    },
    position: {
      locationId: run.locationId,
      prevLocationId: run.prevLocationId,
      edge: run.edge,
      inHub: !onRoad && isHub(content, run.locationId),
    },
    action: run.action
      ? { type: run.action.type, elapsed: run.action.elapsed, duration: run.action.duration, payload: run.action.payload }
      : null,
    inventory: Object.entries(run.inventory)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ id, qty }))
      .sort((a, c) => (a.id < c.id ? -1 : 1)),
    equipment: run.equipment,
    modal: run.modal,
    plan,
    camp,
    scene,
    combat,
    encounter,
    lastOutcome: run.lastOutcome,
    world,
    journal: run.journal,
    deathCause: run.deathCause,
    // Only while exploring a `map` location (GET /runs/:id/exploration has the rest); absent otherwise.
    ...(exploring ? { exploration: { mapId: exploring.mapId } } : {}),
    // Only during a fight that started in exploration (a grid battle on the map); absent otherwise.
    ...(battle ? { battle } : {}),
  };
}

export type RunView = ReturnType<typeof buildRunView>;

/** Static catalog for the client: ids, numbers and icon keys; all names come from locale files. */
export function buildContentView(content: Content) {
  const b = content.balance;
  return {
    locations: content.locationList.map((l) => ({
      id: l.id,
      kind: l.kind,
      type: l.type,
      danger: l.danger,
      x: l.x,
      y: l.y,
      icon: l.icon,
      // What opens after entering: the plan with spots or battle maps (the client does not use it yet).
      mode: l.mode,
    })),
    links: content.links,
    items: [...content.items.values()],
    enemies: content.enemies.map((e) => ({ id: e.id, kind: e.kind, icon: e.icon })),
    config: {
      time: b.time,
      hero: {
        baseStat: b.hero.baseStat,
        minStartStat: b.hero.minStartStat,
        freePoints: b.hero.freePoints,
        maxStartStat: b.hero.maxStartStat,
        maxStat: b.hero.maxStat,
        statLevels: b.hero.statLevels,
        levelCap: b.hero.levelCap,
      },
      camp: { hoursOptions: b.camp.hoursOptions },
      combat: { aimBonus: b.combat.aimBonus, defendBonus: b.combat.defendBonus },
    },
  };
}

export type ContentView = ReturnType<typeof buildContentView>;
