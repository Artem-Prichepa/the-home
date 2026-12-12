/**
 * Editing the exploration parts of a battle map (format v2) in the editor (/dev/editor): entries, portals,
 * containers, locks, the settings of enemy groups and cell overrides, plus what the editor needs around them
 * (what stands on a cell, which ids repeat, where a validator issue points). Pure functions like ./edit: each
 * returns a new map and never changes its input; an operation that cannot apply returns the same map object (the
 * editor then adds no undo step). The placing rules are the validator's (./validate): a container or a portal never
 * stands on a solid object or on another container, and everything stays inside the map.
 */
import {
  catalogIndex,
  containerIndex,
  footprint,
  inBounds,
  LOCK_METHODS,
  MAP_ID_RE,
  objectAt,
  objectCells,
  rectCells,
  rectInMap,
  SPAWN_BEHAVIORS,
  ZONE_EXIT,
  type BattleCatalog,
  type BattleMap,
  type CellOverride,
  type ContainerCatalog,
  type Lock,
  type MapContainer,
  type MapEntry,
  type MapPortal,
  type MapRoof,
  type Point,
  type Rot,
  type SpawnBehavior,
  type SpawnPoint,
} from './core';

/** What the editor can select besides ground: a placed object, a container, a portal or an entry (by index). */
export const PART_KINDS = ['object', 'container', 'portal', 'entry'] as const;
export type PartKind = (typeof PART_KINDS)[number];
export interface PartRef {
  kind: PartKind;
  index: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Portals are at most this many cells wide or high (a broad gate, a staircase). */
export const PORTAL_MAX = 8;

const entriesOf = (map: BattleMap): MapEntry[] => map.entries ?? [];
const portalsOf = (map: BattleMap): MapPortal[] => map.portals ?? [];
const containersOf = (map: BattleMap): MapContainer[] => map.containers ?? [];
const sameCell = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const inRect = (r: Rect, p: Point) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

// ---------- ids ----------

/** An id the map format accepts for an entry, a portal or a container (a slug of at most 64 characters). */
export const validPartId = (id: string): boolean => id.length > 0 && id.length <= 64 && MAP_ID_RE.test(id);

/** `<prefix><n>` with the smallest n >= 1 not taken (`entry-` gives `entry-1`, `c` gives `c1`). */
export function nextId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Ids that occur more than once in a list (the editor marks those fields; the validator refuses to save them). */
export function duplicateIds(list: readonly { id: string }[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { id } of list) (seen.has(id) ? twice : seen).add(id);
  return twice;
}

// ---------- what stands where ----------

/** The footprint of a container on the map, or null for an unknown type. */
export function containerRect(box: MapContainer, containers: ContainerCatalog): Rect | null {
  const def = containerIndex(containers).get(box.type);
  if (!def) return null;
  const { w, h } = footprint(def, box.rot);
  return { x: box.x, y: box.y, w, h };
}

/** Cells covered by solid objects (impassable in their drawn state) or by containers, except the container `skip`. */
function blockedCells(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, skip = -1): Set<string> {
  const out = new Set<string>();
  const index = catalogIndex(catalog);
  for (const obj of map.objects) {
    const def = index.objects.get(obj.id);
    if (!def || def.passable) continue;
    for (const c of objectCells(obj, def)) out.add(`${c.x},${c.y}`);
  }
  containersOf(map).forEach((box, i) => {
    const r = i === skip ? null : containerRect(box, containers);
    if (r) for (const c of rectCells(r.x, r.y, r.w, r.h)) out.add(`${c.x},${c.y}`);
  });
  return out;
}

export type PlaceProblem = 'unknown' | 'out_of_bounds' | 'overlap';

/** Why a rectangle cannot hold a portal or a container (the cells must be inside and free), or null. */
export function rectProblem(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, r: Rect, skipContainer = -1): PlaceProblem | null {
  if (!rectInMap(map, r)) return 'out_of_bounds';
  const blocked = blockedCells(map, catalog, containers, skipContainer);
  return rectCells(r.x, r.y, r.w, r.h).some((c) => blocked.has(`${c.x},${c.y}`)) ? 'overlap' : null;
}

/** Why a container (as it would stand) cannot be placed, or null; `skip` is its own index when it moves or turns. */
export function containerProblem(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, box: MapContainer, skip = -1): PlaceProblem | null {
  const r = containerRect(box, containers);
  return r ? rectProblem(map, catalog, containers, r, skip) : 'unknown';
}

/**
 * The topmost part on a cell for selecting: an entry, then a container, then an object, then a portal (portals
 * are large and lie under everything).
 */
export function partAt(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, x: number, y: number): PartRef | null {
  const p = { x, y };
  const entry = entriesOf(map).findIndex((e) => sameCell(e, p));
  if (entry >= 0) return { kind: 'entry', index: entry };
  const list = containersOf(map);
  for (let i = list.length - 1; i >= 0; i--) {
    const r = containerRect(list[i], containers);
    if (r ? inRect(r, p) : sameCell(list[i], p)) return { kind: 'container', index: i };
  }
  const obj = objectAt(map, catalog, x, y);
  if (obj >= 0) return { kind: 'object', index: obj };
  const portals = portalsOf(map);
  for (let i = portals.length - 1; i >= 0; i--) if (inRect(portals[i], p)) return { kind: 'portal', index: i };
  return null;
}

/** The part a reference names, or undefined when it no longer exists (after an undo, say). */
export function partOf(map: BattleMap, ref: PartRef): MapEntry | MapPortal | MapContainer | BattleMap['objects'][number] | undefined {
  switch (ref.kind) {
    case 'object':
      return map.objects[ref.index];
    case 'container':
      return containersOf(map)[ref.index];
    case 'portal':
      return portalsOf(map)[ref.index];
    case 'entry':
      return entriesOf(map)[ref.index];
  }
}

// ---------- entries ----------

/** A new entry on the cell with the next free `entry-<n>` id; refused outside the map or on another entry. */
export function placeEntry(map: BattleMap, x: number, y: number): BattleMap {
  const entries = entriesOf(map);
  if (!inBounds(map, x, y) || entries.some((e) => sameCell(e, { x, y }))) return map;
  return { ...map, entries: [...entries, { id: nextId('entry-', entries.map((e) => e.id)), x, y }] };
}

export function moveEntry(map: BattleMap, index: number, x: number, y: number): BattleMap {
  const entries = entriesOf(map);
  const e = entries[index];
  if (!e || !inBounds(map, x, y) || sameCell(e, { x, y }) || entries.some((o, i) => i !== index && sameCell(o, { x, y }))) return map;
  return { ...map, entries: entries.map((o, i) => (i === index ? { ...o, x, y } : o)) };
}

export function removeEntry(map: BattleMap, index: number): BattleMap {
  const entries = entriesOf(map);
  if (!entries[index]) return map;
  return { ...map, entries: entries.filter((_, i) => i !== index) };
}

/** A new id for an entry (any text is kept, so the field can be typed; the editor marks bad and repeated ones). */
export function setEntryId(map: BattleMap, index: number, id: string): BattleMap {
  const entries = entriesOf(map);
  if (!entries[index] || entries[index].id === id) return map;
  return { ...map, entries: entries.map((e, i) => (i === index ? { ...e, id } : e)) };
}

// ---------- portals ----------

/** A new portal of `w x h` cells with its corner on the cell, leading out to the Zone map until a target is chosen. */
export function placePortal(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, x: number, y: number, w = 1, h = 1): BattleMap {
  const r = { x, y, w, h };
  if (w < 1 || h < 1 || w > PORTAL_MAX || h > PORTAL_MAX || rectProblem(map, catalog, containers, r)) return map;
  const portals = portalsOf(map);
  const portal: MapPortal = { id: nextId('portal-', portals.map((p) => p.id)), ...r, to: { map: ZONE_EXIT, entry: 'zone' } };
  return { ...map, portals: [...portals, portal] };
}

function replacePortal(map: BattleMap, index: number, next: MapPortal): BattleMap {
  return { ...map, portals: portalsOf(map).map((p, i) => (i === index ? next : p)) };
}

/** Moves or resizes a portal; refused when the new rectangle is not free or not inside the map. */
export function setPortalRect(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, index: number, r: Partial<Rect>): BattleMap {
  const p = portalsOf(map)[index];
  if (!p) return map;
  const next = { x: r.x ?? p.x, y: r.y ?? p.y, w: r.w ?? p.w, h: r.h ?? p.h };
  if (next.x === p.x && next.y === p.y && next.w === p.w && next.h === p.h) return map;
  if (next.w < 1 || next.h < 1 || next.w > PORTAL_MAX || next.h > PORTAL_MAX || rectProblem(map, catalog, containers, next)) return map;
  return replacePortal(map, index, { ...p, ...next });
}

export function removePortal(map: BattleMap, index: number): BattleMap {
  const portals = portalsOf(map);
  if (!portals[index]) return map;
  return { ...map, portals: portals.filter((_, i) => i !== index) };
}

/**
 * Id, caption and target of a portal. An empty caption removes it; a target of ZONE_EXIT gets the entry `zone`
 * (unused, but the format wants one).
 */
export function setPortalInfo(map: BattleMap, index: number, info: { id?: string; label?: string; to?: { map: string; entry: string } }): BattleMap {
  const p = portalsOf(map)[index];
  if (!p) return map;
  const id = info.id ?? p.id;
  const label = info.label === undefined ? p.label : info.label.trim() || undefined;
  const to = info.to ? (info.to.map === ZONE_EXIT ? { map: ZONE_EXIT, entry: 'zone' } : { ...info.to }) : p.to;
  if (id === p.id && label === p.label && to.map === p.to.map && to.entry === p.to.entry) return map;
  const { label: _old, ...rest } = p;
  return replacePortal(map, index, label === undefined ? { ...rest, id, to } : { ...rest, id, label, to });
}

// ---------- containers ----------

/** A container of a catalog type, its corner on the cell, id `c<n>`, with the type's standard lock (if it has one). */
export function placeContainer(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, type: string, x: number, y: number, rot: Rot = 0): BattleMap {
  const def = containerIndex(containers).get(type);
  if (!def) return map;
  const list = containersOf(map);
  const box: MapContainer = { id: nextId('c', list.map((c) => c.id)), type, x, y, rot };
  if (def.lockDefault) box.lock = { ...def.lockDefault, methods: [...def.lockDefault.methods] };
  if (containerProblem(map, catalog, containers, box)) return map;
  return { ...map, containers: [...list, box] };
}

function replaceContainer(map: BattleMap, index: number, next: MapContainer): BattleMap {
  return { ...map, containers: containersOf(map).map((c, i) => (i === index ? next : c)) };
}

/** Moves a container (its corner to the cell); refused when it would not fit or would stand on something. */
export function moveContainer(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, index: number, x: number, y: number): BattleMap {
  const box = containersOf(map)[index];
  if (!box || (box.x === x && box.y === y)) return map;
  const next = { ...box, x, y };
  return containerProblem(map, catalog, containers, next, index) ? map : replaceContainer(map, index, next);
}

/** Turns a container by 90 degrees (a 2x1 one becomes 1x2); refused when the turned footprint is not free. */
export function rotateContainer(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, index: number): BattleMap {
  const box = containersOf(map)[index];
  if (!box) return map;
  const next = { ...box, rot: ((box.rot + 90) % 360) as Rot };
  return containerProblem(map, catalog, containers, next, index) ? map : replaceContainer(map, index, next);
}

export function removeContainer(map: BattleMap, index: number): BattleMap {
  const list = containersOf(map);
  if (!list[index]) return map;
  return { ...map, containers: list.filter((_, i) => i !== index) };
}

export function setContainerId(map: BattleMap, index: number, id: string): BattleMap {
  const box = containersOf(map)[index];
  if (!box || box.id === id) return map;
  return replaceContainer(map, index, { ...box, id });
}

// ---------- duplicates ----------

/**
 * A copy of an object or a container one cell to the right (or below, or left, whichever is free first). A copied
 * object gets no `uid` (saving gives it a new one; the original keeps its own); a container gets a new id.
 */
export function duplicatePart(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, ref: PartRef): BattleMap {
  const offsets: Point[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 0, y: -1 },
  ];
  if (ref.kind === 'object') {
    const obj = map.objects[ref.index];
    const def = obj && catalogIndex(catalog).objects.get(obj.id);
    if (!obj || !def) return map;
    const { uid: _uid, ...rest } = obj;
    const { w, h } = footprint(def, obj.rot);
    for (const d of offsets) {
      const copy = { ...rest, x: obj.x + d.x * w, y: obj.y + d.y * h };
      if (copy.lock) copy.lock = { ...copy.lock, methods: [...copy.lock.methods] };
      if (!rectInMap(map, { x: copy.x, y: copy.y, w, h })) continue;
      if (!def.passable && rectProblem(map, catalog, containers, { x: copy.x, y: copy.y, w, h })) continue;
      return { ...map, objects: [...map.objects, copy] };
    }
    return map;
  }
  if (ref.kind === 'container') {
    const list = containersOf(map);
    const box = list[ref.index];
    const r = box && containerRect(box, containers);
    if (!box || !r) return map;
    for (const d of offsets) {
      const copy: MapContainer = { ...box, id: nextId('c', list.map((c) => c.id)), x: box.x + d.x * r.w, y: box.y + d.y * r.h };
      if (box.lock) copy.lock = { ...box.lock, methods: [...box.lock.methods] };
      if (!containerProblem(map, catalog, containers, copy)) return { ...map, containers: [...list, copy] };
    }
  }
  return map;
}

