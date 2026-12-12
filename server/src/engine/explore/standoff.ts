/**
 * "Oh, stop!": the first contact with mercenaries that came onto the map the hero stands on (see ./arrivals). The clock
 * is stopped (auto-pause `standoff`) and the exploration waits until the player answers with one of three choices
 * (POST /runs/:id/exploration/standoff { choice, target?, weaponId? }):
 *
 * - `ambush`: a fight on the map where the hero acts first; their first attack (`sneak`) kills the chosen member of the
 *   group without a roll (actions, rounds and noise as for an ordinary attack). The rest start the fight alerted.
 * - `talk`: d20 + Charisma modifier against `exploration.standoff.talkDc` (base + perLevel x the strongest member's
 *   level, clamped). Success: the group is peaceful (it never notices the hero and joins no fight until the hero
 *   attacks it); a critical success (10 over, or a natural 20): it also leaves the map. Failure: a fight where the
 *   enemies act first; a critical failure: one of them also strikes once for free before their turns.
 * - `back`: only standing on a portal of the map or next to it (an unlocked one): the hero leaves through it.
 */
import { parseCommand } from '../battle/commands';
import { combatantOf, isAlive } from '../battle/state';
import type { BattleEnv, BattleState } from '../battle/types';
import { isSuccess } from '../dice';
import type { Ctx } from '../events';
import { heroSheet } from '../hero/stats';
import { deriveRng, type Rng } from '../rng';
import { GameError, type Content, type RollRecord, type RunState } from '../types';
import { setCooldown } from '../world/common';
import { ARRIVED_GROUP_BASE } from './arrivals';
import { explorationBattleCommand, startCombatFromExploration } from './combat';
import { activeExploration, currentExploration, distanceToRect, REACH, usePortal, type Exploring, type PortalResult } from './explore';
import { keyedRng } from './seed';
import { heroNoise, quieter } from './noise';
import type { EnemyGroupRunState, MapRunState } from './state';

export const STANDOFF_CHOICES = ['ambush', 'talk', 'back'] as const;
export type StandoffChoice = (typeof STANDOFF_CHOICES)[number];

/** The open standoff of the map the hero explores, with that map; null when there is none. */
export function currentStandoff(run: RunState, content: Pick<Content, 'locations' | 'exploration'>): (Exploring & { group: EnemyGroupRunState }) | null {
  if (!activeExploration(run)) return null;
  const where = currentExploration(run, content);
  const standoff = where.state.standoff;
  const group = standoff ? where.state.enemies[String(standoff.group)] : undefined;
  return standoff && group ? { ...where, group } : null;
}

/** Whether any map of the run holds an open standoff (the clock is stopped by it). */
export const hasStandoff = (run: Pick<RunState, 'mapStates'>): boolean => Object.values(run.mapStates).some((s) => s.standoff);

/** The talk's difficulty: base + perLevel x the level of the strongest living member, within [min, max]. */
export function talkDc(content: Content, group: EnemyGroupRunState): number {
  const cfg = content.balance.exploration.standoff.talkDc;
  const level = Math.max(0, ...group.enemies.filter((e) => e.alive).map((e) => e.stats?.level ?? content.enemies.find((t) => t.id === e.type)?.level ?? 0));
  return Math.min(cfg.max, Math.max(cfg.min, cfg.base + cfg.perLevel * level));
}

/** A portal of the map the hero stands on or next to (unlocked): the way back out of a standoff, or null. */
function portalAtHand(where: Exploring): string | null {
  const { map, state } = where;
  const portal = (map.portals ?? []).find((p) => distanceToRect(state.player, p) <= REACH && (!p.lock || state.portals[p.id]?.unlocked));
  return portal?.id ?? null;
}

export interface StandoffView {
  group: number;
  /** The members as `g<group>-<index>` (what `target` of `ambush` names), with their cells. */
  enemies: { uid: string; type: string; x: number; y: number }[];
  talkDc: number;
  /** The portal `back` would leave through (null: `back` is not possible here). */
  backPortal: string | null;
}

/** The standoff as the client sees it (the members stand where the hero was noticed by them: all of them are shown). */
export function standoffView(run: RunState, content: Content): StandoffView | null {
  const found = currentStandoff(run, content);
  if (!found) return null;
  const { group } = found;
  return {
    group: group.group,
    enemies: group.enemies.flatMap((e, index) => (e.alive ? [{ uid: `g${group.group}-${index}`, type: e.type, x: e.x, y: e.y }] : [])),
    talkDc: talkDc(content, group),
    backPortal: portalAtHand(found),
  };
}

export interface StandoffResult {
  choice: StandoffChoice;
  /** `talk`: the Charisma check. */
  roll?: RollRecord;
  /** `talk`: peaceful (success), gone (critical success), fight (failure). */
  outcome?: 'peaceful' | 'left' | 'fight';
  /** `back`: where the hero went. */
  portal?: PortalResult;
}

/**
 * Answers the standoff of the current map. `rng` replaces the talk's own dice (tests). Refusals: `no_standoff`,
 * `bad_choice`, `target_required`/`unknown_target` (ambush), `no_way_back` (back).
 */
