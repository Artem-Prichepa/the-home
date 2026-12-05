import { Router } from 'express';
import type { BattleMapStore } from '../battlemap/store';
import { validateBattleMap } from '../battlemap/validate';
import { GameError } from '../engine/types';
import { asyncHandler } from './async';

/**
 * /api/dev/battlemaps: the local battle map editor (/dev/editor). Mounted only when the developer tools are on
 * (never in production; otherwise every route is 404). No user accounts: it is a tool of the local working copy,
 * and it reads and writes only the JSON files of one folder (see BattleMapStore).
 */
export function battleMapRouter(store: BattleMapStore): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      res.json({ maps: await store.list() });
    }),
  );
  // Before '/:id' (and `objects` is a reserved map id anyway).
  router.get(
    '/objects',
    asyncHandler(async (_req, res) => {
      res.json({ catalog: await store.catalog() });
    }),
  );
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const map = await store.read(req.params.id);
      // A stored map that breaks the rules still opens (to be repaired); its errors and warnings come with it.
      const { issues, warnings } = validateBattleMap(map, await store.catalog());
      res.json({ map, issues, warnings });
    }),
  );
  router.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id;
      store.fileOf(id); // 400 for an id that is not a plain file name
      const body = req.body as { id?: unknown } | undefined;
      if (!body || typeof body !== 'object' || body.id !== id) throw new GameError('battlemap_id_mismatch', { id }, 400);
      const result = await store.save(body);
      if (!result.map) throw new GameError('battlemap_invalid', { issues: result.issues, warnings: result.warnings }, 422);
      // Warnings (no start, no exit, an unreachable exit...) never block saving.
      res.json({ map: result.map, issues: [], warnings: result.warnings });
    }),
  );
  return router;
}
