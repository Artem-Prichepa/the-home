import { HealCommand, RestCommand, startCommand, TradeCommand } from '../actions/commands';
import type { Ctx } from '../events';
import { addCoupons, addItem, countItem, removeItem } from '../hero/inventory';
import { GameError, type Deltas } from '../types';
import { isHub } from '../world/common';
import { buyPrice, sellPrice } from './prices';

export interface NpcParams {
  itemId?: string;
  qty?: number;
}

function requireHubNpc(ctx: Ctx, npcId: string): void {
  const location = ctx.content.locations.get(ctx.run.locationId);
  if (!location || !isHub(ctx.content, location.id)) throw new GameError('not_in_hub');
  if (!location.spots.some((s) => s.npc === npcId)) throw new GameError('unknown_npc', { npcId }, 400);
}

function trade(ctx: Ctx, action: string, params: NpcParams): void {
  const { run, content } = ctx;
  if (action === 'open') {
    if (run.action) throw new GameError('action_in_progress', { action: run.action.type });
    run.modal = 'trade';
    return;
  }
  if (run.modal !== 'trade') throw new GameError('trade_not_open');
  if (action === 'close') {
    run.modal = null;
    if (run.misc.tradeDirty) {
      run.misc.tradeDirty = false;
      startCommand(ctx, TradeCommand.create(ctx));
    }
    return;
  }
  const itemId = params.itemId ?? '';
  const qty = params.qty ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw new GameError('bad_quantity', {}, 400);
  const deltas: Deltas = {};
  if (action === 'buy') {
    const price = buyPrice(run, content, run.locationId, itemId);
    if (price === null) throw new GameError('not_in_stock', { itemId });
    const total = price * qty;
    if (run.coupons < total) throw new GameError('need_coupons', { need: total });
    addCoupons(run, -total, deltas);
    addItem(run, content, itemId, qty, deltas);
  } else if (action === 'sell') {
    const price = sellPrice(run, content, run.locationId, itemId);
    if (price === null) throw new GameError('unknown_item', { id: itemId }, 400);
    if (countItem(run, itemId) < qty) throw new GameError('not_enough_items', { id: itemId });
    removeItem(run, itemId, qty, deltas);
    addCoupons(run, price * qty, deltas);
    // The "money earned" board counts only what was actually earned by selling.
    ctx.emit('CouponsEarned', { amount: price * qty, itemId });
  } else {
    throw new GameError('unknown_npc_action', { action }, 400);
  }
  run.misc.tradeDirty = true;
  run.lastOutcome = { context: 'npc', textKey: null, roll: null, deltas };
}

function doctor(ctx: Ctx, action: string): void {
  const { run } = ctx;
  if (action === 'open') {
    if (run.action) throw new GameError('action_in_progress', { action: run.action.type });
    run.modal = 'doctor';
  } else if (action === 'close') {
    run.modal = null;
  } else if (action === 'heal') {
    const command = HealCommand.create(ctx);
    run.modal = null;
    startCommand(ctx, command);
  } else {
    throw new GameError('unknown_npc_action', { action }, 400);
  }
}

/** Hub services: the doctor heals for money, the trader buys and sells, the bunk gives rest. */
export function npcAction(ctx: Ctx, npcId: string, action: string, params: NpcParams): void {
  requireHubNpc(ctx, npcId);
  switch (npcId) {
    case 'trader':
      return trade(ctx, action, params);
    case 'doctor':
      return doctor(ctx, action);
    case 'rest':
      if (action !== 'start') throw new GameError('unknown_npc_action', { action }, 400);
      return startCommand(ctx, RestCommand.create(ctx));
    default:
      throw new GameError('unknown_npc', { npcId }, 400);
  }
}
