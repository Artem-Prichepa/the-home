import { randomInt } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { LOCK_METHODS } from '../battlemap/core';
import { ADVANCE_UNTIL_MODES, type AdvanceUntilMode, type AdvanceUntilOutcome } from '../engine/advanceUntil';
import { TesterKitCommand } from '../engine/dev/devCommands';
import { explorationBattle, explorationCombatView, type ExplorationCombatView } from '../engine/explore/combat';
import { activeExploration, currentExploration, explorationView, type ExplorationView } from '../engine/explore/explore';
import { publicMap, type PublicMap } from '../engine/explore/publicMap';
import { LOCK_TARGETS } from '../engine/explore/locks';
import { SEARCH_DEPTHS } from '../engine/explore/state';
import { STANDOFF_CHOICES } from '../engine/explore/standoff';
import { GameEngine, type OpResult } from '../engine/game';
import { compareGear, type GearComparison } from '../engine/hero/gear';
import { availableSpecializations, chosenSpecializations, pendingSpecialization } from '../engine/hero/specializations';
import {
  CUSTOM_CLASS,
  ENCOUNTER_ACTIONS,
  GameError,
  SLOTS,
  STATS,
  type Content,
  type DomainEvent,
  type RunState,
  type SpecializationDef,
} from '../engine/types';
import { buildContentView, buildRunView, type RunView } from '../engine/view';
import { ActiveRunExistsError, type LeaderboardType, type Repositories } from '../repo/interfaces';
import { loadWorldConfig } from '../content/world';
import type { WorldConfig } from '../engine/worldSeed';
import { asyncHandler } from './async';
import { clockAllowance, spendAllowance } from './clockGuard';
import type { AuthedRequest } from './auth';

export interface RunResponse {
  run: RunView | null;
  events: DomainEvent[];
  applied?: number;
}

/**
 * Application service: loads the run through the repository, lets the pure engine compute the next
 * state, saves it and returns the view. The state is persisted after every action and every advance.
 *
 * Operations of one player run one after another (load → engine → save never interleave), so two requests
 * at once (two browser tabs) cannot overwrite each other's result. This holds within one server process.
 */
export class GameService {
  readonly engine: GameEngine;
  private readonly queues = new Map<number, Promise<unknown>>();

  constructor(
    private readonly repos: Repositories,
    readonly content: Content,
    /** Login of the local test user (developer tools on), whose new runs start with everything in quantity. */
    private readonly devTesterLogin: string | null = null,
    /** Real time in ms (tests and the e2e script pass a faster clock). */
    private readonly now: () => number = Date.now,
    /** The shared world new runs are made in (server/content/world.json, WORLD_SEED / WORLD_SEASON). */
    readonly world: WorldConfig = loadWorldConfig(),
  ) {
    this.engine = new GameEngine(content);
  }

  private view(run: RunState, events: DomainEvent[] = [], applied?: number): RunResponse {
    const response: RunResponse = { run: buildRunView(run, this.content), events };
    if (applied !== undefined) response.applied = applied;
    return response;
  }

