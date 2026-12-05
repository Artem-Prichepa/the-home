import type { Ctx } from '../events';
import { enterLocation, leaveExploration } from '../explore/explore';
import { addCoupons, addItem, countItem, itemDef, removeItem } from '../hero/inventory';
import { artifactSlotsAt, heroSheet } from '../hero/stats';
import { doctorCost } from '../run/prices';
import { changeHp } from '../scenes/effects';
import { pointBehavior } from '../scenes/points';
import { openScene } from '../scenes/scenes';
import { GameError, type ActionState, type Slot } from '../types';
import { effectiveDanger, hostileToPlayer, isHub, isOnCooldown, unitsAt } from '../world/common';
import { inHubSafety, insideZone, zonesOf } from '../world/zones';

/**
 * Command pattern: every lasting player action is an object with the same life cycle.
 * `start` begins it, `tick` moves it forward with game time (the world keeps living meanwhile),
 * `complete` applies the result, `interrupt` stops it early. The serialisable part lives in ActionState,
 * so a command can be stored in `run_actions` and rebuilt on the next request.
 */
export abstract class Command {
  constructor(readonly state: ActionState) {}

  abstract start(ctx: Ctx): void;

  tick(_ctx: Ctx, minutes: number): void {
    this.state.elapsed += minutes;
  }

  abstract complete(ctx: Ctx): void;

  interrupt(ctx: Ctx, reason: string): void {
    ctx.run.action = null;
    ctx.emit('ActionInterrupted', { action: this.state.type, reason });
  }

  protected finish(ctx: Ctx, data: Record<string, unknown> = {}): void {
    ctx.run.action = null;
    ctx.emit('ActionCompleted', { action: this.state.type, ...data });
  }
}

function newState(ctx: Ctx, type: ActionState['type'], duration: number, payload: Record<string, unknown>): ActionState {
  return { type, elapsed: 0, duration: Math.max(1, Math.round(duration)), startedAt: ctx.run.elapsedMinutes, payload };
}

/** Heals over time using an accumulator kept in the payload (HP per hour -> whole points). */
function healOverTime(ctx: Ctx, state: ActionState, hpPerHour: number, minutes: number): void {
  let acc = Number(state.payload.acc ?? 0) + hpPerHour * minutes;
  while (acc >= 60) {
    acc -= 60;
    changeHp(ctx, 1);
  }
  state.payload.acc = acc;
}

// ---------- Travel ----------

export class TravelCommand extends Command {
  /** `route` lists every node from the current location to the destination. */
  static create(ctx: Ctx, route: string[]): TravelCommand {
    if (route.length < 2) throw new GameError('bad_route', {}, 400);
    const total = ctx.graph.hours(route[0], route[1]) * 60;
    return new TravelCommand(newState(ctx, 'travel', total, { route: route.slice(2), from: route[0], to: route[1] }));
  }

  /** Continue from a halt on the road towards either end of the current edge. */
  static resume(ctx: Ctx, to: string): TravelCommand {
    const edge = ctx.run.edge;
    if (!edge) throw new GameError('not_on_road');
    if (to !== edge.from && to !== edge.to) throw new GameError('bad_route', { to }, 400);
    if (to === edge.from) ctx.run.edge = { from: edge.to, to: edge.from, elapsed: edge.total - edge.elapsed, total: edge.total };
    const cur = ctx.run.edge as NonNullable<typeof ctx.run.edge>;
    const state = newState(ctx, 'travel', cur.total, { route: [], from: cur.from, to: cur.to });
    state.elapsed = cur.elapsed;
    return new TravelCommand(state);
  }

  start(ctx: Ctx): void {
    const { run } = ctx;
    if (!run.edge) {
      const from = String(this.state.payload.from);
      const point = run.points[from];
      if (point) pointBehavior(point).leave(point, ctx);
      leaveExploration(run);
      run.edge = { from, to: String(this.state.payload.to), elapsed: 0, total: this.state.duration };
      run.misc.zonesEntered = [];
      run.misc.zonesTriggered = [];
    }
    run.mode = 'travel';
  }

  override tick(ctx: Ctx, minutes: number): void {
    this.state.elapsed += minutes;
    if (ctx.run.edge) ctx.run.edge.elapsed = Math.min(this.state.duration, this.state.elapsed);
  }