// ---------- locks ----------

/**
 * A lock as the editor stores it: the methods in the standard order without repeats, the key id only with the
 * `key` method. The dc is kept as typed: `lockProblem` (./core) tells the editor what is still wrong, and the
 * validator refuses to save a bad one.
 */
export function normalizeLock(lock: Lock): Lock {
  const methods = LOCK_METHODS.filter((m) => lock.methods.includes(m));
  const keyId = methods.includes('key') ? (lock.keyId ?? '').trim() : '';
  return keyId ? { dc: lock.dc, methods, keyId } : { dc: lock.dc, methods };
}

/** Whether a part can have a lock: a container, a portal, or an openable object (a door, a window, a gate). */
export function canLock(map: BattleMap, catalog: BattleCatalog, ref: PartRef): boolean {
  if (ref.kind === 'object') {
    const obj = map.objects[ref.index];
    return !!obj && !!catalogIndex(catalog).objects.get(obj.id)?.openable;
  }
  return ref.kind !== 'entry' && !!partOf(map, ref);
}

const sameLock = (a: Lock | undefined, b: Lock | undefined) =>
  a === b || (!!a && !!b && a.dc === b.dc && a.keyId === b.keyId && a.methods.length === b.methods.length && a.methods.every((m, i) => m === b.methods[i]));

