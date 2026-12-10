import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildContent, loadBalance, loadRawContent, validateContent } from '../src/content/loader';
import { seedCatalog } from '../src/db/seed';
import { PrismaCatalogRepository } from '../src/repo/prisma/catalog';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';

const raw = loadRawContent();

describe('seed', () => {
  const balance = loadBalance();

  it('content files are structurally valid', () => {
    expect(validateContent(buildContent(raw, balance))).toEqual([]);
  });

  it('has 12 locations: 2 hubs and 10 points with 3-6 spots', () => {
    expect(raw.locations).toHaveLength(12);
    expect(raw.locations.filter((l) => l.kind === 'hub')).toHaveLength(2);
    const points = raw.locations.filter((l) => l.kind === 'point');
    expect(points).toHaveLength(10);
    // The mine was redrawn with three spots (shaft, bones, eggs); the others keep 4-6.
    expect(points.find((p) => p.id === 'mine')?.spots.map((s) => s.id)).toEqual(['shaft', 'bones', 'eggs']);
    for (const p of points) {
      expect(p.spots.length).toBeGreaterThanOrEqual(3);
      expect(p.spots.length).toBeLessThanOrEqual(6);
      expect(p.danger).toBeGreaterThanOrEqual(1);
      expect(p.danger).toBeLessThanOrEqual(4);
    }
    for (const hub of raw.locations.filter((l) => l.kind === 'hub')) {
      expect(hub.spots.map((s) => s.npc).sort()).toEqual(['doctor', 'exit', 'rest', 'trader']);
    }
  });

  it('has 22 unique links and every road takes at least an hour', () => {
    expect(raw.links).toHaveLength(22);
    const keys = new Set(raw.links.map((l) => [l.a, l.b].sort().join('-')));
    expect(keys.size).toBe(22);
    for (const l of raw.links) {
      expect(l.hours).toBeGreaterThanOrEqual(1);
      expect(l.hours).toBe(Math.max(1, Math.round(l.distance / balance.map.distancePerHour)));
    }
  });

  it('every point has 2-3 scenarios and anomalies have an anomaly scenario', () => {
    for (const p of raw.locations.filter((l) => l.kind === 'point')) {
      const list = raw.scenarios.filter((s) => s.location === p.id);
      expect(list.length, p.id).toBeGreaterThanOrEqual(2);
      expect(list.length, p.id).toBeLessThanOrEqual(3);
      if (p.type === 'anomaly') expect(list.some((s) => s.anomaly), p.id).toBe(true);
    }
  });

  it('has the required minimum of enemies, weapons, armor and artifacts', () => {
    expect(raw.enemies.filter((e) => e.kind === 'mutants').length).toBeGreaterThanOrEqual(4);
    expect(raw.enemies.filter((e) => e.kind === 'mercs').length).toBeGreaterThanOrEqual(3);
    expect(raw.items.filter((i) => i.type === 'weapon').length).toBeGreaterThanOrEqual(5);
    expect(raw.items.filter((i) => i.type === 'armor').length).toBeGreaterThanOrEqual(4);
    const artifacts = raw.items.filter((i) => i.type === 'artifact');
    expect(artifacts.length).toBeGreaterThanOrEqual(6);
    for (const a of artifacts) expect(Object.keys(a.malus ?? {}).length, a.id).toBeGreaterThan(0);
    for (const kind of ['mutants', 'mercs', 'allies']) {
      const road = raw.events.filter((e) => e.context === 'road' && e.kind === kind);
      expect(road.length, kind).toBeGreaterThanOrEqual(3);
    }
  });

});

describe.skipIf(!TEST_DATABASE_URL)('seed in PostgreSQL', () => {
  let pgDb: TestDatabase;
  beforeAll(async () => {
    pgDb = await createTestDatabase('seed');
  }, 60_000);
  afterAll(async () => {
    await pgDb?.drop();
  });

  it('is idempotent and round-trips through the database unchanged', async () => {
    const { db } = pgDb;
    await seedCatalog(db, raw);
    await seedCatalog(db, raw);
    expect(await db.location.count()).toBe(12);
    expect(await db.locationLink.count()).toBe(22);
    expect((await db.locationLink.aggregate({ _min: { hours: true } }))._min.hours).toBeGreaterThanOrEqual(1);
    expect(await new PrismaCatalogRepository(db).loadAll()).toEqual(raw);
  });

  it('stores the mode of a location: plan by default, the depot and any other map-mode location with its maps read back unchanged', async () => {
    const { db } = pgDb;
    // locations.json: the depot is the one map location (step 7 of the sublocations).
    const modes = await db.location.findMany({ select: { id: true, mode: true }, orderBy: { id: 'asc' } });
    expect(modes.filter((l) => l.mode === 'map').map((l) => l.id)).toEqual(['depot']);
    const mapped = {
      ...raw,
      locations: raw.locations.map((l, i) => (i === 2 ? { ...l, mode: 'map' as const, maps: ['yard', 'hall'], startMap: 'yard', startEntry: 'gate' } : l)),
    };
    await seedCatalog(db, mapped);
    expect(await new PrismaCatalogRepository(db).loadAll()).toEqual(mapped);
    await seedCatalog(db, raw);
    expect(await new PrismaCatalogRepository(db).loadAll()).toEqual(raw);
  });

  it('the database itself refuses a road shorter than an hour (CHECK constraint of the migration)', async () => {
    const [a, b] = raw.locations;
    await expect(pgDb.db.locationLink.create({ data: { aId: a.id, bId: b.id, distance: 1, hours: 0, sort: 99 } })).rejects.toThrow();
  });
});
