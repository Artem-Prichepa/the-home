/**
 * Developer commands: tools of the local test user (ENABLE_DEV_TOOLS), never reachable in production.
 *
 * Command pattern, like EncounterCommand: `validate()` checks the request, `execute()` changes the run with the
 * same helpers the game itself uses (addItem, addCoupons, advanceCore, heroSheet) and announces the change as a
 * `DevAdjusted` event, so every change lands in the run's journal and can be retraced. Limits below keep the
 * numbers sane (and inside the `integer` columns of the database).
 */
import { advanceCore } from '../advance';
import type { Ctx } from '../events';
import { addCoupons, addItem, countItem, itemDef, removeItem } from '../hero/inventory';
import { heroSheet } from '../hero/stats';
import { GameError, STATS, type ItemDef, type Stat } from '../types';

export const DEV_LIMITS = {
  /** A characteristic: 1..99 (the game itself stops at balance.hero.maxStat). */
  stat: 99,
  /** Pieces of one item in the bag. */
  items: 9999,
  coupons: 99999,
  food: 999,
  /** Game minutes per time skip (a week). */
  skipMinutes: 7 * 24 * 60,
} as const;

/** What the test user gets with a new run (or with "give the kit"). */
export const TESTER_KIT = { coupons: 9999, ammo: 999, food: 99, stock: 99 } as const;

export interface DevCommand {
  readonly name: string;
  /** Throws a GameError when the request is not valid for this run. */
  validate(ctx: Ctx): void;
  execute(ctx: Ctx): void;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

function assertInt(value: number, field: string): void {
  if (!Number.isInteger(value)) throw new GameError('dev_bad_value', { field }, 400);
}

/** HP never exceeds the maximum after a change of Constitution, level or equipment. */
function capHp(ctx: Ctx): void {
  const max = heroSheet(ctx.run, ctx.content).maxHp;
  ctx.run.hero.hp = clamp(ctx.run.hero.hp, 1, max);
}

/** Sets the count of an item in the bag (through addItem / removeItem, so unknown items are refused). */
function setItemCount(ctx: Ctx, id: string, target: number): number {
  const have = countItem(ctx.run, id);
  const want = clamp(target, 0, DEV_LIMITS.items);
  if (want > have) addItem(ctx.run, ctx.content, id, want - have);
  else if (want < have) removeItem(ctx.run, id, have - want);
  return want - have;
}

/** +N / -N to a base characteristic, kept within 1..99. */
export class AdjustStatCommand implements DevCommand {
  readonly name = 'stat';
  constructor(
    readonly stat: string,
    readonly delta: number,
  ) {}

  validate(): void {
    if (!(STATS as readonly string[]).includes(this.stat)) throw new GameError('dev_unknown_stat', { stat: this.stat }, 400);
    assertInt(this.delta, 'delta');
    if (this.delta === 0) throw new GameError('dev_bad_value', { field: 'delta' }, 400);
  }

  execute(ctx: Ctx): void {
    const stats = ctx.run.hero.stats;
    const stat = this.stat as Stat;
    const from = stats[stat];
    stats[stat] = clamp(from + this.delta, 1, DEV_LIMITS.stat);
    capHp(ctx);
    ctx.emit('DevAdjusted', { what: 'stat', stat, before: from, after: stats[stat] });
  }
}

/** Puts `count` pieces of an item into the bag (food goes to the food counter, as everywhere in the game). */
export class GiveItemCommand implements DevCommand {
  readonly name = 'give';
  private def: ItemDef | null = null;
  constructor(
    readonly itemId: string,
    readonly count: number,
  ) {}

  validate(ctx: Ctx): void {
    this.def = itemDef(ctx.content, this.itemId);
    assertInt(this.count, 'count');
    if (this.count < 1) throw new GameError('dev_bad_value', { field: 'count' }, 400);
  }

  execute(ctx: Ctx): void {
    const { run } = ctx;
    let given: number;
    if (this.def?.type === 'food') {
      const per = this.def.food ?? 1;
      const room = Math.floor((DEV_LIMITS.food - run.food) / per);
      given = clamp(this.count, 0, Math.max(0, room));
      addItem(run, ctx.content, this.itemId, given);
    } else {
      given = clamp(this.count, 0, DEV_LIMITS.items - countItem(run, this.itemId));
      addItem(run, ctx.content, this.itemId, given);
    }
    ctx.emit('DevAdjusted', { what: 'item', itemId: this.itemId, qty: given });
  }
}

export interface DevResources {
  coupons?: number;
  /** Count of every kind of ammo. */
  ammo?: number;
  food?: number;
  hp?: number;
  level?: number;
}

/** Sets resources to exact values, each within its limit. */
export class SetResourcesCommand implements DevCommand {
  readonly name = 'set';
  constructor(readonly values: DevResources) {}

