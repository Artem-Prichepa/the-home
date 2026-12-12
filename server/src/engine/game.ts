import { advanceCore } from './advance';
import { advanceUntil, type AdvanceUntilMode, type AdvanceUntilOutcome } from './advanceUntil';
import { clockStateOf, isNight, setSpeed } from './clock';
import type { DevCommand } from './dev/devCommands';
import { createCtx, type Ctx } from './events';
import type { LockMethod } from '../battlemap/core';
import { searchContainer, takeItems, type SearchResult, type TakeResult } from './explore/containers';
import { tickEnemies } from './explore/ai';
import { explorationBattle, startCombatFromExploration } from './explore/combat';
import { enemiesOn } from './explore/enemies';
import { activeExploration, currentExploration, stillExploring, toggleObject, usePortal, visibleNow } from './explore/explore';
import { unlock, type LockTarget, type UnlockResult } from './explore/locks';
import { moveTo, type MoveResult, type SpendTime } from './explore/move';
import { answerStandoff, hasStandoff, type StandoffResult } from './explore/standoff';
import type { SearchDepth } from './explore/state';
import { cellSet } from './explore/vision';
import { graphOf } from './graph';
import { addItem } from './hero/inventory';
import { applyLevelUp, classAllocation, spendStatPoint, validateStartStats } from './hero/leveling';
import { chooseSpecialization } from './hero/specializations';
import { heroSheet } from './hero/stats';
import { deriveRng, nextRng, type Rng } from './rng';
import { die, syncAutoPause } from './run/lifecycle';
import type { NpcParams } from './run/npc';
import { modeStateFor, type BattleParams, type PlayerOps } from './run/states';
import { pointRng, ScenarioFactory } from './scenes/points';
import { CUSTOM_CLASS, GameError, type ClassDef, type Content, type DomainEvent, type RunState, type Slot, type Stat } from './types';
import { placeInitialCamps } from './world/placement';
import { isLegacy, LEGACY_SEASON, worldRng, type WorldConfig } from './worldSeed';

/**
 * The class's own gear on top of the common start: its weapon in hand (the common weapon goes into the bag, to be
 * taken up from Hero → Gear), its armour instead of the common one, and its extra chits.
 */
function applyClassGear(run: RunState, content: Content, classDef: ClassDef | null): void {
  if (!classDef) return;
  if (classDef.startWeapon && classDef.startWeapon !== run.equipment.weapon) {
    if (run.equipment.weapon) addItem(run, content, run.equipment.weapon, 1);
    run.equipment.weapon = classDef.startWeapon;
  }
  if (classDef.startArmor) run.equipment.armor = classDef.startArmor;
  run.coupons += classDef.bonusCoupons ?? 0;
}

export interface OpResult {
  run: RunState;
  events: DomainEvent[];
}

export interface AdvanceResult extends OpResult {
  /** Game minutes that actually passed (less than requested when something paused the clock). */
  applied: number;
}

export type AdvanceUntilResult = OpResult & AdvanceUntilOutcome;

/**
 * Facade of the engine. Every method is a pure function of (state, input): it works on a copy of the
 * state and returns the new state plus the domain events the player may see. No I/O, no clocks,
 * no Math.random: time and randomness come from the state itself.
 */
export class GameEngine {
  constructor(readonly content: Content) {}

