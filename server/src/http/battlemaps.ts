import { Router } from 'express';
import { z } from 'zod';
import { MAP_ID_RE } from '../battlemap/core';
import { checkLocationGraph, type GraphLocation } from '../battlemap/graph';
import type { BattleMapStore } from '../battlemap/store';
import { GameError, type LocationDef } from '../engine/types';
import { asyncHandler } from './async';

/**
 * /api/dev/battlemaps: the local battle map editor (/dev/editor). Mounted only when the developer tools are on
 * (never in production; otherwise every route is 404). No user accounts: it is a tool of the local working copy,
 * and it reads and writes only the JSON files of one folder (see BattleMapStore).
 */
const mapId = z.string().max(64).regex(MAP_ID_RE);
/** A set of maps to check as if it were a location (the graph window, before locations.json lists them). */
const graphBody = z.object({ maps: z.array(mapId).min(1).max(32), startMap: mapId, startEntry: z.string().max(64) }).strict();

/** The graph report with what the diagram needs: the maps (entries, portals; null without a valid file) and the start. */
async function graphOf(store: BattleMapStore, location: GraphLocation) {
  const maps = await store.graphMaps(location.maps);
  return {
    graph: checkLocationGraph(location, maps),
    maps: Object.fromEntries(location.maps.map((id) => [id, maps.get(id) ?? null])),
    startMap: location.startMap,
    startEntry: location.startEntry,
  };
}

export function battleMapRouter(store: BattleMapStore, locations: ReadonlyMap<string, LocationDef>): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      res.json({ maps: await store.list() });
    }),
  );
  // Before '/:id' (and `objects`, `containers`, `locations` are reserved map ids anyway).
  router.get(
    '/objects',
    asyncHandler(async (_req, res) => {
      res.json({ catalog: await store.catalog() });
    }),
  );
  router.get(
    '/containers',
    asyncHandler(async (_req, res) => {
      res.json({ catalog: await store.containers() });
    }),
  );
  // The locations with their mode and maps, for the graph window of the editor.
  router.get('/locations', (_req, res) => {
    const list = [...locations.values()].map((l) => ({ id: l.id, mode: l.mode, maps: l.maps ?? [], startMap: l.startMap ?? '', startEntry: l.startEntry ?? '' }));
    res.json({ locations: list });
  });
  // The maps of a location in the `map` mode: unreachable maps and portals that lead nowhere (graph.ts).
  router.get(
    '/graph/:locationId',
    asyncHandler(async (req, res) => {
      const location = locations.get(req.params.locationId);
      if (!location) throw new GameError('location_not_found', { id: req.params.locationId }, 404);
      if (location.mode !== 'map') {
        res.json({ locationId: location.id, mode: location.mode, graph: null });
        return;
      }
      const graph = await graphOf(store, { id: location.id, maps: location.maps ?? [], startMap: location.startMap ?? '', startEntry: location.startEntry ?? '' });
      res.json({ locationId: location.id, mode: location.mode, ...graph });
    }),
  );
  // Any maps of the folder checked together as a location (POST: GET /graph/:id is the location's own).
  router.post(
    '/graph',
    asyncHandler(async (req, res) => {
      const body = graphBody.parse(req.body);
      res.json({ locationId: null, mode: 'map', ...(await graphOf(store, { id: '', ...body })) });
    }),
  );
  // Errors and warnings of a map being edited, without saving it (the editor checks as you work).
  router.post(
    '/validate',
    asyncHandler(async (req, res) => {
      const { issues, warnings } = await store.validate(req.body);
      res.json({ issues, warnings });
    }),
  );
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const map = await store.read(req.params.id);
      // A stored map that breaks the rules still opens (to be repaired); its errors and warnings come with it.
      const { issues, warnings } = await store.validate(map);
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
