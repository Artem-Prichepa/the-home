import { hourOf } from '../clock';
import type { Ctx } from '../events';
import type { Rng } from '../rng';
import type { Kind, Unit } from '../types';
import { activeCampAt, campById, controlOf, isHub, releaseControl, removeUnit } from './common';

/**
 * Strategy pattern: target selection and movement policy of a group depends on its kind.
 * `decide` is called every world step for a group that stands on a location (not on a road).
 */
export interface UnitStrategy {
  decide(unit: Unit, ctx: Ctx, rng: Rng): void;
}

function hubSet(ctx: Ctx): Set<string> {
  return new Set(ctx.graph.hubs);
}

/** Starts moving along the first road of the fastest route. Returns false when there is no way. */
export function moveToward(unit: Unit, target: string, ctx: Ctx, avoidHubs: boolean): boolean {
  if (!unit.at || unit.at === target) return false;
  const path = ctx.graph.path(unit.at, target, avoidHubs ? hubSet(ctx) : new Set());
  if (!path || path.length < 2) return false;
  const next = path[1];
  if (avoidHubs && isHub(ctx.content, next)) return false;
  const speed = ctx.content.balance.world.units.speedMult[unit.kind];
  const total = Math.max(ctx.content.balance.time.stepMinutes, Math.round((ctx.graph.hours(unit.at, next) * 60) / speed));
  releaseControl(ctx, unit);
  unit.edge = { from: unit.at, to: next, elapsed: 0, total };
  unit.at = null;
  return true;
}

/** A group that came home dissolves back into its camp. */
function mergeHome(unit: Unit, ctx: Ctx): boolean {
  const home = campById(ctx.run, unit.homeCampId);
  if (!home || unit.at !== home.locationId) return false;
  home.pop += unit.size;
  removeUnit(ctx, unit);
  return true;
}

function goHome(unit: Unit, ctx: Ctx, avoidHubs: boolean): void {
  const home = campById(ctx.run, unit.homeCampId);
  if (!home) {
    // The home camp is gone: adopt the nearest camp of the same kind, or keep roaming.
    const camps = ctx.run.camps.filter((c) => c.state === 'active' && c.kind === unit.kind);
    const nearest = camps.sort((a, b) => ctx.graph.hops(unit.at ?? '', a.locationId) - ctx.graph.hops(unit.at ?? '', b.locationId))[0];
    unit.homeCampId = nearest ? nearest.id : null;
    unit.state = 'idle';
    return;
  }
  if (mergeHome(unit, ctx)) return;
  if (!moveToward(unit, home.locationId, ctx, avoidHubs)) unit.state = 'idle';
}

function withinHops(ctx: Ctx, from: string, radius: number, allowHubs: boolean): string[] {
  const out: string[] = [];
  for (const [id, hops] of ctx.graph.hopsFrom(from)) {
    if (id === from || hops > radius) continue;
    if (!allowHubs && isHub(ctx.content, id)) continue;
    out.push(id);
  }
  return out.sort();
}

/** Mutants leave the lair to hunt at night within a few roads and are back by dawn. */
class MutantStrategy implements UnitStrategy {
  decide(unit: Unit, ctx: Ctx, rng: Rng): void {
    const cfg = ctx.content.balance.world.units;
    const now = ctx.run.elapsedMinutes;
    const hour = hourOf(now);
    const hunting = hour >= cfg.huntStartHour || hour < cfg.huntEndHour;
    const at = unit.at as string;
    switch (unit.state) {
      case 'idle': {
        if (hunting) {
          const options = withinHops(ctx, at, cfg.huntRadius, false);
          if (!options.length) return;
          unit.target = rng.pick(options);
          unit.state = 'moving';
          if (!moveToward(unit, unit.target, ctx, true)) unit.state = 'idle';
        } else if (unit.homeCampId !== null) {
          unit.state = 'returning';
          goHome(unit, ctx, true);
        }
        return;
      }
      case 'moving': {
        if (!hunting) {
          unit.state = 'returning';
          goHome(unit, ctx, true);
        } else if (at === unit.target) {
          unit.state = 'holding';
          unit.holdSince = now;
          unit.waitUntil = now + rng.int(cfg.huntHoldHours[0], cfg.huntHoldHours[1]) * 60;
        } else if (!unit.target || !moveToward(unit, unit.target, ctx, true)) {
          unit.state = 'returning';
        }
        return;
      }
      case 'holding': {
        if (!hunting || now >= unit.waitUntil) {
          unit.state = 'returning';
          goHome(unit, ctx, true);
        }
        return;
      }
      case 'returning':
        goHome(unit, ctx, true);
    }
  }
}