  /** Runs `task` after every earlier task of the same player has finished (whatever its outcome). */
  private exclusive<T>(userId: number, task: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(userId) ?? Promise.resolve()).then(task, task);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(userId, tail);
    void tail.then(() => {
      if (this.queues.get(userId) === tail) this.queues.delete(userId);
    });
    return result;
  }

  private async load(userId: number, runId: number): Promise<RunState> {
    const run = await this.repos.runs.findById(runId);
    if (!run || run.userId !== userId) throw new GameError('run_not_found', {}, 404);
    return run;
  }

  /** Loads, applies one engine operation, saves, returns the fresh view. */
  apply(userId: number, runId: number, op: (engine: GameEngine, run: RunState) => OpResult & { applied?: number }): Promise<RunResponse> {
    return this.exclusive(userId, async () => {
      const before = await this.load(userId, runId);
      const result = op(this.engine, before);
      // The clock started or changed speed: real time counts from now (a pause is never paid back afterwards).
      if ((before.paused && !result.run.paused) || before.speed !== result.run.speed) result.run.misc.clockSyncedAt = this.now();
      await this.repos.runs.save(result.run);
      return this.view(result.run, result.events, result.applied);
    });
  }

  /**
   * The clock tick: the client's `minutes` are cut to what real time allows (http/clockGuard). With nothing allowed
   * yet the run is neither changed nor saved (`applied: 0`); a paused or blocked clock still answers as before.
   */
  advance(userId: number, runId: number, minutes: number): Promise<RunResponse> {
    return this.exclusive(userId, async () => {
      const run = await this.load(userId, runId);
      const allowance = clockAllowance(run.misc.clockSyncedAt, run.speed, this.now(), this.content.balance.time);
      const granted = Math.min(minutes, allowance.allowed);
      if (granted < 1) {
        // Only for its refusals (clock_paused, a scene...): the engine is pure, its result is dropped.
        this.engine.advance(run, 1);
        return this.view(run, [], 0);
      }
      const result = this.engine.advance(run, granted);
      result.run.misc.clockSyncedAt = spendAllowance(allowance, result.applied);
      await this.repos.runs.save(result.run);
      return this.view(result.run, result.events, result.applied);
    });
  }

  /**
   * The fast-forward (engine/advanceUntil). It is the player's request to skip time, so the real-time allowance of the
   * clock tick does not apply; it is bounded by `time.maxAdvanceMinutes` per call instead. The paid-for moment of the
   * clock is reset to now, so the ordinary ticks after it do not catch up on the time of the skip.
   */
  advanceUntil(userId: number, runId: number, mode: AdvanceUntilMode): Promise<RunResponse & AdvanceUntilOutcome> {
    return this.exclusive(userId, async () => {
      const { run, events, stoppedBecause, detail, minutesAdvanced } = this.engine.advanceUntil(await this.load(userId, runId), mode);
      run.misc.clockSyncedAt = this.now();
      await this.repos.runs.save(run);
      return { ...this.view(run, events), stoppedBecause, detail, minutesAdvanced };
    });
  }

  /**
   * Like `apply`, for an exploration operation: the answer also carries the exploration (null once it ended or while
   * a fight goes on). When an enemy started a fight during the action (or the hero attacked), `combatStarted` is true
   * and `combat` is the fight.
   */
  explore<T extends OpResult>(
    userId: number,
    runId: number,
    op: (engine: GameEngine, run: RunState) => T,
  ): Promise<
    RunResponse & { exploration: ExplorationView | null; combat?: ExplorationCombatView; combatStarted?: true } & Omit<T, keyof OpResult>
  > {
    return this.exclusive(userId, async () => {
      const { run, events, ...extra } = op(this.engine, await this.load(userId, runId));
      await this.repos.runs.save(run);
      // An exploration action only runs with no fight on (in_combat otherwise): a fight now started during it.
      const combat = explorationCombatView(run, this.content);
      const exploration = activeExploration(run) && !combat ? explorationView(run, this.content) : null;
      return { ...this.view(run, events), exploration, ...(combat ? { combat, combatStarted: true as const } : {}), ...extra };
    });
  }

  /** The current map of a `map` location (`not_in_exploration` anywhere else); during a fight there, the fight. */
  async exploration(userId: number, runId: number): Promise<{ exploration: ExplorationView | null; combat?: ExplorationCombatView }> {
    const run = await this.load(userId, runId);
    if (explorationBattle(run)) return { exploration: null, combat: explorationCombatView(run, this.content)! };
    return { exploration: explorationView(run, this.content) };
  }

  /** The map the hero explores now, to draw it (see engine/explore/publicMap: no locks, loot or enemy spawns). */
  async explorationMap(userId: number, runId: number): Promise<{ map: PublicMap }> {
    const run = await this.load(userId, runId);
    return { map: publicMap(currentExploration(run, this.content).map) };
  }

  /** The catalogs of the battle maps (objects, textures, containers) the client draws a map with; null: none loaded. */
  battleCatalog() {
    const lib = this.content.exploration;
    return { catalog: lib?.catalog ?? null, containers: lib?.containers ?? null };
  }

  /**
   * What a slot change would do to the hero sheet (GET, changes nothing): `itemId` absent compares taking the item
   * off. The item need not be owned, so a trader's goods can be compared too.
   */
  async compareGear(userId: number, runId: number, slot: string, itemId: string | null): Promise<GearComparison> {
    return compareGear(await this.load(userId, runId), this.content, slot, itemId);
  }

  /**
   * The specializations of the run's hero (GET, changes nothing): the pending level of choice (null: none), what can
   * be picked now (two of the hero's class) and what was picked, as whole definitions.
   */
  async specializations(
    userId: number,
    runId: number,
  ): Promise<{ classId: string; pending: number | null; available: SpecializationDef[]; chosen: SpecializationDef[] }> {
    const run = await this.load(userId, runId);
    return {
      classId: run.misc.classId ?? CUSTOM_CLASS,
      pending: pendingSpecialization(run, this.content),
      available: availableSpecializations(run, this.content),
      chosen: chosenSpecializations(run, this.content),
    };
  }

  /** The class catalog for the new-run screen, with the numbers of the own (`custom`) allocation. */
  classes() {
    const h = this.content.balance.hero;
    return {
      classes: this.content.classes ?? [],
      custom: { id: CUSTOM_CLASS, freePoints: h.freePoints, baseStat: h.baseStat, minStartStat: h.minStartStat, maxStartStat: h.maxStartStat },
    };
  }

  /** The bestiary: who lives in the Zone, grouped by kind (monsters, neutrals, friendlies). */
  bestiary() {
    return this.content.bestiary ?? { kinds: null, creatures: [] };
  }

  async current(userId: number): Promise<RunResponse> {
    const run = await this.repos.runs.findLatestByUser(userId);
    return run ? this.view(run) : { run: null, events: [] };
  }

  create(
    userId: number,
    stats: Partial<Record<(typeof STATS)[number], number>> | undefined,
    force: boolean,
    classId?: string,
  ): Promise<RunResponse> {
    return this.exclusive(userId, async () => {
      // Built first (the engine is pure): a refused class or allocation leaves the current run untouched.
      // The seed is the only randomness that comes from outside the engine.
      let fresh = this.engine.createRun(userId, randomInt(1, 2 ** 31 - 1), stats, classId, this.world);
      if (this.devTesterLogin && (await this.repos.users.findById(userId))?.login.toLowerCase() === this.devTesterLogin.toLowerCase()) {
        fresh = this.engine.dev(fresh, new TesterKitCommand()).run;
      }
      const active = await this.repos.runs.findActiveByUser(userId);
      if (active && !force) throw new GameError('run_exists', { id: active.id });
      // Ending the old run and storing the new one is one transaction: a failure leaves the old run active, and a
      // parallel request (another tab, another server process) cannot leave two active runs.
      try {
        return this.view(await this.repos.runs.replaceActiveRun(active ? this.engine.abandon(active).run : null, fresh));
      } catch (e) {
        if (e instanceof ActiveRunExistsError) throw new GameError('run_exists', {});
        throw e;
      }
    });
  }

  /** A board of one season: the current one unless another is asked for (`legacy`: runs from before the seasons). */
  async leaderboard(type: LeaderboardType, season: string = this.world.season) {
    return { type, season, entries: await this.repos.leaderboard.top(type, this.content.balance.leaderboard.limit, season) };
  }
}

