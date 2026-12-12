/**
 * The map as the client may see it, to draw it: everything a player must not know is left out. That is the lock of an
 * object, a container or a portal (its difficulty and methods come in the exploration view, per lock), the loot
 * placed in a container, and where the enemies spawn.
 */
import type { BattleMap, MapContainer, MapObject, MapPortal, MapZones } from '../../battlemap/core';

export type PublicObject = Omit<MapObject, 'lock'>;
export type PublicContainer = Omit<MapContainer, 'lock' | 'items'>;
export type PublicPortal = Omit<MapPortal, 'lock'>;

export interface PublicMap extends Omit<BattleMap, 'objects' | 'containers' | 'portals' | 'zones'> {
  objects: PublicObject[];
  containers: PublicContainer[];
  portals: PublicPortal[];
  zones: Omit<MapZones, 'enemySpawn'>;
}

export function publicMap(map: BattleMap): PublicMap {
  const { objects, containers, portals, zones, ...rest } = map;
  return {
    ...rest,
    objects: objects.map(({ lock: _lock, ...o }) => o),
    containers: (containers ?? []).map(({ lock: _lock, items: _items, ...c }) => c),
    portals: (portals ?? []).map(({ lock: _lock, ...p }) => p),
    zones: { playerStart: zones.playerStart, exit: zones.exit },
  };
}
