import { hourOf, isNight } from '../clock';
import type { Ctx } from '../events';
import type { Rng } from '../rng';
import type { Kind, Unit } from '../types';
import { campCap, growthStrategies } from './campStrategies';
import { activeCampAt, areHostile, damageUnit, HOSTILE_PAIRS, pruneCooldowns, releaseControl, unitsAt } from './common';
import { pickCampLocation } from './placement';
import { resolveSkirmish, type Force } from './skirmish';
import { unitStrategies } from './unitStrategies';

/** Runs once per game hour: camps grow, send out groups, collapsed camps are re-founded, strays thin out. */
function hourly(ctx: Ctx, rng: Rng): void {
  const { run, content } = ctx;
  const cfg = content.balance.world.camps;
  const unitsCfg = content.balance.world.units;
  const now = run.elapsedMinutes;
  const night = isNight(now, content.balance);
  const hour = hourOf(now);
  const hunting = hour >= unitsCfg.huntStartHour || hour < unitsCfg.huntEndHour;

  for (const camp of run.camps) {
    if (camp.state === 'vacant') {
      if (now < camp.vacantUntil) continue;
      const locationId = pickCampLocation(run.camps, content, ctx.graph, rng, camp.kind);
      if (!locationId) continue;
      camp.locationId = locationId;
      camp.pop = cfg.foundPop;
      camp.state = 'active';
      camp.spawnReadyAt = now + cfg.spawn.cooldownHours * 60;
      ctx.emit('CampFounded', { campId: camp.id, kind: camp.kind, locationId });
      continue;
    }
    const danger = content.locations.get(camp.locationId)?.danger ?? 1;
    const cap = campCap(camp.kind, danger, content.balance);
    camp.pop = Math.min(cap, camp.pop + growthStrategies[camp.kind].grow({ camp, night, cap, rng, balance: content.balance }));

    const ownUnits = run.units.filter((u) => u.homeCampId === camp.id).length;
    const ready = camp.pop >= cfg.spawn.threshold[camp.kind] && now >= camp.spawnReadyAt && ownUnits < cfg.spawn.maxUnitsPerCamp;
    if (ready && (camp.kind !== 'mutants' || hunting)) {
      const size = Math.max(2, Math.floor(camp.pop * cfg.spawn.share));
      camp.pop -= size;
      camp.spawnReadyAt = now + cfg.spawn.cooldownHours * 60;
      const unit: Unit = {
        id: run.misc.nextId++,
        kind: camp.kind,
        size,
        homeCampId: camp.id,
        at: camp.locationId,
        edge: null,
        state: 'idle',
        target: null,
        waitUntil: 0,
        holdSince: now,
        stops: 0,
        bornAt: now,
      };
      run.units.push(unit);
      ctx.emit('UnitSpawned', { unitId: unit.id, kind: unit.kind, locationId: camp.locationId, size });
    }
  }

  // Groups without a home slowly fall apart.
  const period = unitsCfg.attritionHours * 60;
  for (const unit of [...run.units]) {
    if (unit.homeCampId !== null) continue;
    const age = now - unit.bornAt;
    if (age > 0 && age % period === 0) damageUnit(ctx, unit, 1);
  }
}

function moveUnits(ctx: Ctx, stepMinutes: number): void {
  const { run } = ctx;
  for (const unit of run.units) {
    if (!unit.edge) continue;
    unit.edge.elapsed += stepMinutes;
    if (unit.edge.elapsed < unit.edge.total) continue;
    unit.at = unit.edge.to;
    unit.edge = null;
    const near = !run.edge && (unit.at === run.locationId || ctx.graph.isAdjacent(unit.at, run.locationId));
    // here: arrived on the player's own location (the standoff announces that itself).
    const here = !run.edge && unit.at === run.locationId;
    ctx.emit('UnitArrived', { unitId: unit.id, kind: unit.kind, locationId: unit.at, size: unit.size, near, here });
  }
}

