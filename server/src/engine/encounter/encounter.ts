import { interruptAction, startCommand, TravelCommand } from '../actions/commands';
import { isNight } from '../clock';
import { startCombat } from '../combat/combat';
import { EnemyFactory } from '../combat/enemyFactory';
import { isSuccess, rollCheck, rollDice } from '../dice';
import type { Ctx } from '../events';
import { addCoupons, currentAmmo } from '../hero/inventory';
import { heroSheet } from '../hero/stats';
import type { Rng } from '../rng';
import { die } from '../run/lifecycle';
import { changeHp } from '../scenes/effects';
import {
  ENCOUNTER_ACTIONS,
  GameError,
  type Degree,
  type Deltas,
  type EncounterActionId,
  type EncounterResult,
  type EncounterState,
  type RollPart,
  type RollRecord,
  type Stat,
  type Unit,
} from '../types';
import { effectiveDanger, hostileToPlayer, isHub, setCooldown, unitsAt } from '../world/common';
import { moveToward } from '../world/unitStrategies';

// ---------- numbers ----------

const cfgOf = (ctx: Ctx) => ctx.content.balance.groupEncounter;

/** How sharp-eyed the group is: kind bonus plus its size. */
function groupNotice(ctx: Ctx, enc: EncounterState): number {
  const cfg = cfgOf(ctx);
  return cfg.noticeBonus[enc.kind] + Math.floor(enc.size * cfg.noticePerSize);
}

/**
 * The hero's stealth modifiers: Dexterity, level, cover, darkness, a successful hide, the specializations' stealth
 * bonus, and penalties for clumsy armour, for having been noticed and for walking straight into the group.
 */
function stealthParts(ctx: Ctx, enc: EncounterState, coverMult: number, withNoticedPenalty: boolean): RollPart[] {
  const cfg = cfgOf(ctx);
  const sheet = heroSheet(ctx.run, ctx.content);
  const night = isNight(ctx.run.elapsedMinutes, ctx.content.balance);
  return [
    { key: 'dex', value: sheet.mods.dex },
    { key: 'level', value: sheet.level },
    { key: 'cover', value: enc.cover * cfg.coverBonus * coverMult },
    { key: 'night', value: night ? cfg.nightStealthBonus : -cfg.dayStealthPenalty },
    { key: 'hidden', value: enc.phase === 'hiding' ? cfg.hiddenBonus : 0 },
    { key: 'penalty', value: -sheet.dexPenalty },
    { key: 'noticed', value: withNoticedPenalty && enc.noticed ? -cfg.noticedPenalty : 0 },
    { key: 'walk_in', value: enc.arrivedBy === 'player' && enc.round === 0 ? -cfg.walkInPenalty : 0 },
    { key: 'spec', value: sheet.bonuses.stealth },
  ];
}

const sum = (parts: RollPart[]): number => parts.reduce((n, p) => n + p.value, 0);

/** DC the group has to beat to spot a hero who just keeps still. */
function passiveStealthDc(ctx: Ctx, enc: EncounterState): number {
  return cfgOf(ctx).stealthDcBase + sum(stealthParts(ctx, enc, 1, false));
}

/** DC for the hero's own active rolls against the group's attention. */
const alertnessDc = (ctx: Ctx, enc: EncounterState): number => cfgOf(ctx).stealthDcBase + groupNotice(ctx, enc);

function chaseDc(ctx: Ctx, enc: EncounterState): number {
  const cfg = cfgOf(ctx);
  return cfg.chaseDcBase + Math.floor(enc.size * cfg.chasePerSize) + cfg.chaseKind[enc.kind];
}

function parleyDc(ctx: Ctx, enc: EncounterState): number {
  const p = cfgOf(ctx).parley;
  return p.dcBase + Math.floor(enc.size * p.dcPerSize);
}

