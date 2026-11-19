import { randomInt } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { GameEngine, type OpResult } from '../engine/game';
import { ENCOUNTER_ACTIONS, GameError, SLOTS, STATS, type Content, type DomainEvent, type RunState } from '../engine/types';
import { buildContentView, buildRunView, type RunView } from '../engine/view';
import type { LeaderboardType, Repositories } from '../repo/interfaces';
import type { AuthedRequest } from './auth';

export interface RunResponse {
  run: RunView | null;
  events: DomainEvent[];
  applied?: number;
}

/**
 * Application service: loads the run through the repository, lets the pure engine compute the next
 * state, saves it and returns the view. The state is persisted after every action and every advance.
 */
export class GameService {
  readonly engine: GameEngine;

  constructor(
    private readonly repos: Repositories,
    readonly content: Content,
  ) {
    this.engine = new GameEngine(content);
  }

  private view(run: RunState, events: DomainEvent[] = [], applied?: number): RunResponse {
    const response: RunResponse = { run: buildRunView(run, this.content), events };
    if (applied !== undefined) response.applied = applied;
    return response;
  }

  private load(userId: number, runId: number): RunState {
    const run = this.repos.runs.findById(runId);
    if (!run || run.userId !== userId) throw new GameError('run_not_found', {}, 404);
    return run;
  }

  /** Loads, applies one engine operation, saves, returns the fresh view. */
  apply(userId: number, runId: number, op: (engine: GameEngine, run: RunState) => OpResult & { applied?: number }): RunResponse {
    const result = op(this.engine, this.load(userId, runId));
    this.repos.runs.save(result.run);
    return this.view(result.run, result.events, result.applied);
  }

  current(userId: number): RunResponse {
    const run = this.repos.runs.findLatestByUser(userId);
    return run ? this.view(run) : { run: null, events: [] };
  }

  create(userId: number, stats: Partial<Record<(typeof STATS)[number], number>> | undefined, force: boolean): RunResponse {
    const active = this.repos.runs.findActiveByUser(userId);
    if (active) {
      if (!force) throw new GameError('run_exists', { id: active.id });
      this.repos.runs.save(this.engine.abandon(active).run);
    }
    // The seed is the only randomness that comes from outside the engine.
    const fresh = this.engine.createRun(userId, randomInt(1, 2 ** 31 - 1), stats);
    return this.view(this.repos.runs.create(fresh));
  }

  leaderboard(type: LeaderboardType) {
    return { type, entries: this.repos.leaderboard.top(type, this.content.balance.leaderboard.limit) };
  }
}

const statsSchema = z.object(Object.fromEntries(STATS.map((s) => [s, z.number().int().min(0).max(10).optional()]))).strict();
const id = z.string().min(1).max(64);

const schemas = {
  create: z.object({ stats: statsSchema.optional(), force: z.boolean().optional() }),
  advance: z.object({ minutes: z.number().int().min(1).max(1440) }),
  clock: z.object({ paused: z.boolean().optional(), speed: z.number().int().optional() }),
  travel: z.object({ to: id }),
  plan: z.object({ open: z.boolean() }),
  spot: z.object({ spotId: id }),
  choice: z.object({ choiceId: id }),
  combat: z.object({ action: id, itemId: id.optional() }),
  encounter: z.object({ action: z.enum(ENCOUNTER_ACTIONS) }),
  equip: z.object({ slot: z.enum(SLOTS as [string, ...string[]]), itemId: id.nullable() }),
  use: z.object({ itemId: id }),
  levelup: z.object({ stat: z.enum(STATS).optional() }),
  npc: z.object({ npcId: id, action: id, itemId: id.optional(), qty: z.number().int().min(1).max(999).optional() }),
  camp: z.object({ hours: z.number().int().min(1).max(24) }),
  cancel: z.object({ how: z.enum(['stop', 'return', 'cancel']).optional() }),
  board: z.object({ type: z.enum(['days', 'coupons', 'kills', 'clears']) }),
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

  router.get('/leaderboard', (req, res) => {
    const { type } = schemas.board.parse(req.query);
    res.json(service.leaderboard(type));
  });

  router.post('/runs', (req, res) => {
    const body = schemas.create.parse(req.body ?? {});
    res.status(201).json(service.create(user(req), body.stats, body.force === true));
  });

  router.get('/runs/current', (req, res) => {
    res.json(service.current(user(req)));
  });

  router.post('/runs/:id/advance', (req, res) => {
    const { minutes } = schemas.advance.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.advance(run, minutes)));
  });

  router.post('/runs/:id/clock', (req, res) => {
    const body = schemas.clock.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.setClock(run, body)));
  });

  router.post('/runs/:id/travel', (req, res) => {
    const { to } = schemas.travel.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.travel(run, to)));
  });

  router.post('/runs/:id/plan', (req, res) => {
    const { open } = schemas.plan.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => (open ? e.enterPlan(run) : e.leavePlan(run))));
  });

  router.post('/runs/:id/spot', (req, res) => {
    const { spotId } = schemas.spot.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.searchSpot(run, spotId)));
  });

  router.post('/runs/:id/choice', (req, res) => {
    const { choiceId } = schemas.choice.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.choice(run, choiceId)));
  });

  router.post('/runs/:id/combat', (req, res) => {
    const body = schemas.combat.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.combat(run, body.action, body.itemId)));
  });

  router.post('/runs/:id/encounter', (req, res) => {
    const { action } = schemas.encounter.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.encounter(run, action)));
  });

  router.post('/runs/:id/equip', (req, res) => {
    const body = schemas.equip.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.equip(run, body.slot as (typeof SLOTS)[number], body.itemId)));
  });

  router.post('/runs/:id/use', (req, res) => {
    const { itemId } = schemas.use.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.useItem(run, itemId)));
  });

  router.post('/runs/:id/levelup', (req, res) => {
    const { stat } = schemas.levelup.parse(req.body ?? {});
    res.json(service.apply(user(req), runId(req), (e, run) => e.levelUp(run, stat)));
  });

  router.post('/runs/:id/npc', (req, res) => {
    const body = schemas.npc.parse(req.body);
    res.json(
      service.apply(user(req), runId(req), (e, run) => e.npc(run, body.npcId, body.action, { itemId: body.itemId, qty: body.qty })),
    );
  });

  router.post('/runs/:id/rest', (req, res) => {
    res.json(service.apply(user(req), runId(req), (e, run) => e.rest(run)));
  });

  router.post('/runs/:id/camp', (req, res) => {
    const { hours } = schemas.camp.parse(req.body);
    res.json(service.apply(user(req), runId(req), (e, run) => e.camp(run, hours)));
  });

  router.post('/runs/:id/action/cancel', (req, res) => {
    const { how } = schemas.cancel.parse(req.body ?? {});
    res.json(service.apply(user(req), runId(req), (e, run) => e.cancelAction(run, how ?? 'cancel')));
  });

  router.post('/runs/:id/abandon', (req, res) => {
    res.json(service.apply(user(req), runId(req), (e, run) => e.abandon(run)));
  });

  return router;
}