  validate(): void {
    const entries = Object.entries(this.values).filter(([, v]) => v !== undefined);
    if (!entries.length) throw new GameError('dev_bad_value', { field: 'values' }, 400);
    for (const [field, v] of entries) assertInt(v as number, field);
  }

  execute(ctx: Ctx): void {
    const { run, content } = ctx;
    const v = this.values;
    const changed: Record<string, number> = {};
    if (v.level !== undefined) {
      // A new level from scratch: no pending level-ups, XP from zero, full health of the new maximum.
      run.hero.level = clamp(v.level, 1, content.balance.hero.levelCap);
      run.hero.xp = 0;
      run.hero.pendingLevelUps = 0;
      run.hero.hp = heroSheet(run, content).maxHp;
      changed.level = run.hero.level;
    }
    if (v.coupons !== undefined) {
      addCoupons(run, clamp(v.coupons, 0, DEV_LIMITS.coupons) - run.coupons);
      changed.coupons = run.coupons;
    }
    if (v.ammo !== undefined) {
      for (const def of content.items.values()) if (def.type === 'ammo') setItemCount(ctx, def.id, v.ammo);
      changed.ammo = clamp(v.ammo, 0, DEV_LIMITS.items);
    }
    if (v.food !== undefined) {
      run.food = clamp(v.food, 0, DEV_LIMITS.food);
      changed.food = run.food;
    }
    if (v.hp !== undefined) {
      run.hero.hp = clamp(v.hp, 1, heroSheet(run, content).maxHp);
      changed.hp = run.hero.hp;
    }
    capHp(ctx);
    ctx.emit('DevAdjusted', { what: 'set', ...changed });
  }
}

/** Lets the world live `minutes` at once (the usual advance, so hunger, groups and events all happen). */
export class SkipTimeCommand implements DevCommand {
  readonly name = 'time';
  applied = 0;
  constructor(readonly minutes: number) {}

  validate(ctx: Ctx): void {
    assertInt(this.minutes, 'minutes');
    if (this.minutes < 1 || this.minutes > DEV_LIMITS.skipMinutes) throw new GameError('dev_bad_value', { field: 'minutes' }, 400);
    // Combat, a scene or a level-up hold the clock: they need a decision first.
    if (ctx.run.autoPause) throw new GameError('clock_blocked', { reason: ctx.run.autoPause });
  }

  execute(ctx: Ctx): void {
    const { run } = ctx;
    const wasPaused = run.paused;
    run.paused = false;
    const chunk = ctx.content.balance.time.maxAdvanceMinutes;
    while (this.applied < this.minutes && run.status === 'active' && !run.autoPause && !run.paused) {
      const step = advanceCore(ctx, Math.min(chunk, this.minutes - this.applied));
      this.applied += step;
      if (step === 0) break;
    }
    run.paused = run.paused || wasPaused;
    ctx.emit('DevAdjusted', { what: 'time', minutes: this.applied });
  }
}

/** Everything in quantity: every weapon and armour once, consumables and artifacts by the stack, money, ammo, food. */
export class TesterKitCommand implements DevCommand {
  readonly name = 'kit';

  validate(): void {}

  execute(ctx: Ctx): void {
    const { run, content } = ctx;
    const equipped = new Set(Object.values(run.equipment).filter(Boolean));
    for (const def of content.items.values()) {
      if (def.type === 'food') continue;
      if (def.type === 'weapon' || def.type === 'armor') {
        if (!equipped.has(def.id) && countItem(run, def.id) < 1) addItem(run, content, def.id, 1);
      } else {
        const target = def.type === 'ammo' ? TESTER_KIT.ammo : TESTER_KIT.stock;
        if (countItem(run, def.id) < target) addItem(run, content, def.id, target - countItem(run, def.id));
      }
    }
    if (run.coupons < TESTER_KIT.coupons) addCoupons(run, TESTER_KIT.coupons - run.coupons);
    run.food = Math.max(run.food, TESTER_KIT.food);
    run.hero.hp = heroSheet(run, content).maxHp;
    ctx.emit('DevAdjusted', { what: 'kit' });
  }
}