/** The group looks around: d20 + its notice bonus against the hero's passive stealth. */
function groupNoticeRoll(ctx: Ctx, rng: Rng, enc: EncounterState, firstLook = false): RollRecord {
  return rollCheck(rng, {
    type: 'notice',
    who: 'enemy',
    parts: [
      { key: 'notice', value: groupNotice(ctx, enc) },
      // A group that has just walked in is not looking for anyone yet.
      { key: 'first_look', value: firstLook ? -cfgOf(ctx).firstLookPenalty : 0 },
    ],
    target: passiveStealthDc(ctx, enc),
  });
}

// ---------- strategies ----------

/** What a step of the encounter leads to. Applied by EncounterCommand. */
export interface StepOutcome {
  result: EncounterResult;
  roll: RollRecord | null;
  /** Degree that names the localisation key (`enc.<action>.<key>`); 'default' when there was no roll. */
  key: Degree | 'default';
  surprise?: 'player' | 'enemy' | null;
  initiativeBonus?: number;
  /** Ambush: the enemy starts the fight already wounded by this share of its HP. */
  woundPct?: number;
  /** Flee: the hero still got away, but with a wound from the chase. */
  chased?: boolean;
}

export interface EncounterTurn {
  ctx: Ctx;
  rng: Rng;
  enc: EncounterState;
}

/**
 * Strategy pattern: every action of the standoff is its own class with the same interface.
 * `unavailable` explains why the action cannot be taken now, `check` describes the roll for the client,
 * `execute` rolls and returns the outcome without touching the run (EncounterCommand applies it).
 */
export interface EncounterActionStrategy {
  readonly id: EncounterActionId;
  unavailable(turn: Omit<EncounterTurn, 'rng'>): string | null;
  /** The roll this action needs: stat and DC; `passive` means the group rolls against the hero's stealth DC. */
  check(turn: Omit<EncounterTurn, 'rng'>): { stat: Stat; dc: number; passive: boolean } | null;
  execute(turn: EncounterTurn): StepOutcome;
}

/** Hide: Dexterity with the cover counted twice. Success keeps the hero unseen and gives a bonus later. */
export class HideStrategy implements EncounterActionStrategy {
  readonly id = 'hide';

  unavailable(): string | null {
    return null;
  }

  check({ ctx, enc }: Omit<EncounterTurn, 'rng'>) {
    return { stat: 'dex' as const, dc: alertnessDc(ctx, enc), passive: false };
  }

  execute({ ctx, rng, enc }: EncounterTurn): StepOutcome {
    const roll = rollCheck(rng, {
      type: 'stealth',
      who: 'player',
      stat: 'dex',
      parts: stealthParts(ctx, enc, cfgOf(ctx).hideCoverMult, true),
      target: alertnessDc(ctx, enc),
    });
    switch (roll.degree) {
      case 'crit_success':
        return { result: 'left', roll, key: roll.degree };
      case 'success':
        return { result: 'hidden', roll, key: roll.degree };
      case 'failure':
        return { result: 'noticed', roll, key: roll.degree };
      default:
        return { result: 'combat', roll, key: roll.degree, surprise: 'enemy' };
    }
  }
}

/** Ambush: a shot (or a blow) from cover before the group knows the hero is there. */
export class AmbushStrategy implements EncounterActionStrategy {
  readonly id = 'ambush';

  unavailable({ enc }: Omit<EncounterTurn, 'rng'>): string | null {
    return enc.noticed ? 'noticed' : null;
  }

  private parts(ctx: Ctx, enc: EncounterState): RollPart[] {
    const cfg = cfgOf(ctx);
    const sheet = heroSheet(ctx.run, ctx.content);
    const ammo = currentAmmo(ctx.run, ctx.content);
    const ranged = sheet.weapon?.weapon?.cls === 'ranged' && (ammo?.count ?? 0) > 0;
    return [
      { key: 'dex', value: sheet.mods.dex },
      { key: 'level', value: sheet.level },
      { key: 'gear', value: sheet.attackBonus },
      { key: 'ranged', value: ranged ? cfg.ambush.rangedBonus : 0 },
      { key: 'hidden', value: enc.phase === 'hiding' ? cfg.hiddenBonus : 0 },
      { key: 'penalty', value: -sheet.dexPenalty },
      { key: 'spec', value: sheet.bonuses.stealth },
    ];
  }