/** Sets (normalized) or removes (`null`) the lock of a part that can have one. */
export function setLock(map: BattleMap, catalog: BattleCatalog, ref: PartRef, lock: Lock | null): BattleMap {
  if (!canLock(map, catalog, ref)) return map;
  const part = partOf(map, ref) as { lock?: Lock };
  const next = lock ? normalizeLock(lock) : undefined;
  if (sameLock(part.lock, next)) return map;
  const { lock: _old, ...rest } = part;
  const changed = next ? { ...rest, lock: next } : rest;
  switch (ref.kind) {
    case 'object':
      return { ...map, objects: map.objects.map((o, i) => (i === ref.index ? (changed as BattleMap['objects'][number]) : o)) };
    case 'container':
      return replaceContainer(map, ref.index, changed as MapContainer);
    default:
      return replacePortal(map, ref.index, changed as MapPortal);
  }
}

// ---------- enemy groups ----------

export interface GroupSettings {
  behavior?: SpawnBehavior;
  alertRadius?: number;
}

/** Alert radius of a group: whole cells in this range. */
export const ALERT_RADIUS = { min: 1, max: 48 } as const;

/** The settings of a group: from its first spawn that has them. */
export function groupSettings(map: BattleMap, group: number): GroupSettings {
  const spawns = map.zones.enemySpawn.filter((s) => s.group === group);
  const out: GroupSettings = {};
  const behavior = spawns.find((s) => s.behavior)?.behavior;
  const alertRadius = spawns.find((s) => s.alertRadius !== undefined)?.alertRadius;
  if (behavior) out.behavior = behavior;
  if (alertRadius !== undefined) out.alertRadius = alertRadius;
  return out;
}