export function answerStandoff(ctx: Ctx, choice: string, opts: { target?: string; weaponId?: string; rng?: Rng } = {}): StandoffResult {
  const { run, content } = ctx;
  const found = currentStandoff(run, content);
  if (!found) throw new GameError('no_standoff');
  if (!(STANDOFF_CHOICES as readonly string[]).includes(choice)) throw new GameError('bad_choice', { choice }, 400);
  const { state, group } = found;
  const where: Exploring = { location: found.location, map: found.map, state };
  const close = () => {
    state.standoff = null;
  };

  if (choice === 'ambush') {
    const ref = /^g(\d+)-(\d+)$/.exec(opts.target ?? '');
    if (!opts.target) throw new GameError('target_required', {}, 400);
    const index = ref && Number(ref[1]) === group.group ? Number(ref[2]) : -1;
    if (!group.enemies[index]?.alive) throw new GameError('unknown_target', { target: opts.target }, 404);
    close();
    const pending = startCombatFromExploration(ctx, where, 'ambush', { group: group.group, index }, { first: 'hero' });
    const n = pending.participants.findIndex((p) => p.group === group.group && p.index === index);
    const target = `e${n + 1}`;
    sneakAttack(ctx, state, pending.battle, target, opts.weaponId);
    return { choice };
  }

  if (choice === 'talk') {
    const dc = talkDc(content, group);
    const dice = opts.rng ?? keyedRng(run, `standoff:${state.mapId}:${group.group}:${run.elapsedMinutes}`);
    const d20 = dice.d(20);
    const cha = heroSheet(run, content).mods.cha;
    const total = d20 + cha;
    const critSuccess = d20 === 20 || total >= dc + 10;
    const success = critSuccess || total >= dc;
    const critFailure = !success && (d20 === 1 || total <= dc - 10);
    const degree = critSuccess ? 'crit_success' : success ? 'success' : critFailure ? 'crit_failure' : 'failure';
    const roll: RollRecord = { type: 'check', who: 'player', stat: 'cha', d20, parts: cha ? [{ key: 'cha', value: cha }] : [], total, target: dc, degree };
    close();
    if (isSuccess(degree)) {
      group.peaceful = true;
      if (degree === 'crit_success') {
        // They go their way: off the map (the group key stays, so the same world group never comes in again).
        group.enemies = [];
        setCooldown(run, `unit:${group.group - ARRIVED_GROUP_BASE}`, content.balance.world.encounter.cooldownHours);
      }
      ctx.emit('StandoffTalk', { mapId: state.mapId, degree, dc });
      return { choice, roll, outcome: degree === 'crit_success' ? 'left' : 'peaceful' };
    }
    ctx.emit('StandoffTalk', { mapId: state.mapId, degree, dc });
    const first = group.enemies.findIndex((e) => e.alive);
    startCombatFromExploration(ctx, where, 'standoff', { group: group.group, index: first }, { first: 'enemies', before: degree === 'crit_failure' ? freeBlow : undefined });
    return { choice, roll, outcome: 'fight' };
  }

  // back
  const portalId = portalAtHand(where);
  if (!portalId) throw new GameError('no_way_back');
  close();
  const locationId = run.locationId;
  const portal = usePortal(run, content, portalId);
  if (portal.kind === 'zone') {
    run.mode = 'map';
    ctx.emit('ExplorationLeft', { locationId });
  } else ctx.emit('MapEntered', { locationId, mapId: portal.mapId, entry: portal.entry });
  return { choice: 'back', portal };
}

/**
 * The hero's strike from ambush, the first command of the fight: the chosen weapon (or the one in hands); a firearm
 * that cannot shoot now gives way to the fist. Its noise alerts the enemies of the map out of sight.
 */
function sneakAttack(ctx: Ctx, state: MapRunState, battle: BattleState, target: string, weaponId?: string): void {
  const { content } = ctx;
  const attack = (weapon?: string) => explorationBattleCommand(ctx, { type: 'attack', target, sneak: true, ...(weapon ? { weaponId: weapon } : {}) });
  try {
    attack(weaponId);
  } catch (e) {
    if (!(e instanceof GameError) || !['no_ammo', 'reload_needed'].includes(e.code)) throw e;
    attack('fist');
  }
  const entry = [...battle.log].reverse().find((l) => l.kind === 'sneak');
  const map = content.exploration?.maps.get(state.mapId);
  // The enemies of the map out of the fight (and out of sight) hear it, whether the fight goes on or is already won.
  if (entry?.kind === 'sneak' && map && ctx.run.status === 'active') heroNoise(content, map, state, quieter(ctx.run, content, entry.noise));
}

/** A critical failure of the talk: the first enemy that can reach the hero strikes once before the turns begin, for free. */
function freeBlow(env: BattleEnv, battle: BattleState): void {
  for (const id of battle.order) {
    const actor = combatantOf(battle, id);
    if (!actor || actor.side !== 'enemy' || !isAlive(actor)) continue;
    const command = parseCommand({ type: 'attack', target: 'hero' });
    try {
      command.validate(env, battle, actor);
    } catch (e) {
      if (e instanceof GameError) continue;
      throw e;
    }
    command.execute(env, battle, actor, deriveRng(battle.seed, battle.counter++));
    // The free blow is not one of the turn's attacks; the log marks it.
    battle.attacksThisTurn = 0;
    const entry = [...battle.log].reverse().find((l) => l.kind === 'attack');
    if (entry?.kind === 'attack') entry.free = true;
    return;
  }
}