  /**
   * Builds a brand new run (id 0 until a repository stores it). Without a class (or with `custom`) the characteristics
   * come from the player's own allocation; a class fills the same allocation from its preset (so the same start rules
   * hold) and adds its start items on top of the common ones. A class and an own allocation together are refused.
   * `world`: the shared world of the season (engine/worldSeed); without it the run is `legacy`, every random stream
   * from its own seed, as before the shared world.
   */
  createRun(userId: number, seed: number, alloc?: Partial<Record<Stat, number>>, classId?: string, world?: WorldConfig): RunState {
    const { content } = this;
    const b = content.balance;
    const classDef = classId === undefined || classId === CUSTOM_CLASS ? null : content.classes?.find((c) => c.id === classId);
    if (classDef === undefined) throw new GameError('unknown_class', { classId }, 400);
    if (classDef && alloc && Object.values(alloc).some((v) => v !== 0)) throw new GameError('stats_with_class', { classId }, 400);
    const stats = validateStartStats(classDef ? classAllocation(classDef, content) : alloc, content);
    const start = b.time.startHour * 60;
    const run: RunState = {
      id: 0,
      userId,
      status: 'active',
      mode: 'plan',
      elapsedMinutes: start,
      paused: true,
      speed: 1,
      autoPause: null,
      rngSeed: seed >>> 0,
      worldSeed: world ? world.seed : seed >>> 0,
      season: world ? world.season : LEGACY_SEASON,
      tickCounter: 0,
      hero: { stats, level: 1, xp: 0, hp: 1, pendingLevelUps: 0, statPoints: 0, specializations: [] },
      food: b.start.food,
      coupons: b.start.coupons,
      couponsEarnedTotal: 0,
      kills: 0,
      clears: 0,
      clearScore: 0,
      locationId: b.start.hubId,
      prevLocationId: null,
      edge: null,
      inventory: {},
      equipment: { weapon: b.start.weapon, armor: b.start.armor, artifact1: null, artifact2: null, artifact3: null },
      action: null,
      scene: null,
      combat: null,
      encounter: null,
      lastOutcome: null,
      modal: null,
      points: {},
      camps: [],
      units: [],
      control: [],
      cooldowns: [],
      journal: [],
      visited: [b.start.hubId],
      deathCause: null,
      exploration: null,
      mapStates: {},
      misc: {
        nextId: 1,
        hungerAcc: 0,
        starveAcc: 0,
        regenAcc: 0,
        tradeDirty: false,
        zonesEntered: [],
        zonesTriggered: [],
        threats: [],
        scouted: [],
        lastNight: isNight(start, b),
        hungerWarned: false,
        classId: classDef?.id ?? CUSTOM_CLASS,
      },
    };
    for (const [id, qty] of Object.entries(b.start.items)) addItem(run, content, id, qty);
    for (const item of classDef?.startItems ?? []) addItem(run, content, item.id, item.qty);
    applyClassGear(run, content, classDef);
    run.hero.hp = heroSheet(run, content).maxHp;

    // World setup uses its own stream so it never collides with gameplay rolls: the shared world's in a season,
    // the run's own in a legacy run.
    const legacy = isLegacy(run);
    const rng = legacy ? deriveRng(run.rngSeed ^ 0x5eed, 0) : worldRng(run, 'setup');
    placeInitialCamps(run, content, graphOf(content), rng);
    const factory = new ScenarioFactory(content);
    for (const l of content.locationList) {
      if (l.kind === 'point') run.points[l.id] = factory.roll(l.id, legacy ? rng : pointRng(run, content, l.id, start, null), start, null);
    }
    return run;
  }

  /** Runs one operation on a copy of the state. */
  private op(state: RunState, fn: (ctx: Ctx, rng: () => Rng) => void, allowDead = false): OpResult {
    const run = structuredClone(state);
    if (run.status !== 'active' && !allowDead) throw new GameError('run_over');
    const ctx = createCtx(run, this.content);
    let rng: Rng | null = null;
    fn(ctx, () => (rng ??= nextRng(run)));
    syncAutoPause(run, this.content);
    return { run, events: ctx.collected };
  }

  /** Player operation routed through the State of the current mode. */
  private play(state: RunState, fn: (ops: PlayerOps) => void): OpResult {
    return this.op(state, (ctx, rng) => {
      if (ctx.run.hero.pendingLevelUps > 0) throw new GameError('level_up_pending');
      ctx.run.lastOutcome = null;
      fn(modeStateFor(ctx, rng));
    });
  }

  advance(state: RunState, minutes: number): AdvanceResult {
    const max = this.content.balance.time.maxAdvanceMinutes;
    if (!Number.isInteger(minutes) || minutes < 1) throw new GameError('bad_minutes', {}, 400);
    let applied = 0;
    const result = this.op(state, (ctx) => {
      syncAutoPause(ctx.run, this.content);
      clockStateOf(ctx.run).assertCanAdvance(ctx.run);
      applied = advanceCore(ctx, Math.min(minutes, max));
    });
    return { ...result, applied };
  }

