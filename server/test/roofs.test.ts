import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectSprites, roofHidden, type BattleCatalog, type BattleMap, type ContainerCatalog } from '../src/battlemap/core';
import { createMap, resizeMap } from '../src/battlemap/edit';
import { addRoof, removeRoof, roofAt } from '../src/battlemap/parts';
import { serializeBattleMap } from '../src/battlemap/serialize';
import { BATTLEMAPS_DIR, CATALOG_FILE, CONTAINERS_FILE, LOOT_TABLES_FILE } from '../src/battlemap/store';
import { validateBattleMap, validateCatalog, validateContainerCatalog, validateLootTables } from '../src/battlemap/validate';

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const catalogResult = validateCatalog(readJson(path.join(BATTLEMAPS_DIR, CATALOG_FILE)));
if (!catalogResult.ok) throw new Error('catalog.json is broken');
const catalog: BattleCatalog = catalogResult.catalog;
const loot = validateLootTables(readJson(LOOT_TABLES_FILE));
if (!loot.ok) throw new Error('loot-tables.json is broken');
const containersResult = validateContainerCatalog(readJson(path.join(BATTLEMAPS_DIR, CONTAINERS_FILE)), loot.tables);
if (!containersResult.ok) throw new Error('containers.json is broken');
const containers: ContainerCatalog = containersResult.catalog;

const blank = (): BattleMap => createMap({ id: 'roof-map', name: 'Roofs', width: 10, height: 8, texture: 'asphalt' });
const roofTexture = catalog.textures.find((t) => t.id.includes('roof'))?.id ?? catalog.textures[0].id;

describe('roofs: the pure rule', () => {
  const roof = { x: 2, y: 3, w: 4, h: 2 };
  it('hides the roof while the hero stands under it, edges included', () => {
    expect(roofHidden(roof, { x: 2, y: 3 })).toBe(true);
    expect(roofHidden(roof, { x: 5, y: 4 })).toBe(true);
    expect(roofHidden(roof, { x: 3, y: 4 })).toBe(true);
  });
  it('shows it while the hero is outside, or nowhere', () => {
    expect(roofHidden(roof, { x: 1, y: 3 })).toBe(false);
    expect(roofHidden(roof, { x: 6, y: 4 })).toBe(false);
    expect(roofHidden(roof, { x: 3, y: 5 })).toBe(false);
    expect(roofHidden(roof, null)).toBe(false);
    expect(roofHidden(roof, undefined)).toBe(false);
  });
  it('works the same with the cell of a hero in a battle (a combatant point)', () => {
    const combatant = { uid: 'hero', x: 4, y: 3, hp: 10 };
    expect(roofHidden(roof, combatant)).toBe(true);
    expect(roofHidden(roof, { ...combatant, y: 0 })).toBe(false);
  });
});

describe('roofs: the map file', () => {
  it('a map without roofs has no roofs field written', () => {
    const json = JSON.parse(serializeBattleMap(blank())) as Record<string, unknown>;
    expect('roofs' in json).toBe(false);
    const r = validateBattleMap(json, catalog, { containers });
    expect(r.ok).toBe(true);
  });

  it('roofs are written, read back and checked', () => {
    const m = addRoof(blank(), { x: 1, y: 1, w: 3, h: 2 }, roofTexture);
    expect(m.roofs).toEqual([{ id: 'roof-1', x: 1, y: 1, w: 3, h: 2, texture: roofTexture }]);
    const text = serializeBattleMap(m);
    const r = validateBattleMap(JSON.parse(text), catalog, { containers });
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    if (r.ok) {
      expect(r.map.roofs).toEqual(m.roofs);
      expect((JSON.parse(serializeBattleMap(r.map)) as BattleMap).roofs).toEqual(m.roofs);
    }
    expect(collectSprites(m, catalog, containers).textures).toContain(roofTexture);
  });

  it('rejects a roof out of the map, with an unknown texture or a duplicate id', () => {
    const base = JSON.parse(serializeBattleMap(blank())) as Record<string, unknown>;
    const codes = (roofs: unknown[]) => {
      const r = validateBattleMap({ ...base, roofs }, catalog, { containers });
      return r.issues.map((i) => i.code);
    };
    expect(codes([{ id: 'a', x: 8, y: 0, w: 3, h: 1, texture: roofTexture }])).toContain('out_of_bounds');
    expect(codes([{ id: 'a', x: 0, y: 0, w: 1, h: 1, texture: 'no-such-texture' }])).toContain('unknown_texture');
    const twin = { id: 'a', x: 0, y: 0, w: 1, h: 1, texture: roofTexture };
    expect(codes([twin, twin]).length).toBeGreaterThan(0);
    expect(codes([{ ...twin, extra: 1 }]).length).toBeGreaterThan(0);
  });
});

describe('roofs: the editor operations', () => {
  it('adds with fresh ids, finds the topmost, removes and drops the empty field', () => {
    let m = addRoof(blank(), { x: 0, y: 0, w: 4, h: 4 }, roofTexture);
    m = addRoof(m, { x: 2, y: 2, w: 2, h: 2 }, roofTexture);
    expect(m.roofs?.map((r) => r.id)).toEqual(['roof-1', 'roof-2']);
    expect(roofAt(m, { x: 3, y: 3 })?.id).toBe('roof-2');
    expect(roofAt(m, { x: 0, y: 0 })?.id).toBe('roof-1');
    expect(roofAt(m, { x: 9, y: 7 })).toBeNull();
    m = removeRoof(m, 'roof-1');
    expect(addRoof(m, { x: 0, y: 0, w: 1, h: 1 }, roofTexture).roofs?.map((r) => r.id)).toEqual(['roof-2', 'roof-1']);
    m = removeRoof(m, 'roof-2');
    expect('roofs' in m).toBe(false);
    expect('roofs' in JSON.parse(serializeBattleMap(m))).toBe(false);
  });

  it('a resize drops the roofs that no longer fit', () => {
    let m = addRoof(blank(), { x: 0, y: 0, w: 2, h: 2 }, roofTexture);
    m = addRoof(m, { x: 7, y: 5, w: 3, h: 3 }, roofTexture);
    const small = resizeMap(m, catalog, 6, 6, 'asphalt', containers);
    expect(small.roofs?.map((r) => r.id)).toEqual(['roof-1']);
  });
});

describe('roofs: the depot yard', () => {
  it('the warehouse roof is a roof now, with plain ground under it', () => {
    const r = validateBattleMap(readJson(path.join(BATTLEMAPS_DIR, 'depot-yard.json')), catalog, { containers });
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    if (!r.ok) return;
    const roof = r.map.roofs?.find((x) => x.id === 'roof-warehouse');
    expect(roof).toBeDefined();
    if (!roof) return;
    for (let y = roof.y; y < roof.y + roof.h; y++) for (let x = roof.x; x < roof.x + roof.w; x++) expect(r.map.ground[y][x]).not.toBe(roof.texture);
  });
});
