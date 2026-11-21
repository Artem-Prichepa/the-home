import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DevToolsConfig } from '../config';
import { isTester } from '../dev/tester';
import {
  AdjustStatCommand,
  DEV_LIMITS,
  GiveItemCommand,
  SetResourcesCommand,
  SkipTimeCommand,
  TesterKitCommand,
} from '../engine/dev/devCommands';
import { GameError, STATS } from '../engine/types';
import { asyncHandler } from './async';
import type { AuthedRequest } from './auth';
import type { GameService } from './game';

const int = z.number().int();
const schemas = {
  stats: z.object({ stat: z.enum(STATS), delta: int.min(-DEV_LIMITS.stat).max(DEV_LIMITS.stat).refine((d) => d !== 0) }).strict(),
  give: z.object({ itemId: z.string().min(1).max(64), count: int.min(1).max(DEV_LIMITS.items) }).strict(),
  set: z
    .object({
      coupons: int.min(0).max(DEV_LIMITS.coupons).optional(),
      ammo: int.min(0).max(DEV_LIMITS.items).optional(),
      food: int.min(0).max(DEV_LIMITS.food).optional(),
      hp: int.min(1).max(9999).optional(),
      level: int.min(1).max(99).optional(),
    })
    .strict()
    .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'nothing to set' }),
  time: z.object({ minutes: int.min(1).max(DEV_LIMITS.skipMinutes) }).strict(),
};

/**
 * /api/dev/*: tools of the local test user. Mounted only when loadDevTools() allows it (never in production);
 * even then every route answers 404 to anyone but the test user, as if it did not exist.
 */
export function devRouter(service: GameService, tools: DevToolsConfig): Router {
  const router = Router();
  router.use((req: Request, _res: Response, next: NextFunction) => {
    next(isTester(tools, (req as AuthedRequest).userLogin) ? undefined : new GameError('not_found', {}, 404));
  });
  const user = (req: Request): number => (req as AuthedRequest).userId;
  const runId = (req: Request): number => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n < 1) throw new GameError('run_not_found', {}, 404);
    return n;
  };

  router.get('/status', (_req, res) => {
    res.json({ tester: true, limits: DEV_LIMITS });
  });
  router.post(
    '/runs/:id/stats',
    asyncHandler(async (req, res) => {
      const { stat, delta } = schemas.stats.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.dev(run, new AdjustStatCommand(stat, delta))));
    }),
  );
  router.post(
    '/runs/:id/give',
    asyncHandler(async (req, res) => {
      const { itemId, count } = schemas.give.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.dev(run, new GiveItemCommand(itemId, count))));
    }),
  );
  router.post(
    '/runs/:id/set',
    asyncHandler(async (req, res) => {
      const values = schemas.set.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.dev(run, new SetResourcesCommand(values))));
    }),
  );
  router.post(
    '/runs/:id/time',
    asyncHandler(async (req, res) => {
      const { minutes } = schemas.time.parse(req.body);
      res.json(await service.apply(user(req), runId(req), (e, run) => e.dev(run, new SkipTimeCommand(minutes))));
    }),
  );
  router.post(
    '/runs/:id/kit',
    asyncHandler(async (req, res) => {
      res.json(await service.apply(user(req), runId(req), (e, run) => e.dev(run, new TesterKitCommand())));
    }),
  );
  return router;
}