// Start allocation per characteristic, relative to the base value: negative lowers it (and gives a point back).
const statsSchema = z.object(Object.fromEntries(STATS.map((s) => [s, z.number().int().min(-10).max(10).optional()]))).strict();
const id = z.string().min(1).max(64);

const schemas = {
  create: z.object({ stats: statsSchema.optional(), classId: z.string().min(1).max(32).optional(), force: z.boolean().optional() }),
  advance: z.object({ minutes: z.number().int().min(1).max(1440) }),
  advanceUntil: z.object({ mode: z.enum(ADVANCE_UNTIL_MODES) }).strict(),
  clock: z.object({ paused: z.boolean().optional(), speed: z.number().int().optional() }),
  travel: z.object({ to: id }),
  plan: z.object({ open: z.boolean() }),
  spot: z.object({ spotId: id }),
  choice: z.object({ choiceId: id }),
  // In a fight that started in exploration the action is a grid battle command, with its fields.
  combat: z.object({
    action: id,
    itemId: id.optional(),
    x: z.number().int().min(0).max(63).optional(),
    y: z.number().int().min(0).max(63).optional(),
    target: id.optional(),
    melee: z.boolean().optional(),
    weaponId: id.optional(),
    object: z.number().int().min(0).max(4096).optional(),
    open: z.boolean().optional(),
    portalId: id.optional(),
  }),
  encounter: z.object({ action: z.enum(ENCOUNTER_ACTIONS) }),
  equip: z.object({ slot: z.enum(SLOTS as [string, ...string[]]), itemId: id.nullable() }),
  compare: z.object({ slot: z.string().min(1).max(16), itemId: id.optional() }),
  use: z.object({ itemId: id }),
  levelup: z.object({ stat: z.enum(STATS).optional() }),
  stat: z.object({ stat: z.enum(STATS) }).strict(),
  specialization: z.object({ id: z.string().min(1).max(48) }).strict(),
  npc: z.object({ npcId: id, action: id, itemId: id.optional(), qty: z.number().int().min(1).max(999).optional() }),
  camp: z.object({ hours: z.number().int().min(1).max(24) }),
  cancel: z.object({ how: z.enum(['stop', 'return', 'cancel']).optional() }),
  board: z.object({ type: z.enum(['days', 'coupons', 'kills', 'clears']), season: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).optional() }),
  portal: z.object({ portalId: id }).strict(),
  engage: z.object({ enemyUid: id }).strict(),
  standoff: z.object({ choice: z.enum(STANDOFF_CHOICES), target: id.optional(), weaponId: id.optional() }).strict(),
  // An object is referred to by its `uid` (or, on a map saved before uids, by its index in the map's `objects`).
  toggle: z.object({ objectRef: z.union([id, z.number().int().min(0).max(4096)]) }).strict(),
  move: z.object({ x: z.number().int().min(0).max(63), y: z.number().int().min(0).max(63) }).strict(),
  search: z.object({ containerId: id, mode: z.enum(SEARCH_DEPTHS) }).strict(),
  // One line of the contents by its index (as the exploration view gives it), or every found line.
  take: z.union([
    z.object({ containerId: id, index: z.number().int().min(0).max(999) }).strict(),
    z.object({ containerId: id, all: z.literal(true) }).strict(),
  ]),
  // A door is named like in `toggle`; a container or a portal by its id.
  unlock: z
    .object({
      target: z.object({ type: z.enum(LOCK_TARGETS), id: z.union([id, z.number().int().min(0).max(4096)]) }).strict(),
      method: z.enum(LOCK_METHODS),
    })
    .strict()
    .refine((b) => b.target.type === 'door' || typeof b.target.id === 'string', { message: 'id', path: ['target', 'id'] }),
};

