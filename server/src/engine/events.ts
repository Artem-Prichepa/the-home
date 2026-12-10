import { graphOf, type Graph } from './graph';
import type { Content, DomainEvent, RunState } from './types';
import { visibleLocations } from './world/visibility';

export type Listener = (event: DomainEvent) => void;

/**
 * Observer pattern: the engine publishes domain events and knows nothing about who listens.
 * Subscribers (journal, API response, rating counters, clock reactions) are attached per operation.
 */
export class EventBus {
  private readonly listeners = new Map<string, Listener[]>();

  /** Subscribe to one event type or to '*' for all. Returns an unsubscribe function. */
  subscribe(type: string, listener: Listener): () => void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
    return () => {
      const cur = this.listeners.get(type) ?? [];
      this.listeners.set(
        type,
        cur.filter((l) => l !== listener),
      );
    };
  }

  publish(event: DomainEvent): void {
    for (const l of [...(this.listeners.get(event.type) ?? [])]) l(event);
    for (const l of [...(this.listeners.get('*') ?? [])]) l(event);
  }
}

/** Everything an engine operation needs: the mutable run, static content and the bus. */
export interface Ctx {
  run: RunState;
  content: Content;
  graph: Graph;
  bus: EventBus;
  /** Events of this operation that the player is allowed to see (returned to the client). */
  collected: DomainEvent[];
  emit(type: string, data?: Record<string, unknown>): void;
}

/** World events tied to a place: hidden when the place is under the fog of war. */
const LOCAL_WORLD_EVENTS = new Set([
  'UnitSpawned',
  'UnitArrived',
  'SkirmishResolved',
  'CampCollapsed',
  'CampFounded',
  'LocationControlChanged',
  'ScenarioRefreshed',
]);

/** Events that are useful for logic and toasts but would only clutter the journal. */
const JOURNAL_SKIP = new Set(['CouponsEarned', 'UnitArrived', 'UnitSpawned', 'ScenarioRefreshed', 'ClockChanged', 'MapEntered', 'ExplorationLeft', 'ObjectToggled', 'ContainerSearched', 'ItemsTaken', 'LockAttempted', 'ExplorationCombatStarted', 'ExplorationCombatEnded']);

function isVisible(ctx: Ctx, e: DomainEvent): boolean {
  if (!LOCAL_WORLD_EVENTS.has(e.type)) return true;
  const locationId = e.data.locationId;
  if (typeof locationId !== 'string') return true;
  if (e.type === 'ScenarioRefreshed') return ctx.run.visited.includes(locationId);
  return visibleLocations(ctx.run, ctx.content, ctx.graph).has(locationId);
}

/** Rating counters live here: the engine only announces kills, clears and earnings. */
function attachCounters(ctx: Ctx): void {
  ctx.bus.subscribe('EnemyKilled', () => {
    ctx.run.kills += 1;
  });
  ctx.bus.subscribe('PointCleared', (e) => {
    ctx.run.clears += 1;
    ctx.run.clearScore += Number(e.data.danger ?? 1);
  });
  ctx.bus.subscribe('CouponsEarned', (e) => {
    ctx.run.couponsEarnedTotal += Number(e.data.amount ?? 0);
  });
}

/** Auto-slow / auto-pause when a hostile group gets within one road of the player. */
function attachClockReactions(ctx: Ctx): void {
  ctx.bus.subscribe('ThreatNear', () => {
    const cfg = ctx.content.balance.autoPause;
    if (cfg.threat && !ctx.run.paused) {
      ctx.run.paused = true;
      ctx.emit('ClockChanged', { reason: 'threat', paused: true });
    } else if (cfg.autoSlowOnThreat && ctx.run.speed > 1) {
      ctx.run.speed = 1;
      ctx.emit('ClockChanged', { reason: 'threat', speed: 1 });
    }
  });
}

function attachJournal(ctx: Ctx): void {
  ctx.bus.subscribe('*', (e) => {
    if (!isVisible(ctx, e)) return;
    ctx.collected.push(e);
    if (JOURNAL_SKIP.has(e.type)) return;
    ctx.run.journal.push(e);
    const keep = ctx.content.balance.journal.keep;
    if (ctx.run.journal.length > keep) ctx.run.journal.splice(0, ctx.run.journal.length - keep);
  });
}

export function createCtx(run: RunState, content: Content): Ctx {
  const bus = new EventBus();
  const ctx: Ctx = {
    run,
    content,
    graph: graphOf(content),
    bus,
    collected: [],
    emit(type, data = {}) {
      bus.publish({ type, minute: run.elapsedMinutes, data });
    },
  };
  attachCounters(ctx);
  attachClockReactions(ctx);
  attachJournal(ctx);
  return ctx;
}