function decideUnits(ctx: Ctx, rng: Rng): void {
  for (const unit of [...ctx.run.units].sort((a, b) => a.id - b.id)) {
    if (!unit.at || !ctx.run.units.includes(unit)) continue;
    unitStrategies[unit.kind].decide(unit, ctx, rng);
  }
}

/** Hostile forces that share a location fight every step (groups on roads do not interact). */
function skirmishes(ctx: Ctx, rng: Rng): void {
  const { run, content } = ctx;
  const cfg = content.balance.world.units;
  const locations = [...new Set(run.units.map((u) => u.at).filter((x): x is string => x !== null))].sort();
  for (const locationId of locations) {
    const camp = activeCampAt(run, locationId);
    const force = (kind: Kind): Force => ({
      kind,
      units: unitsAt(run, locationId)
        .filter((u) => u.kind === kind)
        .reduce((n, u) => n + u.size, 0),
      garrison: camp && camp.kind === kind ? camp.pop : 0,
    });
    for (const [ka, kb] of HOSTILE_PAIRS) {
      if (!areHostile(ka, kb)) continue;
      const a = force(ka);
      const b = force(kb);
      if (a.units + a.garrison <= 0 || b.units + b.garrison <= 0) continue;
      if (a.units <= 0 && b.units <= 0) continue;
      const result = resolveSkirmish(a, b, rng, content.balance);
      let destroyed = false;
      let retreated = false;
      const applyLoss = (kind: Kind, loss: number): void => {
        if (loss <= 0) return;
        const unit = unitsAt(run, locationId)
          .filter((u) => u.kind === kind)
          .sort((x, y) => y.size - x.size || x.id - y.id)[0];
        if (unit) {
          if (damageUnit(ctx, unit, loss)) destroyed = true;
          else if (unit.size <= cfg.retreatSize && unit.homeCampId !== null && unit.state !== 'returning') {
            releaseControl(ctx, unit);
            unit.state = 'returning';
            retreated = true;
          }
        } else if (camp && camp.kind === kind) {
          camp.pop = Math.max(0, camp.pop - loss);
        }
      };
      applyLoss(result.loser, result.loserLoss);
      applyLoss(result.winner, result.winnerLoss);
      if (destroyed || retreated) {
        ctx.emit('SkirmishResolved', { locationId, winner: result.winner, loser: result.loser, destroyed });
      }
    }
  }
}

function collapseCamps(ctx: Ctx): void {
  const { run, content } = ctx;
  const cfg = content.balance.world.camps;
  for (const camp of run.camps) {
    if (camp.state !== 'active' || camp.pop > cfg.collapsePop) continue;
    camp.state = 'vacant';
    camp.vacantUntil = run.elapsedMinutes + cfg.vacantHours * 60;
    camp.pop = 0;
    for (const unit of run.units) if (unit.homeCampId === camp.id) unit.homeCampId = null;
    ctx.emit('CampCollapsed', { campId: camp.id, kind: camp.kind, locationId: camp.locationId });
  }
}

function validateControl(ctx: Ctx): void {
  const { run } = ctx;
  const stale = run.control.filter((c) => !run.units.some((u) => u.id === c.unitId && u.at === c.locationId));
  if (!stale.length) return;
  run.control = run.control.filter((c) => !stale.includes(c));
  for (const c of stale) ctx.emit('LocationControlChanged', { locationId: c.locationId, by: null, previous: c.by });
}

/**
 * One world substep (every `stepMinutes` of game time, always on the same grid):
 * camps, groups, skirmishes, control. Does not look at the player at all.
 */
export function worldStep(ctx: Ctx, rng: Rng): void {
  const now = ctx.run.elapsedMinutes;
  if (now % 60 === 0) hourly(ctx, rng);
  moveUnits(ctx, ctx.content.balance.time.stepMinutes);
  decideUnits(ctx, rng);
  skirmishes(ctx, rng);
  collapseCamps(ctx);
  validateControl(ctx);
  pruneCooldowns(ctx.run);
}