/** The group numbers used on the map, with how many spawns each has, sorted. */
export function enemyGroups(map: BattleMap): { group: number; spawns: number }[] {
  const counts = new Map<number, number>();
  for (const s of map.zones.enemySpawn) if (s.group !== undefined) counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0] - b[0]).map(([group, spawns]) => ({ group, spawns }));
}

function withSettings(spawn: SpawnPoint, settings: GroupSettings): SpawnPoint {
  const { behavior: _b, alertRadius: _r, ...rest } = spawn;
  const out: SpawnPoint = { ...rest };
  if (settings.behavior) out.behavior = settings.behavior;
  if (settings.alertRadius !== undefined) out.alertRadius = settings.alertRadius;
  return out;
}

/**
 * Gives every spawn of the group the same behaviour and alert radius (an absent field is removed from all of them,
 * so the game's defaults apply). An unknown behaviour or a radius out of range is refused.
 */
export function setGroupSettings(map: BattleMap, group: number, settings: GroupSettings): BattleMap {
  if (settings.behavior && !(SPAWN_BEHAVIORS as readonly string[]).includes(settings.behavior)) return map;
  const r = settings.alertRadius;
  if (r !== undefined && (!Number.isInteger(r) || r < ALERT_RADIUS.min || r > ALERT_RADIUS.max)) return map;
  let changed = false;
  const enemySpawn = map.zones.enemySpawn.map((s) => {
    if (s.group !== group) return s;
    const next = withSettings(s, settings);
    if (next.behavior !== s.behavior || next.alertRadius !== s.alertRadius) changed = true;
    return next;
  });
  return changed ? { ...map, zones: { ...map.zones, enemySpawn } } : map;
}