export function gameRouter(service: GameService): Router {
  const router = Router();
  const user = (req: Request): number => (req as AuthedRequest).userId;
  const runId = (req: Request): number => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n < 1) throw new GameError('run_not_found', {}, 404);
    return n;
  };

  router.get('/content', (_req, res) => {
    res.json(buildContentView(service.content));
  });

  router.get('/classes', (_req, res) => {
    res.json(service.classes());
  });

  router.get('/bestiary', (_req, res) => {
    res.json(service.bestiary());
  });

  // Static (changes only with a new server version): the client keeps it for the session.
  router.get('/battlemap-catalog', (_req, res) => {
    res.set('Cache-Control', 'private, max-age=3600');
    res.json(service.battleCatalog());
  });

  router.get(
    '/leaderboard',
    asyncHandler(async (req, res) => {
      const { type, season } = schemas.board.parse(req.query);
      res.json(await service.leaderboard(type, season));
    }),
  );

  router.post(
    '/runs',
    asyncHandler(async (req, res) => {
      const body = schemas.create.parse(req.body ?? {});
      res.status(201).json(await service.create(user(req), body.stats, body.force === true, body.classId));
    }),
  );

  router.get(
    '/runs/current',
    asyncHandler(async (req, res) => {
      res.json(await service.current(user(req)));
    }),
  );

  router.post(
    '/runs/:id/advance',
    asyncHandler(async (req, res) => {
      const { minutes } = schemas.advance.parse(req.body);
      res.json(await service.advance(user(req), runId(req), minutes));
    }),
  );

  router.post(
    '/runs/:id/advance-until',
    asyncHandler(async (req, res) => {
      const { mode } = schemas.advanceUntil.parse(req.body);
      res.json(await service.advanceUntil(user(req), runId(req), mode));
    }),
  );

  router.post(
    '/runs/:id/clock',
    asyncHandler(async (req, res) => {
      const body = schemas.clock.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.setClock(run, body)));
    }),
  );

  router.post(
    '/runs/:id/travel',
    asyncHandler(async (req, res) => {
      const { to } = schemas.travel.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.travel(run, to)));
    }),
  );

  router.post(
    '/runs/:id/plan',
    asyncHandler(async (req, res) => {
      const { open } = schemas.plan.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => (open ? e.enterPlan(run) : e.leavePlan(run))));
    }),
  );

  router.post(
    '/runs/:id/spot',
    asyncHandler(async (req, res) => {
      const { spotId } = schemas.spot.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.searchSpot(run, spotId)));
    }),
  );

  router.post(
    '/runs/:id/choice',
    asyncHandler(async (req, res) => {
      const { choiceId } = schemas.choice.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.choice(run, choiceId)));
    }),
  );

  router.post(
    '/runs/:id/combat',
    asyncHandler(async (req, res) => {
      const { action, itemId, ...params } = schemas.combat.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.combat(run, action, itemId, params)));
    }),
  );

  router.post(
    '/runs/:id/encounter',
    asyncHandler(async (req, res) => {
      const { action } = schemas.encounter.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.encounter(run, action)));
    }),
  );

  router.post(
    '/runs/:id/equip',
    asyncHandler(async (req, res) => {
      const body = schemas.equip.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.equip(run, body.slot as (typeof SLOTS)[number], body.itemId)));
    }),
  );

  router.post(
    '/runs/:id/use',
    asyncHandler(async (req, res) => {
      const { itemId } = schemas.use.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.useItem(run, itemId)));
    }),
  );

  // One free characteristic point: "+1" to one characteristic. Everything else is checked by the engine.
  router.post(
    '/runs/:id/stat',
    asyncHandler(async (req, res) => {
      const { stat } = schemas.stat.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.raiseStat(run, stat)));
    }),
  );

  // Specializations (levels 4 and 8): what the hero can pick now, and the pick (class, level and `requires` are checked
  // by the engine; a second pick of a level is refused).
  router.get(
    '/runs/:id/specializations',
    asyncHandler(async (req, res) => {
      res.json(await service.specializations(user(req), runId(req)));
    }),
  );

  router.post(
    '/runs/:id/specialization',
    asyncHandler(async (req, res) => {
      const { id: specId } = schemas.specialization.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.chooseSpecialization(run, specId)));
    }),
  );

  router.post(
    '/runs/:id/levelup',
    asyncHandler(async (req, res) => {
      const { stat } = schemas.levelup.parse(req.body ?? {});
      res.json(await service.apply(user(req), runId(req), (e, run) => e.levelUp(run, stat)));
    }),
  );

  router.post(
    '/runs/:id/npc',
    asyncHandler(async (req, res) => {
      const body = schemas.npc.parse(req.body);
      res.json(
        await service.apply(user(req), runId(req), (e, run) => e.npc(run, body.npcId, body.action, { itemId: body.itemId, qty: body.qty })),
      );
    }),
  );

  router.post(
    '/runs/:id/rest',
    asyncHandler(async (req, res) => {
      res.json(await service.apply(user(req), runId(req), (e, run) => e.rest(run)));
    }),
  );

  router.post(
    '/runs/:id/camp',
    asyncHandler(async (req, res) => {
      const { hours } = schemas.camp.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.camp(run, hours)));
    }),
  );

  router.post(
    '/runs/:id/action/cancel',
    asyncHandler(async (req, res) => {
      const { how } = schemas.cancel.parse(req.body ?? {});
      res.json(await service.apply(user(req), runId(req), (e, run) => e.cancelAction(run, how ?? 'cancel')));
    }),
  );

  // Exploration of a `map` location: the current map, walking, portals, doors, containers and locks (every other
  // location: not_in_exploration).
  router.get(
    '/runs/:id/equip/compare',
    asyncHandler(async (req, res) => {
      const q = schemas.compare.parse(req.query);
      res.json(await service.compareGear(user(req), runId(req), q.slot, q.itemId ?? null));
    }),
  );

  router.get(
    '/runs/:id/exploration',
    asyncHandler(async (req, res) => {
      res.json(await service.exploration(user(req), runId(req)));
    }),
  );

  router.get(
    '/runs/:id/exploration/map',
    asyncHandler(async (req, res) => {
      res.json(await service.explorationMap(user(req), runId(req)));
    }),
  );

  router.post(
    '/runs/:id/exploration/portal',
    asyncHandler(async (req, res) => {
      const { portalId } = schemas.portal.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.usePortal(run, portalId)));
    }),
  );

  router.post(
    '/runs/:id/exploration/move',
    asyncHandler(async (req, res) => {
      const { x, y } = schemas.move.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.move(run, x, y)));
    }),
  );

  router.post(
    '/runs/:id/exploration/toggle',
    asyncHandler(async (req, res) => {
      const { objectRef } = schemas.toggle.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.toggleObject(run, objectRef)));
    }),
  );

  router.post(
    '/runs/:id/exploration/search',
    asyncHandler(async (req, res) => {
      const { containerId, mode } = schemas.search.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.search(run, containerId, mode)));
    }),
  );

  router.post(
    '/runs/:id/exploration/take',
    asyncHandler(async (req, res) => {
      const body = schemas.take.parse(req.body);
      const which = 'all' in body ? 'all' : body.index;
      res.json(await service.explore(user(req), runId(req), (e, run) => e.take(run, body.containerId, which)));
    }),
  );

  router.post(
    '/runs/:id/exploration/engage',
    asyncHandler(async (req, res) => {
      const { enemyUid } = schemas.engage.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.engage(run, enemyUid)));
    }),
  );

  router.post(
    '/runs/:id/exploration/standoff',
    asyncHandler(async (req, res) => {
      const { choice, target, weaponId } = schemas.standoff.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.standoff(run, choice, { target, weaponId })));
    }),
  );

  router.post(
    '/runs/:id/exploration/unlock',
    asyncHandler(async (req, res) => {
      const { target, method } = schemas.unlock.parse(req.body);
      res.json(await service.explore(user(req), runId(req), (e, run) => e.unlock(run, target, method)));
    }),
  );

  router.post(
    '/runs/:id/abandon',
    asyncHandler(async (req, res) => {
      res.json(await service.apply(user(req), runId(req), (e, run) => e.abandon(run)));
    }),
  );

  return router;
}
