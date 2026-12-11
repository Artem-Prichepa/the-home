import { heroSheet } from '../hero/stats';
import type { Content, RunState } from '../types';

/**
 * Charisma shifts prices by chaStep per modifier point, up to chaMax (15% by default) either way; the
 * specializations' `tradePct` (percent points) comes on top of that limit.
 */
export function charismaFactor(run: RunState, content: Content): number {
  const cfg = content.balance.trade;
  const sheet = heroSheet(run, content);
  return Math.max(-cfg.chaMax, Math.min(cfg.chaMax, sheet.mods.cha * cfg.chaStep)) + sheet.bonuses.tradePct / 100;
}

export function buyPrice(run: RunState, content: Content, hubId: string, itemId: string): number | null {
  const hub = content.hubs.get(hubId);
  const stock = hub?.stock.find((s) => s.id === itemId);
  const def = content.items.get(itemId);
  if (!hub || !stock || !def) return null;
  return Math.max(1, Math.round(def.price * hub.buyMult * stock.mult * (1 - charismaFactor(run, content))));
}

export function sellPrice(run: RunState, content: Content, hubId: string, itemId: string): number | null {
  const hub = content.hubs.get(hubId);
  const def = content.items.get(itemId);
  if (!hub || !def) return null;
  const cfg = content.balance.trade;
  return Math.max(1, Math.round(def.price * cfg.sellRatio * hub.sellMult * (1 + charismaFactor(run, content))));
}

/** Price of a full treatment at the doctor (0 when nothing to heal); `healCostPct` of the specializations changes it. */
export function doctorCost(run: RunState, content: Content): number {
  const cfg = content.balance.doctor;
  const sheet = heroSheet(run, content);
  const missing = sheet.maxHp - run.hero.hp;
  if (missing <= 0) return 0;
  const special = 1 + sheet.bonuses.healCostPct / 100;
  return Math.max(cfg.minFee, Math.round(missing * cfg.pricePerHp * (1 - charismaFactor(run, content)) * special));
}