  check({ ctx, enc }: Omit<EncounterTurn, 'rng'>) {
    return { stat: 'dex' as const, dc: alertnessDc(ctx, enc), passive: false };
  }

  execute({ ctx, rng, enc }: EncounterTurn): StepOutcome {
    const cfg = cfgOf(ctx).ambush;
    const roll = rollCheck(rng, { type: 'check', who: 'player', stat: 'dex', parts: this.parts(ctx, enc), target: alertnessDc(ctx, enc) });
    switch (roll.degree) {
      case 'crit_success':
        return { result: 'combat', roll, key: roll.degree, surprise: 'player', woundPct: cfg.critWoundPct };
      case 'success':
        return { result: 'combat', roll, key: roll.degree, surprise: 'player' };
      case 'failure':
        return { result: 'combat', roll, key: roll.degree, surprise: null, initiativeBonus: cfg.initiativeBonus };
      default:
        return { result: 'combat', roll, key: roll.degree, surprise: 'enemy' };
    }
  }
}

/**
 * Wait: the hero keeps still and the group rolls to notice; quiet turns make it move on.
 * The roll is the group's, so its degree (and the text key) is from the group's side:
 * `enc.wait.success` means the group spotted the hero, `enc.wait.failure` that it did not.
 */
export class WaitStrategy implements EncounterActionStrategy {
  readonly id = 'wait';

  unavailable({ enc }: Omit<EncounterTurn, 'rng'>): string | null {
    return enc.noticed ? 'noticed' : null;
  }

  check({ ctx, enc }: Omit<EncounterTurn, 'rng'>) {
    return { stat: 'dex' as const, dc: passiveStealthDc(ctx, enc), passive: true };
  }

  execute({ ctx, rng, enc }: EncounterTurn): StepOutcome {
    const roll = groupNoticeRoll(ctx, rng, enc);
    switch (roll.degree) {
      case 'crit_failure':
        return { result: 'left', roll, key: roll.degree };
      case 'failure':
        return { result: 'unnoticed', roll, key: roll.degree };
      case 'success':
        return { result: 'noticed', roll, key: roll.degree };
      default:
        return { result: 'combat', roll, key: roll.degree, surprise: 'enemy' };
    }
  }
}

/** Flee: back to the road. Dexterity against the chase; a failure costs a wound, a critical one a fight. */
export class FleeStrategy implements EncounterActionStrategy {
  readonly id = 'flee';

  unavailable(): string | null {
    return null;
  }

  private parts(ctx: Ctx, enc: EncounterState): RollPart[] {
    const cfg = cfgOf(ctx);
    const sheet = heroSheet(ctx.run, ctx.content);
    return [
      { key: 'dex', value: sheet.mods.dex },
      { key: 'level', value: sheet.level },
      { key: 'hidden', value: enc.phase === 'hiding' ? cfg.hiddenBonus : 0 },
      { key: 'penalty', value: -sheet.dexPenalty },
      { key: 'noticed', value: enc.noticed ? -cfg.noticedPenalty : 0 },
      { key: 'spec', value: sheet.bonuses.escape },
    ];
  }

  check({ ctx, enc }: Omit<EncounterTurn, 'rng'>) {
    return { stat: 'dex' as const, dc: chaseDc(ctx, enc), passive: false };
  }

  execute({ ctx, rng, enc }: EncounterTurn): StepOutcome {
    const roll = rollCheck(rng, { type: 'chase', who: 'player', stat: 'dex', parts: this.parts(ctx, enc), target: chaseDc(ctx, enc) });
    switch (roll.degree) {
      case 'crit_success':
      case 'success':
        return { result: 'escaped', roll, key: roll.degree };
      case 'failure':
        return { result: 'escaped', roll, key: roll.degree, chased: true };
      default:
        return { result: 'combat', roll, key: roll.degree, surprise: 'enemy' };
    }
  }
}