  /**
   * Fast-forward to an event (engine/advanceUntil): until the travel arrives, until something needs attention, or
   * until morning; at most `time.maxAdvanceMinutes` per call. Works on a manually paused clock (and keeps the pause);
   * a blocked clock (fight, scene, level-up...) refuses with clock_blocked, no travel with no_travel.
   */
  advanceUntil(state: RunState, mode: AdvanceUntilMode): AdvanceUntilResult {
    let outcome: AdvanceUntilOutcome | null = null;
    const result = this.op(state, (ctx) => {
      syncAutoPause(ctx.run, this.content);
      if (ctx.run.autoPause) throw new GameError('clock_blocked', { reason: ctx.run.autoPause });
      outcome = advanceUntil(ctx, mode);
    });
    return { ...result, ...outcome! };
  }

  setClock(state: RunState, input: { paused?: boolean; speed?: number }): OpResult {
    return this.op(state, (ctx) => {
      const { run } = ctx;
      if (input.speed !== undefined) setSpeed(run, input.speed, this.content.balance);
      if (input.paused !== undefined) {
        syncAutoPause(run, this.content);
        clockStateOf(run).setPaused(run, input.paused);
      }
    });
  }

  travel(state: RunState, to: string): OpResult {
    return this.play(state, (ops) => ops.travel(to));
  }

  cancelAction(state: RunState, how: 'stop' | 'return' | 'cancel' = 'cancel'): OpResult {
    return this.play(state, (ops) => ops.cancelAction(how));
  }

  enterPlan(state: RunState): OpResult {
    return this.play(state, (ops) => ops.enterPlan());
  }

  leavePlan(state: RunState): OpResult {
    return this.play(state, (ops) => ops.leavePlan());
  }

  searchSpot(state: RunState, spotId: string): OpResult {
    return this.play(state, (ops) => ops.searchSpot(spotId));
  }

  choice(state: RunState, choiceId: string): OpResult {
    return this.play(state, (ops) => ops.choice(choiceId));
  }

  /**
   * A combat action. In a fight that started in exploration (a grid battle on the map) the action is a grid battle
   * command: `move` {x, y}, `attack` {target, melee?}, `useItem` {itemId}, `openObject` {object, open?}, `endTurn`.
   */
  combat(state: RunState, action: string, itemId?: string, params: BattleParams = {}): OpResult {
    return this.play(state, (ops) => ops.combat(action, itemId, params));
  }

  equip(state: RunState, slot: Slot, itemId: string | null): OpResult {
    return this.play(state, (ops) => ops.equip(slot, itemId));
  }

  useItem(state: RunState, itemId: string): OpResult {
    return this.play(state, (ops) => ops.useItem(itemId));
  }

  npc(state: RunState, npcId: string, action: string, params: NpcParams = {}): OpResult {
    return this.play(state, (ops) => ops.npc(npcId, action, params));
  }

  rest(state: RunState): OpResult {
    return this.play(state, (ops) => ops.npc('rest', 'start', {}));
  }

  camp(state: RunState, hours: number): OpResult {
    return this.play(state, (ops) => ops.camp(hours));
  }

  /** One decision of a standoff with a group on the player's location. */
  encounter(state: RunState, action: string): OpResult {
    return this.play(state, (ops) => ops.encounter(action));
  }

  /** Walks through a portal of the current map of a `map` location (or out to the Zone map). */
  usePortal(state: RunState, portalId: string): OpResult {
    return this.explore(state, (ctx) => {
      const { run } = ctx;
      const locationId = run.locationId;
      const result = usePortal(run, this.content, portalId);
      if (result.kind === 'zone') {
        run.mode = 'map';
        ctx.emit('ExplorationLeft', { locationId });
      } else {
        ctx.emit('MapEntered', { locationId, mapId: result.mapId, entry: result.entry });
        this.watch(ctx);
      }
    });
  }

  /** Opens or closes a door, a window or a gate next to the hero on the current map (no game time). */
  toggleObject(state: RunState, objectRef: string | number): OpResult {
    return this.explore(state, (ctx) => {
      const mapId = ctx.run.exploration?.mapId ?? '';
      const open = toggleObject(ctx.run, this.content, mapId, objectRef);
      ctx.emit('ObjectToggled', { mapId, objectRef, open });
      // An opened door may show the hero to someone behind it.
      this.watch(ctx);
    });
  }

