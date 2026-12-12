import { describe, expect, it } from 'vitest';
import type { BattleMap } from '../src/battlemap/core';
import { publicMap } from '../src/engine/explore/publicMap';

const lock = { methods: ['lockpick' as const], dc: 15 };

const map: BattleMap = {
  version: 2,
  id: 'sample',
  name: 'Sample',
  tags: [],
  width: 4,
  height: 4,
  ground: Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => 'asphalt')),
  objects: [
    { id: 'door-oak-h', uid: 'door-1', x: 1, y: 1, rot: 0, lock },
    { id: 'crate-wood', uid: 'crate-1', x: 2, y: 2, rot: 0 },
  ],
  entries: [{ id: 'start', x: 0, y: 0 }],
  portals: [{ id: 'out', x: 3, y: 3, w: 1, h: 1, to: { map: '$zone', entry: '' }, lock }],
  containers: [{ id: 'box', type: 'box-small', x: 0, y: 3, rot: 0, lock, items: [{ itemId: 'bandage', qty: 2 }] }],
  cells: [],
  zones: {
    playerStart: [{ x: 0, y: 0 }],
    enemySpawn: [{ x: 3, y: 0, group: 1, enemy: 'gnasher', behavior: 'sleep' } as never],
    exit: [{ x: 3, y: 3 }],
  },
};

describe('publicMap', () => {
  const shown = publicMap(map);

  it('leaves out locks, placed loot and enemy spawns', () => {
    expect(JSON.stringify(shown)).not.toContain('lockpick');
    expect(JSON.stringify(shown)).not.toContain('bandage');
    expect(shown.zones).toEqual({ playerStart: [{ x: 0, y: 0 }], exit: [{ x: 3, y: 3 }] });
    expect('lock' in shown.objects[0]).toBe(false);
    expect('lock' in shown.portals![0]).toBe(false);
  });

  it('keeps what is needed to draw the map', () => {
    expect(shown.objects.map((o) => o.uid)).toEqual(['door-1', 'crate-1']);
    expect(shown.containers).toEqual([{ id: 'box', type: 'box-small', x: 0, y: 3, rot: 0 }]);
    expect(shown.portals).toEqual([{ id: 'out', x: 3, y: 3, w: 1, h: 1, to: { map: '$zone', entry: '' } }]);
    expect(shown.width).toBe(4);
    expect(shown.ground).toEqual(map.ground);
  });

  it('does not change the map it was given', () => {
    expect(map.objects[0].lock).toEqual(lock);
    expect(map.containers![0].items).toHaveLength(1);
  });
});