  complete(ctx: Ctx): void {
    const { run, content } = ctx;
    const edge = run.edge;
    if (!edge) return this.finish(ctx);
    const at = edge.to;
    run.prevLocationId = edge.from;
    run.locationId = at;
    run.edge = null;
    run.misc.lastArrivalMinute = run.elapsedMinutes;
    if (!run.visited.includes(at)) run.visited.push(at);

    const route = (this.state.payload.route as string[]) ?? [];
    const blocked =
      !isHub(content, at) && unitsAt(run, at).some((u) => hostileToPlayer(u.kind) && !isOnCooldown(run, `unit:${u.id}`));
    if (route.length && !blocked) {
      // Pass through the waypoint and take the next road.
      const next = route[0];
      const total = ctx.graph.hours(at, next) * 60;
      this.state.payload = { route: route.slice(1), from: at, to: next };
      this.state.elapsed = 0;
      this.state.duration = total;
      run.edge = { from: at, to: next, elapsed: 0, total };
      ctx.emit('WaypointReached', { locationId: at });
      return;
    }
    run.mode = 'plan';
    enterMapLocation(ctx);
    this.finish(ctx, { locationId: at });
  }

  override interrupt(ctx: Ctx, reason: string): void {
    const { run } = ctx;
    if (reason === 'return' && run.edge) {
      // Turn around: the same command now leads back to where the edge started.
      const e = run.edge;
      run.edge = { from: e.to, to: e.from, elapsed: e.total - e.elapsed, total: e.total };
      this.state.payload = { route: [], from: e.to, to: e.from };
      this.state.elapsed = run.edge.elapsed;
      this.state.duration = e.total;
      ctx.emit('ActionInterrupted', { action: 'travel', reason });
      return;
    }
    super.interrupt(ctx, reason);
  }
}

/**
 * Entering the location the hero is at (arrival, or opening it from the Zone map): a `map` location starts or
 * continues the exploration of its maps, a `plan` location changes nothing.
 */
export function enterMapLocation(ctx: Ctx): void {
  const { run, content } = ctx;
  const location = content.locations.get(run.locationId);
  const wasExploring = run.exploration?.locationId === run.locationId;
  if (location && enterLocation(run, location, content.exploration) && !wasExploring && run.exploration) {
    ctx.emit('MapEntered', { locationId: location.id, mapId: run.exploration.mapId, entry: location.startEntry });
  }
}

/** Turns the player back along the current road (after a road event or by the player's decision). */
export function retreatOnRoad(ctx: Ctx): void {
  const { run } = ctx;
  if (!run.edge) return;
  if (run.action?.type === 'travel') commandFor(run.action).interrupt(ctx, 'return');
  else if (!run.action) startCommand(ctx, TravelCommand.resume(ctx, run.edge.from));
}

// ---------- Search a spot ----------

export class SearchCommand extends Command {
  static create(ctx: Ctx, spotId: string): SearchCommand {
    const { run, content } = ctx;
    const location = content.locations.get(run.locationId);
    const spot = location?.spots.find((s) => s.id === spotId);
    const point = run.points[run.locationId];
    if (!location || location.kind !== 'point' || !spot || !point) throw new GameError('unknown_spot', { spotId }, 400);
    if (point.spots[spotId]?.searched) throw new GameError('spot_searched', { spotId });
    if (point.state === 'recovering') throw new GameError('point_recovering', { locationId: location.id, refreshAt: point.refreshAt });
    return new SearchCommand(newState(ctx, 'search', spot.searchMinutes ?? 30, { locationId: location.id, spotId }));
  }

  start(ctx: Ctx): void {
    const point = ctx.run.points[String(this.state.payload.locationId)];
    pointBehavior(point).beginSearch(point);
  }

  complete(ctx: Ctx): void {
    const { run, content } = ctx;
    const locationId = String(this.state.payload.locationId);
    const spotId = String(this.state.payload.spotId);
    const point = run.points[locationId];
    const spot = point?.spots[spotId];
    this.finish(ctx, { locationId, spotId });
    if (!point || !spot) return;
    spot.searched = true;
    if (spot.content === 'scenario' && point.scenarioId) {
      const scenario = content.scenarios.get(point.scenarioId);
      if (scenario) openScene(ctx, scenario.start, { context: 'scenario', scenarioId: scenario.id, locationId, spotId, returnMode: 'plan' });
    } else if (content.events.has(spot.content)) {
      openScene(ctx, spot.content, { context: 'spot', locationId, spotId, returnMode: 'plan' });
    }
  }
}

// ---------- Rest in a hub ----------

