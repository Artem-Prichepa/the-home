import { describe, expect, it } from 'vitest';
import { buildContent, loadBalance, loadRawContent, validateContent } from '../src/content/loader';
import { openDatabase } from '../src/db/database';
import { seedCatalog } from '../src/db/seed';
import { SqliteCatalogRepository } from '../src/repo/sqlite/catalog';

describe('seed', () => {
  const raw = loadRawContent();
  const balance = loadBalance();

  it('content files are structurally valid', () => {
    expect(validateContent(buildContent(raw, balance))).toEqual([]);
  });

  it('has 12 locations: 2 hubs and 10 points with 4-6 spots', () => {
    expect(raw.locations).toHaveLength(12);
    expect(raw.locations.filter((l) => l.kind === 'hub')).toHaveLength(2);
    const points = raw.locations.filter((l) => l.kind === 'point');
    expect(points).toHaveLength(10);
    for (const p of points) {
      expect(p.spots.length).toBeGreaterThanOrEqual(4);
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

  it('is idempotent and round-trips through SQLite unchanged', () => {
    const db = openDatabase(':memory:');
    seedCatalog(db, raw);
    seedCatalog(db, raw);
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    expect(count('locations')).toBe(12);
    expect(count('location_links')).toBe(22);
    expect((db.prepare('SELECT MIN(hours) AS h FROM location_links').get() as { h: number }).h).toBeGreaterThanOrEqual(1);
    const fromDb = new SqliteCatalogRepository(db).loadAll();
    expect(fromDb).toEqual(raw);
    db.close();
  });
});
