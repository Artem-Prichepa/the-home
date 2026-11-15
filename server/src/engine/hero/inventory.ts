import { GameError, type Content, type Deltas, type ItemDef, type RunState } from '../types';

export function itemDef(content: Content, id: string): ItemDef {
  const def = content.items.get(id);
  if (!def) throw new GameError('unknown_item', { id }, 400);
  return def;
}

export const countItem = (run: RunState, id: string): number => run.inventory[id] ?? 0;

export function pushItemDelta(deltas: Deltas | undefined, id: string, qty: number): void {
  if (!deltas || qty === 0) return;
  deltas.items ??= [];
  const row = deltas.items.find((i) => i.id === id);
  if (row) row.qty += qty;
  else deltas.items.push({ id, qty });
}

/** Adds an item to the bag. Food is not carried as an item: it goes straight to the food counter. */
export function addItem(run: RunState, content: Content, id: string, qty: number, deltas?: Deltas): void {
  if (qty <= 0) return;
  const def = itemDef(content, id);
  if (def.type === 'food') {
    const gain = (def.food ?? 1) * qty;
    run.food += gain;
    if (deltas) deltas.food = (deltas.food ?? 0) + gain;
    return;
  }
  run.inventory[id] = countItem(run, id) + qty;
  pushItemDelta(deltas, id, qty);
}

export function removeItem(run: RunState, id: string, qty: number, deltas?: Deltas): void {
  const have = countItem(run, id);
  if (have < qty) throw new GameError('not_enough_items', { id, need: qty, have });
  if (have === qty) delete run.inventory[id];
  else run.inventory[id] = have - qty;
  pushItemDelta(deltas, id, -qty);
}

/** Ammo item id and count for the equipped ranged weapon (null for melee or bare hands). */
export function currentAmmo(run: RunState, content: Content): { id: string; count: number } | null {
  const weapon = run.equipment.weapon ? content.items.get(run.equipment.weapon) : undefined;
  const ammo = weapon?.weapon?.cls === 'ranged' ? weapon.weapon.ammo : null;
  return ammo ? { id: ammo, count: countItem(run, ammo) } : null;
}

export function addCoupons(run: RunState, amount: number, deltas?: Deltas): number {
  const applied = Math.max(-run.coupons, Math.round(amount));
  run.coupons += applied;
  if (deltas && applied !== 0) deltas.coupons = (deltas.coupons ?? 0) + applied;
  return applied;
}