/** Mercenaries patrol between locations, stop for a few hours and may seize what they hold. */
class MercStrategy implements UnitStrategy {
  private canCapture(unit: Unit, ctx: Ctx): boolean {
    const at = unit.at as string;
    const cfg = ctx.content.balance.world.units;
    if (isHub(ctx.content, at) || controlOf(ctx.run, at) || activeCampAt(ctx.run, at)) return false;
    return ctx.run.control.filter((c) => c.by === 'mercs').length < cfg.maxControlled;
  }

  decide(unit: Unit, ctx: Ctx, rng: Rng): void {
    const cfg = ctx.content.balance.world.units;
    const now = ctx.run.elapsedMinutes;
    const at = unit.at as string;
    switch (unit.state) {
      case 'idle': {
        const options = withinHops(ctx, at, cfg.patrolRadius, false);
        const target = rng.weighted(options, (id) => (controlOf(ctx.run, id) || activeCampAt(ctx.run, id) ? 1 : 2));
        if (!target) return;
        unit.target = target;
        unit.state = 'moving';
        if (!moveToward(unit, target, ctx, true)) unit.state = 'idle';
        return;
      }
      case 'moving': {
        if (at === unit.target) {
          unit.state = 'holding';
          unit.holdSince = now;
          unit.waitUntil = now + rng.int(cfg.holdHours[0], cfg.holdHours[1]) * 60;
          unit.stops += 1;
        } else if (!unit.target || !moveToward(unit, unit.target, ctx, true)) {
          unit.state = 'returning';
        }
        return;
      }
      case 'holding': {
        const mine = ctx.run.control.find((c) => c.unitId === unit.id);
        if (!mine && now - unit.holdSince >= cfg.captureHours * 60 && this.canCapture(unit, ctx)) {
          ctx.run.control.push({ locationId: at, by: 'mercs', unitId: unit.id, since: now });
          unit.waitUntil = now + cfg.occupyHours * 60;
          ctx.emit('LocationControlChanged', { locationId: at, by: 'mercs' });
          return;
        }
        if (now >= unit.waitUntil) {
          releaseControl(ctx, unit);
          unit.state = unit.stops >= cfg.maxStops ? 'returning' : 'idle';
        }
        return;
      }
      case 'returning':
        goHome(unit, ctx, true);
    }
  }
}

/** Allies run caravans between their camps and the hubs. */
class AllyStrategy implements UnitStrategy {
  decide(unit: Unit, ctx: Ctx, rng: Rng): void {
    const cfg = ctx.content.balance.world.units;
    const now = ctx.run.elapsedMinutes;
    const at = unit.at as string;
    switch (unit.state) {
      case 'idle': {
        const stops = new Set<string>(ctx.graph.hubs);
        for (const c of ctx.run.camps) if (c.kind === 'allies' && c.state === 'active') stops.add(c.locationId);
        stops.delete(at);
        const options = [...stops].sort();
        if (!options.length) return;
        unit.target = rng.pick(options);
        unit.state = 'moving';
        if (!moveToward(unit, unit.target, ctx, false)) unit.state = 'idle';
        return;
      }
      case 'moving': {
        if (at === unit.target) {
          unit.state = 'holding';
          unit.holdSince = now;
          unit.waitUntil = now + cfg.caravanHoldHours * 60;
          unit.stops += 1;
        } else if (!unit.target || !moveToward(unit, unit.target, ctx, false)) {
          unit.state = 'returning';
        }
        return;
      }
      case 'holding': {
        if (now >= unit.waitUntil) unit.state = unit.stops >= cfg.caravanStops ? 'returning' : 'idle';
        return;
      }
      case 'returning':
        goHome(unit, ctx, false);
    }
  }
}

export const unitStrategies: Record<Kind, UnitStrategy> = {
  mutants: new MutantStrategy(),
  mercs: new MercStrategy(),
  allies: new AllyStrategy(),
};