export class RestCommand extends Command {
  static create(ctx: Ctx): RestCommand {
    const { run, content } = ctx;
    if (!isHub(content, run.locationId)) throw new GameError('not_in_hub');
    const cfg = content.balance.rest;
    const missing = heroSheet(run, content).maxHp - run.hero.hp;
    if (missing <= 0) throw new GameError('already_rested');
    if (run.coupons < cfg.hubFee) throw new GameError('need_coupons', { need: cfg.hubFee });
    return new RestCommand(newState(ctx, 'rest', (missing * 60) / cfg.hubHpPerHour, { acc: 0, fee: cfg.hubFee }));
  }

  start(ctx: Ctx): void {
    addCoupons(ctx.run, -Number(this.state.payload.fee ?? 0));
  }

  override tick(ctx: Ctx, minutes: number): void {
    this.state.elapsed += minutes;
    healOverTime(ctx, this.state, ctx.content.balance.rest.hubHpPerHour, minutes);
    // Fully rested: stop early.
    if (ctx.run.hero.hp >= heroSheet(ctx.run, ctx.content).maxHp) this.state.elapsed = this.state.duration;
  }

  complete(ctx: Ctx): void {
    this.finish(ctx);
  }
}

// ---------- Field camp ----------

export interface CampCost {
  food: number;
  kits: number;
}

export function campCost(ctx: Ctx, danger: number): CampCost {
  const cfg = ctx.content.balance.camp;
  return { food: cfg.cost.food + (danger >= cfg.extraFoodFromDanger ? 1 : 0), kits: cfg.cost.kits };
}

/** Why a camp cannot be made here and now (null when it can). */
export function campBlocked(ctx: Ctx): string | null {
  const { run, content } = ctx;
  if (run.action) return 'action_in_progress';
  if (run.edge) {
    const p = ctx.graph.edgePoint(run.edge);
    if (inHubSafety(p, ctx.graph, content.balance)) return null;
    const hostile = zonesOf(run, content, ctx.graph).some((z) => hostileToPlayer(z.kind) && insideZone(p, z));
    return hostile ? 'hostile_zone' : null;
  }
  return isHub(content, run.locationId) ? 'in_hub' : null;
}

export class CampCommand extends Command {
  static create(ctx: Ctx, hours: number): CampCommand {
    const { run, content } = ctx;
    const cfg = content.balance.camp;
    if (!cfg.hoursOptions.includes(hours)) throw new GameError('bad_camp_hours', { hours }, 400);
    const blocked = campBlocked(ctx);
    if (blocked) throw new GameError('camp_unavailable', { reason: blocked });
    const onRoad = run.edge !== null;
    const danger = onRoad ? cfg.roadDanger : effectiveDanger(run, content, run.locationId);
    const cost = campCost(ctx, danger);
    if (run.food < cost.food) throw new GameError('need_food', { need: cost.food });
    if (countItem(run, 'camp_kit') < cost.kits) throw new GameError('need_camp_kit', { need: cost.kits });
    const location = content.locations.get(run.locationId);
    const cover = onRoad ? 0 : Math.max(0, ...(location?.spots ?? []).map((s) => s.cover ?? 0));
    return new CampCommand(newState(ctx, 'camp', hours * 60, { hours, danger, cover, onRoad, acc: 0, food: cost.food, kits: cost.kits }));
  }

  start(ctx: Ctx): void {
    const { run } = ctx;
    run.food -= Number(this.state.payload.food ?? 0);
    const kits = Number(this.state.payload.kits ?? 0);
    if (kits > 0) removeItem(run, 'camp_kit', kits);
    ctx.emit('CampMade', { hours: this.state.payload.hours, onRoad: this.state.payload.onRoad, locationId: run.edge ? null : run.locationId });
  }

  override tick(ctx: Ctx, minutes: number): void {
    this.state.elapsed += minutes;
    healOverTime(ctx, this.state, ctx.content.balance.camp.hpPerHour, minutes);
  }

  complete(ctx: Ctx): void {
    ctx.emit('CampBroken', { reason: 'done' });
    this.finish(ctx);
  }

  override interrupt(ctx: Ctx, reason: string): void {
    ctx.emit('CampBroken', { reason });
    super.interrupt(ctx, reason);
  }
}

// ---------- Doctor ----------