/** Fight: step out and attack openly. No roll; a group that has not noticed the hero yet reacts slower. */
export class FightStrategy implements EncounterActionStrategy {
  readonly id = 'fight';

  unavailable(): string | null {
    return null;
  }

  check() {
    return null;
  }

  execute({ ctx, enc }: EncounterTurn): StepOutcome {
    return { result: 'combat', roll: null, key: 'default', surprise: null, initiativeBonus: enc.noticed ? 0 : cfgOf(ctx).fightInitiativeBonus };
  }
}

/** Parley: only Lockmen can be talked to. Charisma; success buys the way out with a toll. */
export class ParleyStrategy implements EncounterActionStrategy {
  readonly id = 'parley';

  unavailable({ ctx, enc }: Omit<EncounterTurn, 'rng'>): string | null {
    if (enc.kind !== 'mercs') return 'cannot_talk';
    return ctx.run.coupons < cfgOf(ctx).parley.tollMin ? 'need_coupons' : null;
  }

  private parts(ctx: Ctx): RollPart[] {
    const sheet = heroSheet(ctx.run, ctx.content);
    return [
      { key: 'cha', value: sheet.mods.cha },
      { key: 'level', value: sheet.level },
      { key: 'spec', value: sheet.bonuses.parley },
    ];
  }

  check({ ctx, enc }: Omit<EncounterTurn, 'rng'>) {
    return { stat: 'cha' as const, dc: parleyDc(ctx, enc), passive: false };
  }

  execute({ ctx, rng, enc }: EncounterTurn): StepOutcome {
    const roll = rollCheck(rng, { type: 'check', who: 'player', stat: 'cha', parts: this.parts(ctx), target: parleyDc(ctx, enc) });
    switch (roll.degree) {
      case 'crit_success':
        return { result: 'left', roll, key: roll.degree };
      case 'success':
        return { result: 'paid', roll, key: roll.degree };
      case 'failure':
        return { result: 'combat', roll, key: roll.degree, surprise: null };
      default:
        return { result: 'combat', roll, key: roll.degree, surprise: 'enemy' };
    }
  }
}

export const encounterStrategies: Record<EncounterActionId, EncounterActionStrategy> = {
  hide: new HideStrategy(),
  ambush: new AmbushStrategy(),
  wait: new WaitStrategy(),
  flee: new FleeStrategy(),
  fight: new FightStrategy(),
  parley: new ParleyStrategy(),
};

// ---------- opening and closing ----------

/** Cover where the hero stands: the spot being searched, otherwise the best cover of the place. */
function coverHere(ctx: Ctx): number {
  const { run, content } = ctx;
  const location = content.locations.get(run.locationId);
  const spotId = run.action?.type === 'search' ? String(run.action.payload.spotId ?? '') : '';
  const spot = location?.spots.find((s) => s.id === spotId);
  if (spot) return spot.cover ?? 0;
  return Math.max(0, ...(location?.spots ?? []).map((s) => s.cover ?? 0));
}

/**
 * A hostile group and the hero share a location: the clock stops and the hero decides what to do.
 * The group gets a first look around (a notice roll) that decides whether it has already seen the hero.
 */
export function openEncounter(ctx: Ctx, rng: Rng, unit: Unit, arrivedBy: EncounterState['arrivedBy']): void {
  const { run } = ctx;
  const cover = coverHere(ctx);
  interruptAction(ctx, 'encounter');
  const enc: EncounterState = {
    unitId: unit.id,
    kind: unit.kind,
    size: unit.size,
    locationId: run.locationId,
    phase: 'arrival',
    noticed: false,
    arrivedBy,
    cover,
    round: 0,
    quietWaits: 0,
    returnMode: run.mode === 'map' ? 'map' : 'plan',
    log: [],
    lastKey: null,
  };
  const look = groupNoticeRoll(ctx, rng, enc, true);
  enc.log.push(look);
  if (isSuccess(look.degree)) {
    enc.noticed = true;
    enc.phase = 'noticed';
  }
  run.encounter = enc;
  run.mode = 'encounter';
  ctx.emit('GroupArrivedAtPlayer', {
    unitId: unit.id,
    kind: unit.kind,
    size: unit.size,
    locationId: run.locationId,
    arrivedBy,
    noticed: enc.noticed,
  });
}