  /**
   * Walks to a cell of the current map. Each cell costs game time through the usual clock (advanceCore: hunger, the
   * living world, encounters), even while the player's clock is paused: walking is the player's own action.
   */
  move(state: RunState, x: number, y: number): OpResult & { move: MoveResult } {
    let move: MoveResult | null = null;
    const result = this.explore(state, (ctx) => {
      move = moveTo(ctx.run, this.content, { x, y }, this.spend(ctx));
      // Each step's minutes let the enemies act while the hero was on the cell before; the last cell is looked at here.
      if (stillExploring(ctx.run, ctx.run.exploration!.mapId)) this.watch(ctx);
      // A walk that ends in a fight was interrupted, whatever stopped it first (the hero seeing the enemy, say).
      if (explorationBattle(ctx.run) && move) move = { ...(move as MoveResult), stop: 'interrupted' };
    });
    return { ...result, move: move! };
  }

  /**
   * Searches a container next to the hero: `quick` (fast, loud, finds a part) or `normal` (slower, quiet, finds
   * everything). Game time goes through the usual clock like walking.
   */
  search(state: RunState, containerId: string, mode: SearchDepth): OpResult & { search: SearchResult } {
    let search: SearchResult | null = null;
    const result = this.explore(state, (ctx) => {
      const mapId = ctx.run.exploration!.mapId;
      search = searchContainer(ctx.run, this.content, mapId, containerId, mode, this.spend(ctx));
      ctx.emit('ContainerSearched', { mapId, containerId, mode, found: search.found.length, interrupted: search.interrupted });
    });
    return { ...result, search: search! };
  }

  /** Takes found things out of a container next to the hero into the bag (one line by index, or all); no game time. */
  take(state: RunState, containerId: string, which: number | 'all'): OpResult & { take: TakeResult } {
    let take: TakeResult | null = null;
    const result = this.explore(state, (ctx) => {
      const mapId = ctx.run.exploration!.mapId;
      take = takeItems(ctx.run, this.content, mapId, containerId, which);
      ctx.emit('ItemsTaken', { mapId, containerId, items: take.taken.map((t) => ({ id: t.itemId, qty: t.qty })) });
    });
    return { ...result, take: take! };
  }

  /** Tries to open the lock of a container, a door or a portal next to the hero by one of its methods. */
  unlock(state: RunState, target: LockTarget, method: LockMethod): OpResult & { unlock: UnlockResult } {
    let attempt: UnlockResult | null = null;
    const result = this.explore(state, (ctx) => {
      const mapId = ctx.run.exploration!.mapId;
      attempt = unlock(ctx.run, this.content, target, method, this.spend(ctx));
      ctx.emit('LockAttempted', { mapId, target, method, degree: attempt.degree, unlocked: attempt.unlocked, interrupted: attempt.interrupted });
      if (ctx.run.hero.hp <= 0) die(ctx, `lock:${method}`);
    });
    return { ...result, unlock: attempt! };
  }

  /**
   * The hero attacks an enemy they see (`g<group>-<index>`, as the exploration view names it): a fight starts on the
   * map with it and every enemy within the join radius.
   */
  engage(state: RunState, enemyUid: string): OpResult {
    return this.explore(state, (ctx) => {
      const where = currentExploration(ctx.run, this.content);
      const { map, state: mapState } = where;
      const ref = /^g(\d+)-(\d+)$/.exec(enemyUid);
      const enemy = ref ? mapState.enemies[ref[1]]?.enemies[Number(ref[2])] : undefined;
      if (!ref || !enemy?.alive) throw new GameError('enemy_not_found', { enemyUid }, 404);
      const seen = enemiesOn(mapState, cellSet(visibleNow(this.content, map, mapState), map.width), map.width);
      if (!seen.some((e) => e.group === Number(ref[1]) && e.index === Number(ref[2]))) throw new GameError('enemy_not_visible', { enemyUid });
      startCombatFromExploration(ctx, where, 'engage', { group: Number(ref[1]), index: Number(ref[2]) });
    });
  }