/** A spawn mark for a group carries the group's settings (so all its cells stay alike). */
export const spawnOfGroup = (map: BattleMap, x: number, y: number, group: number): SpawnPoint => withSettings({ x, y, group }, groupSettings(map, group));

// ---------- cell overrides ----------

/** The fields of an override the cell tool sets; an absent field keeps what the ground and objects give. */
export type CellPatch = Omit<CellOverride, 'x' | 'y'>;
const CELL_FIELDS = ['passable', 'blocksLos', 'cover', 'difficult', 'hazard'] as const;

function cleanPatch(patch: CellPatch): CellPatch {
  const out: CellPatch = {};
  for (const key of CELL_FIELDS) {
    const v = patch[key];
    if (v === undefined || (key === 'hazard' && typeof v === 'string' && !v.trim())) continue;
    (out as Record<string, unknown>)[key] = key === 'hazard' ? String(v).trim() : v;
  }
  return out;
}

const samePatch = (a: CellPatch, b: CellPatch) => CELL_FIELDS.every((k) => a[k] === b[k]);

/** Sets the override of one cell to exactly `patch` (an empty patch removes the override). */
export function setCell(map: BattleMap, x: number, y: number, patch: CellPatch): BattleMap {
  return fillCells(map, { x, y }, { x, y }, patch);
}