/** The group goes on its way to a neighbouring location (never into a hub) and leaves the hero alone for a while. */
function sendAway(ctx: Ctx, rng: Rng, unit: Unit): void {
  const { run, content, graph } = ctx;
  const at = unit.at;
  setCooldown(run, `unit:${unit.id}`, cfgOf(ctx).cooldownHours);
  if (!at) return;
  const avoidHubs = hostileToPlayer(unit.kind);
  const options = graph
    .neighbors(at)
    .map((n) => n.to)
    .filter((id) => !(avoidHubs && isHub(content, id)))
    .sort();
  if (!options.length) return;
  const target = unit.target && unit.target !== at && options.includes(unit.target) ? unit.target : rng.pick(options);
  unit.target = target;
  unit.state = 'moving';
  moveToward(unit, target, ctx, avoidHubs);
}

/** Where the hero runs to: back where they came from if possible, else the safest neighbour. */
function escapeRoute(ctx: Ctx): string | null {
  const { run, content, graph } = ctx;
  const here = run.locationId;
  const near = graph.neighbors(here).map((n) => n.to);
  if (run.prevLocationId && near.includes(run.prevLocationId)) return run.prevLocationId;
  const safe = near.filter((id) => !unitsAt(run, id).some((u) => hostileToPlayer(u.kind)));
  const hub = safe.find((id) => isHub(content, id));
  return hub ?? safe.sort()[0] ?? near.sort()[0] ?? null;
}

function finish(ctx: Ctx, enc: EncounterState): void {
  ctx.run.encounter = null;
  ctx.run.mode = enc.returnMode;
}

// ---------- the command ----------

/**
 * Command pattern for one decision of the standoff: the request (which action) is an object that
 * validates itself against the current state, executes the strategy, applies the outcome to the run
 * and announces it on the EventBus (the journal and the API response subscribe there).
 */
export class EncounterCommand {
  constructor(
    private readonly ctx: Ctx,
    private readonly rng: () => Rng,
    readonly actionId: string,
  ) {}

  validate(): { enc: EncounterState; unit: Unit; strategy: EncounterActionStrategy } {
    const { run } = this.ctx;
    const enc = run.encounter;
    if (!enc || run.mode !== 'encounter') throw new GameError('no_encounter');
    if (!(ENCOUNTER_ACTIONS as readonly string[]).includes(this.actionId)) {
      throw new GameError('unknown_encounter_action', { action: this.actionId }, 400);
    }
    const strategy = encounterStrategies[this.actionId as EncounterActionId];
    const reason = strategy.unavailable({ ctx: this.ctx, enc });
    if (reason) throw new GameError('encounter_action_unavailable', { action: this.actionId, reason });
    const unit = run.units.find((u) => u.id === enc.unitId && u.at === enc.locationId);
    if (!unit) throw new GameError('no_encounter');
    return { enc, unit, strategy };
  }