  /**
   * The answer to the mercenaries that stopped the hero on the map (explore/standoff): `ambush` (target: the member to
   * kill from ambush), `talk` or `back`. The only exploration action while a standoff is open.
   */
  standoff(state: RunState, choice: string, opts: { target?: string; weaponId?: string } = {}): OpResult & { standoff: StandoffResult } {
    let answer: StandoffResult | null = null;
    const result = this.explore(
      state,
      (ctx) => {
        answer = answerStandoff(ctx, choice, opts);
        // After a talk or through a portal the hero is on a map again: someone there may see them.
        if (stillExploring(ctx.run, ctx.run.exploration?.mapId ?? '')) this.watch(ctx);
      },
      { standoff: true },
    );
    return { ...result, standoff: answer! };
  }

  /**
   * Game time of an exploration action: the usual clock, even while the player's clock is paused (it is their action).
   * The enemies of the map act for the minutes that passed; one that spots the hero starts a fight, and the action
   * then ends as interrupted (the caller sees that the hero is no longer exploring).
   */
  private spend(ctx: Ctx): SpendTime {
    return (minutes) => {
      const mapId = ctx.run.exploration?.mapId ?? '';
      const applied = advanceCore(ctx, minutes, { ignorePause: true });
      if (applied > 0 && stillExploring(ctx.run, mapId)) this.watch(ctx, applied);
      return applied;
    };
  }

  /** Lets the enemies of the current map act for `minutes` (0: only look) and starts a fight if one spots the hero. */
  private watch(ctx: Ctx, minutes = 0): void {
    // While mercenaries wait for an answer nothing else on the map starts a fight.
    if (!this.content.exploration?.grid || ctx.run.status !== 'active' || hasStandoff(ctx.run)) return;
    const where = currentExploration(ctx.run, this.content);
    const tick = tickEnemies(this.content, where.map, where.state, minutes);
    if (tick.spotted) startCombatFromExploration(ctx, where, tick.byNoise ? 'noise' : 'spotted', tick.spotted);
  }

  /**
   * An exploration operation: only on the plan of a `map` location, with nothing else going on. An open standoff allows
   * only its own answer (`standoff`), and that answer only with one open.
   */
  private explore(state: RunState, fn: (ctx: Ctx) => void, opts: { standoff?: boolean } = {}): OpResult {
    return this.op(state, (ctx) => {
      const { run } = ctx;
      if (explorationBattle(run)) throw new GameError('in_combat');
      if (!opts.standoff && hasStandoff(run)) throw new GameError('in_standoff');
      if (!activeExploration(run)) throw new GameError('not_in_exploration');
      if (run.mode !== 'plan') throw new GameError('action_not_allowed', { mode: run.mode, action: 'explore' });
      if (run.action) throw new GameError('action_in_progress', { action: run.action.type });
      if (run.modal) throw new GameError('modal_open', { modal: run.modal });
      run.lastOutcome = null;
      fn(ctx);
    });
  }

  /** Confirms a level-up; on a level with a characteristic point, `stat` spends it at once (or it waits in the pool). */
  levelUp(state: RunState, stat?: Stat): OpResult {
    return this.op(state, (ctx) => applyLevelUp(ctx, stat));
  }

  /**
   * Picks the specialization of the pending level (engine/hero/specializations). Not routed through the mode: like a
   * free characteristic point it may be chosen at any moment, even in a fight or with a level-up waiting.
   */
  chooseSpecialization(state: RunState, id: string): OpResult {
    return this.op(state, (ctx) => chooseSpecialization(ctx, id));
  }

  /** Spends one free characteristic point: +1 to `stat` (the client can only ask for this "+1"). */
  raiseStat(state: RunState, stat: string): OpResult {
    return this.op(state, (ctx) => spendStatPoint(ctx, stat));
  }

  /**
   * A developer command (only the dev routes of a local server call it): validated, executed and announced
   * on the bus like any other operation, so the change is in the journal.
   */
  dev(state: RunState, command: DevCommand): OpResult {
    return this.op(state, (ctx) => {
      command.validate(ctx);
      command.execute(ctx);
    });
  }

  /** Gives up the run: counts as a death and goes to the leaderboards. */
  abandon(state: RunState): OpResult {
    return this.op(state, (ctx) => {
      ctx.run.status = 'dead';
      ctx.run.mode = 'dead';
      ctx.run.action = null;
      ctx.run.scene = null;
      ctx.run.combat = null;
      ctx.run.encounter = null;
      ctx.run.modal = null;
      ctx.run.deathCause = 'abandoned';
      ctx.emit('PlayerDied', { cause: 'abandoned' });
    });
  }
}