/** Sets the override of every cell of the rectangle between two corners (any order) to `patch`; one map. */
export function fillCells(map: BattleMap, a: Point, b: Point, patch: CellPatch): BattleMap {
  const clean = cleanPatch(patch);
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const x1 = Math.min(map.width - 1, Math.max(a.x, b.x));
  const y1 = Math.min(map.height - 1, Math.max(a.y, b.y));
  if (x0 > x1 || y0 > y1) return map;
  const inside = (c: Point) => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1;
  const changed = rectCells(x0, y0, x1 - x0 + 1, y1 - y0 + 1).some((p) => {
    const old = map.cells.find((c) => sameCell(c, p));
    return old ? !samePatch(cleanPatch(old), clean) : Object.keys(clean).length > 0;
  });
  if (!changed) return map;
  const kept = map.cells.filter((c) => !inside(c));
  const added = Object.keys(clean).length ? rectCells(x0, y0, x1 - x0 + 1, y1 - y0 + 1).map((p) => ({ x: p.x, y: p.y, ...clean })) : [];
  return { ...map, cells: [...kept, ...added] };
}

/** The override of a cell without its position (empty when the cell has none). */
export function cellPatchAt(map: BattleMap, x: number, y: number): CellPatch {
  const c = map.cells.find((o) => o.x === x && o.y === y);
  return c ? cleanPatch(c) : {};
}

// ---------- keeping the map consistent ----------

/** Entries, portals and containers that touch the cell (the eraser takes them along with the objects). */
export function removePartsAt(map: BattleMap, containers: ContainerCatalog, x: number, y: number): BattleMap {
  const p = { x, y };
  const entries = entriesOf(map).filter((e) => !sameCell(e, p));
  const portals = portalsOf(map).filter((r) => !inRect(r, p));
  const boxes = containersOf(map).filter((c) => {
    const r = containerRect(c, containers);
    return !(r ? inRect(r, p) : sameCell(c, p));
  });
  if (entries.length === entriesOf(map).length && portals.length === portalsOf(map).length && boxes.length === containersOf(map).length) return map;
  return { ...map, entries, portals, containers: boxes };
}

/** What a smaller map loses, by kind (the editor asks before resizing when any count is above zero). */
export interface ResizeLosses {
  objects: number;
  containers: number;
  portals: number;
  entries: number;
  spawns: number;
  marks: number;
  cells: number;
}

/** Entries, portals and containers that would no longer lie wholly inside a map of the new size are dropped. */
export function pruneParts(map: BattleMap, containers: ContainerCatalog, width: number, height: number): BattleMap {
  const size = { width, height };
  const entries = entriesOf(map).filter((e) => inBounds(size, e.x, e.y));
  const portals = portalsOf(map).filter((p) => rectInMap(size, p));
  const boxes = containersOf(map).filter((c) => {
    const r = containerRect(c, containers);
    return r ? rectInMap(size, r) : inBounds(size, c.x, c.y);
  });
  const parts: Partial<BattleMap> = {};
  if (map.entries) parts.entries = entries;
  if (map.portals) parts.portals = portals;
  if (map.containers) parts.containers = boxes;
  if (map.roofs) parts.roofs = map.roofs.filter((r) => rectInMap(size, r));
  return { ...map, ...parts };
}

// ---------- roofs ----------

export const roofsOf = (map: Pick<BattleMap, 'roofs'>): MapRoof[] => map.roofs ?? [];

/** The roofs with one more (its id: `roof-<n>`, the smallest n not taken); the last one drawn is on top. */
export function addRoof(map: BattleMap, rect: { x: number; y: number; w: number; h: number }, texture: string): BattleMap {
  const taken = new Set(roofsOf(map).map((r) => r.id));
  let n = 1;
  while (taken.has(`roof-${n}`)) n++;
  return { ...map, roofs: [...roofsOf(map), { id: `roof-${n}`, x: rect.x, y: rect.y, w: rect.w, h: rect.h, texture }] };
}