  execute(): void {
    const { ctx } = this;
    const { run } = ctx;
    let checked: ReturnType<EncounterCommand['validate']>;
    try {
      checked = this.validate();
    } catch (e) {
      // The group is gone (killed or moved by a test or an old save): close the standoff quietly.
      if (e instanceof GameError && e.code === 'no_encounter' && run.encounter) {
        finish(ctx, run.encounter);
        return;
      }
      throw e;
    }
    const { enc, unit, strategy } = checked;
    const rng = this.rng();
    const outcome = strategy.execute({ ctx, rng, enc });
    if (outcome.roll) enc.log.push(outcome.roll);
    enc.round += 1;
    const textKey = `enc.${strategy.id}.${outcome.key}`;
    enc.lastKey = textKey;
    const deltas: Deltas = {};
    run.lastOutcome = { context: 'encounter', textKey, roll: outcome.roll, deltas };
    applyOutcome(ctx, rng, enc, unit, outcome, deltas);
    ctx.emit('EncounterResolved', {
      action: strategy.id,
      degree: outcome.roll?.degree ?? null,
      result: outcome.result === 'unnoticed' && run.encounter === null ? 'left' : outcome.result,
      kind: enc.kind,
      locationId: enc.locationId,
    });
  }
}

function applyOutcome(
  ctx: Ctx,
  rng: Rng,
  enc: EncounterState,
  unit: Unit,
  outcome: StepOutcome,
  deltas: Deltas,
): void {
  const { run, content } = ctx;
  switch (outcome.result) {
    case 'hidden':
      enc.phase = 'hiding';
      enc.noticed = false;
      enc.quietWaits = 0;
      return;
    case 'noticed':
      enc.phase = 'noticed';
      enc.noticed = true;
      enc.quietWaits = 0;
      return;
    case 'unnoticed':
      enc.quietWaits += 1;
      // Nothing happens for long enough: the group finishes its business and moves on.
      if (enc.quietWaits >= cfgOf(ctx).waitLeaveAfter) {
        sendAway(ctx, rng, unit);
        finish(ctx, enc);
      }
      return;
    case 'left':
      sendAway(ctx, rng, unit);
      finish(ctx, enc);
      return;
    case 'paid': {
      const p = cfgOf(ctx).parley;
      const toll = Math.min(run.coupons, Math.max(p.tollMin, Math.ceil((run.coupons * p.tollPct) / 100)));
      addCoupons(run, -toll, deltas);
      sendAway(ctx, rng, unit);
      finish(ctx, enc);
      return;
    }
    case 'escaped': {
      setCooldown(run, `unit:${unit.id}`, cfgOf(ctx).cooldownHours);
      finish(ctx, enc);
      if (outcome.chased) {
        changeHp(ctx, -rollDice(cfgOf(ctx).chaseDamage, rng), deltas);
        if (run.hero.hp <= 0) return die(ctx, `chased:${enc.kind}`);
      }
      const to = escapeRoute(ctx);
      if (to) {
        run.mode = 'plan';
        startCommand(ctx, TravelCommand.create(ctx, [run.locationId, to]));
      }
      return;
    }
    case 'combat': {
      finish(ctx, enc);
      const enemy = new EnemyFactory(content).create(
        { kind: enc.kind, danger: effectiveDanger(run, content, run.locationId), night: isNight(run.elapsedMinutes, content.balance) },
        rng,
      );
      if (outcome.woundPct) enemy.hp = Math.max(1, Math.ceil(enemy.hp * (1 - outcome.woundPct)));
      startCombat(ctx, rng, enemy, {
        origin: 'unit',
        unitId: unit.id,
        surprise: outcome.surprise ?? null,
        initiativeBonus: outcome.initiativeBonus ?? 0,
        returnMode: enc.returnMode,
      });
      return;
    }
  }
}

/** Without the auto-pause the hero who does not answer simply keeps still. */
export function autoWait(ctx: Ctx, rng: Rng): void {
  const enc = ctx.run.encounter;
  if (!enc) return;
  new EncounterCommand(ctx, () => rng, enc.noticed ? 'fight' : 'wait').execute();
}

/** Actions with availability and the roll they need, for the client. */
export function encounterActionsView(ctx: Ctx) {
  const enc = ctx.run.encounter;
  if (!enc) return [];
  return ENCOUNTER_ACTIONS.map((id) => {
    const s = encounterStrategies[id];
    const turn = { ctx, enc };
    return { id, disabled: s.unavailable(turn), check: s.check(turn) };
  });
}
