import { rollDice } from '../dice';
import type { Ctx } from '../events';
import { addCoupons, addItem, currentAmmo, removeItem } from '../hero/inventory';
import { grantXp } from '../hero/leveling';
import { heroSheet } from '../hero/stats';
import type { Rng } from '../rng';
import type { Deltas, Effects } from '../types';

type LootRow = [string, number, number, number];
interface LootTable {
  coupons: number[];
  rolls: number;
  items: LootRow[];
}

export function changeHp(ctx: Ctx, amount: number, deltas?: Deltas): void {
  const { run, content } = ctx;
  const max = heroSheet(run, content).maxHp;
  const before = run.hero.hp;
  run.hero.hp = Math.max(0, Math.min(max, before + amount));
  const applied = run.hero.hp - before;
  if (deltas && applied !== 0) deltas.hp = (deltas.hp ?? 0) + applied;
}

/** Rolls a loot table: some coupons plus `rolls` weighted item picks ('none' is an empty pick). */
export function rollLoot(ctx: Ctx, rng: Rng, tableId: string, deltas: Deltas): void {
  const tables = ctx.content.balance.loot as unknown as Record<string, LootTable>;
  const table = tables[tableId];
  if (!table) return;
  const coupons = rng.int(table.coupons[0], table.coupons[1]);
  if (coupons > 0) addCoupons(ctx.run, coupons, deltas);
  for (let i = 0; i < table.rolls; i++) {
    const row = rng.weighted(table.items, (r) => r[1]);
    if (!row || row[0] === 'none') continue;
    addItem(ctx.run, ctx.content, row[0], rng.int(row[2], row[3]), deltas);
  }
}

export const tierTable = (danger: number): string => `tier${Math.max(1, Math.min(4, danger))}`;

/** Applies the effects of an outcome to the run and records what changed in `deltas`. */
export function applyEffects(ctx: Ctx, rng: Rng, fx: Effects | undefined | null, deltas: Deltas, danger: number): void {
  if (!fx) return;
  const { run, content } = ctx;
  if (fx.hp) changeHp(ctx, fx.hp, deltas);
  if (fx.damage) changeHp(ctx, -rollDice(fx.damage, rng), deltas);
  if (fx.food) {
    const before = run.food;
    run.food = Math.max(0, run.food + fx.food);
    if (run.food !== before) deltas.food = (deltas.food ?? 0) + (run.food - before);
  }
  if (fx.coupons) addCoupons(run, fx.coupons, deltas);
  if (fx.couponsPct) {
    const loss = Math.max(fx.couponsMin ?? 0, Math.ceil((run.coupons * fx.couponsPct) / 100));
    addCoupons(run, -loss, deltas);
  }
  if (fx.ammo) {
    const ammo = currentAmmo(run, content);
    if (ammo) {
      if (fx.ammo > 0) addItem(run, content, ammo.id, fx.ammo, deltas);
      else if (ammo.count > 0) removeItem(run, ammo.id, Math.min(ammo.count, -fx.ammo), deltas);
    }
  }
  for (const it of fx.items ?? []) addItem(run, content, it.id, it.qty, deltas);
  if (fx.loot) rollLoot(ctx, rng, fx.loot === 'tier' ? tierTable(danger) : fx.loot, deltas);
  if (fx.reveal) {
    const hidden = content.locationList
      .map((l) => l.id)
      .filter((id) => !run.visited.includes(id) && !run.misc.scouted.includes(id));
    for (let i = 0; i < fx.reveal && hidden.length; i++) {
      const id = hidden.splice(Math.floor(rng.next() * hidden.length), 1)[0];
      run.misc.scouted.push(id);
    }
  }
  if (fx.xp) grantXp(ctx, fx.xp, deltas);
}