/** The map without the roof `id`; with no roof left the field goes too (an empty list is never written). */
export function removeRoof(map: BattleMap, id: string): BattleMap {
  const roofs = roofsOf(map).filter((r) => r.id !== id);
  const { roofs: _old, ...rest } = map;
  return roofs.length ? { ...rest, roofs } : rest;
}

/** The topmost roof over a cell, or null. */
export function roofAt(map: Pick<BattleMap, 'roofs'>, p: Point): MapRoof | null {
  return [...roofsOf(map)].reverse().find((r) => inRect(r, p)) ?? null;
}

/** How many things of each kind a resize to `width x height` drops (all zero when the map only grows). */
export function resizeLosses(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog, width: number, height: number): ResizeLosses {
  const size = { width, height };
  const inside = (p: Point) => inBounds(size, p.x, p.y);
  const index = catalogIndex(catalog);
  const pruned = pruneParts(map, containers, width, height);
  return {
    objects: map.objects.filter((o) => {
      const def = index.objects.get(o.id);
      const { w, h } = def ? footprint(def, o.rot) : { w: 1, h: 1 };
      return !rectInMap(size, { x: o.x, y: o.y, w, h });
    }).length,
    containers: containersOf(map).length - containersOf(pruned).length,
    portals: portalsOf(map).length - portalsOf(pruned).length,
    entries: entriesOf(map).length - entriesOf(pruned).length,
    spawns: map.zones.enemySpawn.filter((p) => !inside(p)).length,
    marks: [...map.zones.playerStart, ...map.zones.exit].filter((p) => !inside(p)).length,
    cells: map.cells.filter((c) => !inside(c)).length,
  };
}

export const totalLosses = (l: ResizeLosses): number => Object.values(l).reduce((a, b) => a + b, 0);

// ---------- validator issues on the map ----------

export interface IssueTarget {
  /** The cell to show. */
  cell: Point | null;
  /** The part to select, when the issue names one. */
  part: PartRef | null;
}

const PATH_KIND: Record<string, PartKind> = { objects: 'object', containers: 'container', portals: 'portal', entries: 'entry' };

/**
 * Where a validator issue (`path` like `portals.2.to`, `zones.enemySpawn.0`, `cells.4`; `params.x/y`) points on the
 * map: the editor scrolls there and selects the part. Both null for map-wide issues (`entries`, `id`).
 */
export function issueTarget(map: BattleMap, issue: { path: string; params?: Record<string, unknown> }): IssueTarget {
  const params = issue.params ?? {};
  const fromParams = typeof params.x === 'number' && typeof params.y === 'number' ? { x: params.x, y: params.y } : null;
  const [head, second, third] = issue.path.split('.');
  const kind = PATH_KIND[head];
  if (kind && /^\d+$/.test(second ?? '')) {
    const ref: PartRef = { kind, index: Number(second) };
    const part = partOf(map, ref);
    if (part) return { cell: fromParams ?? { x: part.x, y: part.y }, part: ref };
  }
  if (head === 'zones' && /^\d+$/.test(third ?? '')) {
    const p = (map.zones as unknown as Record<string, Point[] | undefined>)[second]?.[Number(third)];
    if (p) return { cell: { x: p.x, y: p.y }, part: null };
  }
  if (head === 'cells' && /^\d+$/.test(second ?? '')) {
    const c = map.cells[Number(second)];
    if (c) return { cell: { x: c.x, y: c.y }, part: null };
  }
  if (head === 'ground' && /^\d+$/.test(second ?? '') && /^\d+$/.test(third ?? '')) return { cell: { x: Number(third), y: Number(second) }, part: null };
  return { cell: fromParams, part: null };
}