export class HealCommand extends Command {
  static create(ctx: Ctx): HealCommand {
    const { run, content } = ctx;
    if (!isHub(content, run.locationId)) throw new GameError('not_in_hub');
    const cost = doctorCost(run, content);
    if (cost <= 0) throw new GameError('already_healthy');
    if (run.coupons < cost) throw new GameError('need_coupons', { need: cost });
    return new HealCommand(newState(ctx, 'heal', content.balance.actions.healMinutes, { cost }));
  }

  start(): void {
    // Payment is taken when the treatment is finished: cancelling costs nothing.
  }

  complete(ctx: Ctx): void {
    const { run, content } = ctx;
    const cost = Math.min(run.coupons, Number(this.state.payload.cost ?? 0));
    const deltas = {};
    addCoupons(run, -cost, deltas);
    changeHp(ctx, heroSheet(run, content).maxHp, deltas);
    run.lastOutcome = { context: 'npc', textKey: 'npc.doctor.done', roll: null, deltas };
    this.finish(ctx);
  }
}

// ---------- Trade ----------

/** The deals themselves are instant; this command is the time the haggling took. */
export class TradeCommand extends Command {
  static create(ctx: Ctx): TradeCommand {
    return new TradeCommand(newState(ctx, 'trade', ctx.content.balance.actions.tradeMinutes, {}));
  }

  start(): void {
    // Nothing to prepare.
  }

  complete(ctx: Ctx): void {
    this.finish(ctx);
  }
}

// ---------- Equip ----------

const SLOT_TYPE: Record<Slot, string> = {
  weapon: 'weapon',
  armor: 'armor',
  artifact1: 'artifact',
  artifact2: 'artifact',
  artifact3: 'artifact',
};

export class EquipCommand extends Command {
  /** `itemId = null` takes the item off. */
  static create(ctx: Ctx, slot: Slot, itemId: string | null): EquipCommand {
    const { run, content } = ctx;
    if (!(slot in SLOT_TYPE)) throw new GameError('bad_slot', { slot }, 400);
    if (slot.startsWith('artifact')) {
      const index = Number(slot.slice(8));
      if (index > artifactSlotsAt(run.hero.level, content)) throw new GameError('slot_locked', { slot });
    }
    if (itemId === null) {
      if (!run.equipment[slot]) throw new GameError('slot_empty', { slot });
    } else {
      const def = itemDef(content, itemId);
      if (def.type !== SLOT_TYPE[slot]) throw new GameError('wrong_slot', { slot, itemId });
      if (countItem(run, itemId) < 1) throw new GameError('not_enough_items', { id: itemId });
    }
    return new EquipCommand(newState(ctx, 'equip', content.balance.actions.equipMinutes, { slot, itemId }));
  }

  start(): void {
    // The swap happens when the action completes.
  }

  complete(ctx: Ctx): void {
    const { run, content } = ctx;
    const slot = this.state.payload.slot as Slot;
    const itemId = (this.state.payload.itemId as string | null) ?? null;
    if (itemId === null || countItem(run, itemId) >= 1) {
      const current = run.equipment[slot];
      if (itemId) removeItem(run, itemId, 1);
      if (current) addItem(run, content, current, 1);
      run.equipment[slot] = itemId;
      const max = heroSheet(run, content).maxHp;
      if (run.hero.hp > max) run.hero.hp = max;
    }
    this.finish(ctx, { slot, itemId });
  }
}

// ---------- Registry ----------

const REGISTRY: Record<ActionState['type'], new (state: ActionState) => Command> = {
  travel: TravelCommand,
  search: SearchCommand,
  rest: RestCommand,
  camp: CampCommand,
  heal: HealCommand,
  trade: TradeCommand,
  equip: EquipCommand,
};

/** Rebuilds the command object for a stored action. */
export function commandFor(state: ActionState): Command {
  return new REGISTRY[state.type](state);
}

/** A new action may start only when there is no current one. */
export function startCommand(ctx: Ctx, command: Command): void {
  if (ctx.run.action) throw new GameError('action_in_progress', { action: ctx.run.action.type });
  ctx.run.action = command.state;
  command.start(ctx);
}

/** Moves the current action forward; completes it when its time is up. */
export function tickAction(ctx: Ctx, minutes: number): void {
  const state = ctx.run.action;
  if (!state) return;
  const command = commandFor(state);
  command.tick(ctx, minutes);
  if (ctx.run.action === state && state.elapsed >= state.duration) command.complete(ctx);
}

export function interruptAction(ctx: Ctx, reason: string): void {
  if (ctx.run.action) commandFor(ctx.run.action).interrupt(ctx, reason);
}
