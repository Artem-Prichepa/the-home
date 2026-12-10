import type { Ctx } from '../events';
import type { Rng } from '../rng';
import { GameError, type Content, type EventContext, type EventDef, type Kind, type PointState, type RunState, type SpotState } from '../types';
import { isLegacy, worldRng } from '../worldSeed';

/**
 * Factory: builds the content of a point for one refresh cycle. One spot hides the main scenario,
 * the others get small generic events (stash, trap, lurker, nothing) weighted by the danger of the place.
 */
export class ScenarioFactory {
  constructor(private readonly content: Content) {}

  /** Picks an event of the given context (road, friendly) for a kind, weighted by time of day. */
  pickEvent(context: EventContext, kind: Kind, night: boolean, rng: Rng): EventDef | null {
    const pool = [...this.content.events.values()].filter((e) => e.context === context && e.kind === kind);
    return rng.weighted(pool, (e) => (night ? e.weightNight : e.weightDay));
  }

  roll(locationId: string, rng: Rng, now: number, previousScenarioId: string | null): PointState {
    const { content } = this;
    const location = content.locations.get(locationId);
    if (!location) throw new Error(`Unknown location ${locationId}`);
    const cfg = content.balance.points;

    const scenarios = [...content.scenarios.values()].filter((s) => s.location === locationId);
    const fresh = scenarios.filter((s) => s.id !== previousScenarioId);
    const scenario = scenarios.length ? rng.pick(fresh.length ? fresh : scenarios) : null;

    const generic = [...content.events.values()].filter((e) => e.context === 'spot');
    const weights: Record<string, number> = { ...cfg.spotWeights };
    weights.lurker = (weights.lurker ?? 0) + cfg.lurkerPerDanger * location.danger;
    const categories = Object.keys(weights).sort();

    const mainSpot = scenario ? rng.pick(location.spots).id : null;
    const spots: Record<string, SpotState> = {};
    for (const spot of location.spots) {
      let contentId: string;
      let trueRisk: 0 | 1 | 2;
      if (spot.id === mainSpot && scenario) {
        contentId = 'scenario';
        trueRisk = scenario.level >= 4 || location.danger >= 3 ? 2 : 1;
      } else {
        const category = rng.weighted(categories, (c) => weights[c]) ?? 'empty';
        const pool = generic.filter((e) => e.category === category);
        contentId = pool.length ? rng.pick(pool).id : generic[0].id;
        trueRisk = category === 'lurker' ? 2 : category === 'trap' ? 1 : 0;
      }
      // The hint is approximate: sometimes it is off by one step.
      let hint: number = trueRisk;
      if (rng.chance(cfg.hintNoise)) hint += rng.chance(0.5) ? 1 : -1;
      spots[spot.id] = { content: contentId, hint: Math.max(0, Math.min(2, hint)) as 0 | 1 | 2, searched: false };
    }
    return {
      locationId,
      state: 'fresh',
      scenarioId: scenario ? scenario.id : null,
      refreshAt: now + cfg.refreshHours * 60,
      cleared: false,
      spots,
    };
  }
}

/**
 * State pattern for a point: fresh -> in_progress -> recovering -> fresh.
 * Each state answers the same questions differently.
 */
interface PointBehavior {
  /** The player starts searching a spot. */
  beginSearch(point: PointState): void;
  /** The player leaves the location. */
  leave(point: PointState, ctx: Ctx): void;
  /** Time passes; `rng` is used when the point has to be rolled again. */
  tick(point: PointState, ctx: Ctx, rng: Rng): void;
}

function startRecovery(point: PointState, ctx: Ctx, cleared: boolean): void {
  point.state = 'recovering';
  point.cleared = cleared;
  point.refreshAt = ctx.run.elapsedMinutes + ctx.content.balance.points.clearedRefreshHours * 60;
}

/**
 * The stream a point is rolled from. In the shared world: f(worldSeed, 'point', point, refresh cycle, the scenario it
 * had), the cycle being the absolute time / refreshHours, so every player who sees the point rolled in that cycle
 * after the same scenario finds the same content. Legacy runs: the run's world step stream, as before.
 */
export function pointRng(run: RunState, content: Content, locationId: string, now: number, previousScenarioId: string | null, legacy?: Rng): Rng {
  if (legacy && isLegacy(run)) return legacy;
  const cycle = Math.floor(now / (content.balance.points.refreshHours * 60));
  return worldRng(run, 'point', locationId, cycle, previousScenarioId ?? '-');
}

function reroll(point: PointState, ctx: Ctx, rng: Rng): void {
  const { run, content } = ctx;
  const stream = pointRng(run, content, point.locationId, run.elapsedMinutes, point.scenarioId, rng);
  const next = new ScenarioFactory(content).roll(point.locationId, stream, run.elapsedMinutes, point.scenarioId);
  ctx.run.points[point.locationId] = next;
  ctx.emit('ScenarioRefreshed', { locationId: point.locationId });
}

const behaviors: Record<PointState['state'], PointBehavior> = {
  fresh: {
    beginSearch(point) {
      point.state = 'in_progress';
    },
    leave: () => undefined,
    tick(point, ctx, rng) {
      // Untouched for a whole cycle: something else moves in.
      if (ctx.run.elapsedMinutes >= point.refreshAt && ctx.run.locationId !== point.locationId) reroll(point, ctx, rng);
    },
  },
  in_progress: {
    beginSearch: () => undefined,
    leave(point, ctx) {
      // Walking away from a started point: cooldown without the clear bonus.
      startRecovery(point, ctx, false);
    },
    tick: () => undefined,
  },
  recovering: {
    beginSearch(point) {
      throw new GameError('point_recovering', { locationId: point.locationId, refreshAt: point.refreshAt });
    },
    leave: () => undefined,
    tick(point, ctx, rng) {
      if (ctx.run.elapsedMinutes >= point.refreshAt) reroll(point, ctx, rng);
    },
  },
};

export const pointBehavior = (point: PointState): PointBehavior => behaviors[point.state];

/** Full completion of the scenario: the point is cleared and goes on cooldown. */
export function markCleared(point: PointState, ctx: Ctx): void {
  startRecovery(point, ctx, true);
}

/** Abandoning the scenario (walking away or fleeing): cooldown, no clear. */
export function markAbandoned(point: PointState, ctx: Ctx): void {
  if (point.state !== 'recovering') startRecovery(point, ctx, false);
}

export function tickPoints(ctx: Ctx, rng: Rng): void {
  for (const id of Object.keys(ctx.run.points).sort()) {
    const point = ctx.run.points[id];
    pointBehavior(point).tick(point, ctx, rng);
  }
}
