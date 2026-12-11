/**
 * Locks of containers, doors (windows, gates) and portals in exploration: one logic for all three. A lock (`lock {dc,
 * methods, keyId?}` in the map) is opened by one of its methods:
 * - `key`: no roll; needs the `keyId` item in the bag (it is kept); opens at once;
 * - `lockpick`, `knife`: Dexterity; need the tool of `balance.exploration.lock.tools` (the bag, or the equipped weapon
 *   for the knife); the knife adds `knifeDcBonus`;
 * - `force`: Strength, loud; a failure may damage the contents of a container (one line is lost);
 * - `hands`: Strength, `handsDcBonus`; a failure hurts.
 * The roll is the one of the scenes and the battle: d20 + the characteristic's modifier + the level (+ the armour's
 * Dexterity penalty for Dexterity) against the lock's dc (+ `dcByRarity` of a container, + the method's modifier),
 * with the four PF2e degrees of dice.ts (>= dc+10 critical success, >= dc success, <= dc-10 critical failure, a natural
 * 20 / 1 moves the degree one step). A critical success is quick and quiet; a success takes the method's time; a
 * failure takes the time and may be retried; a critical failure is noisy, breaks the tool or hurts, and closes the
 * method for this lock (the others stay). The time goes through the usual clock; if the world interrupts, nothing
 * changes. Objects are never destroyed: a forced lock only changes its state.
 */
import { catalogIndex, footprint, type ContainerRarity, type Lock, type LockMethod } from '../../battlemap/core';
import { rollCheck, rollDice } from '../dice';
import { countItem, removeItem } from '../hero/inventory';
import { heroSheet } from '../hero/stats';
import { nextRng } from '../rng';
import { GameError, type Content, type Degree, type RollRecord, type RunState, type Stat } from '../types';
import { ensureContents, findContainer } from './containers';
import { currentExploration, distanceToRect, REACH, stillExploring } from './explore';
import type { SpendTime } from './move';
import { heroNoise, quieter } from './noise';
import { isObjectOpen, objectIndex, objectKey, openMethods, type LockRunState, type MapRunState } from './state';

export const LOCK_TARGETS = ['container', 'door', 'portal'] as const;
export type LockTargetType = (typeof LOCK_TARGETS)[number];

/** A door is named like in `toggle` (its uid, or its index on a map without uids); a container or a portal by id. */
export interface LockTarget {
  type: LockTargetType;
  id: string | number;
}

type LockCfg = Content['balance']['exploration']['lock'];

interface ResolvedLock {
  lock: Lock;
  /** The stored state of the lock (an empty one when untouched). */
  current: LockRunState;
  /** Writes the new state of the lock into the map state. */
  write(next: LockRunState): void;
  rect: { x: number; y: number; w: number; h: number };
  /** A container's rarity (its locks are harder); null for doors and portals. */
  rarity: ContainerRarity | null;
  /** For a container: rolls its contents (to damage them). */
  contents?: () => { itemId: string }[];
}

function resolve(run: RunState, content: Content, state: MapRunState, map: ReturnType<typeof currentExploration>['map'], target: LockTarget): ResolvedLock {
  if (target.type === 'container') {
    const found = findContainer(content, map, String(target.id));
    if (!found.container.lock) throw new GameError('not_locked', { target });
    const id = found.container.id;
    return {
      lock: found.container.lock,
      current: state.containers[id] ?? {},
      write: (next) => (state.containers[id] = { ...state.containers[id], ...next }),
      rect: found.rect,
      rarity: found.def.rarity,
      contents: () => ensureContents(run, content, state, found),
    };
  }
  if (target.type === 'portal') {
    const portal = (map.portals ?? []).find((p) => p.id === target.id);
    if (!portal) throw new GameError('portal_not_found', { portalId: target.id }, 404);
    if (!portal.lock) throw new GameError('not_locked', { target });
    return {
      lock: portal.lock,
      current: state.portals[portal.id] ?? {},
      write: (next) => (state.portals[portal.id] = { ...state.portals[portal.id], ...next }),
      rect: portal,
      rarity: null,
    };
  }
  const index = objectIndex(map, target.id);
  const obj = map.objects[index];
  const def = obj ? catalogIndex(content.exploration!.catalog).objects.get(obj.id) : undefined;
  if (!obj || !def || !def.openable) throw new GameError('object_not_found', { objectRef: target.id }, 404);
  if (!obj.lock) throw new GameError('not_locked', { target });
  const key = objectKey(map, index);
  const { w, h } = footprint(def, obj.rot);
  return {
    lock: obj.lock,
    current: state.objects[key] ?? { open: isObjectOpen(map, state, index) },
    write: (next) => (state.objects[key] = { ...(state.objects[key] ?? { open: isObjectOpen(map, state, index) }), ...next }),
    rect: { x: obj.x, y: obj.y, w, h },
    rarity: null,
  };
}

/** Whether the hero carries what a method needs (the tool, or the lock's key). */
export function hasTool(run: RunState, cfg: LockCfg, lock: Lock, method: LockMethod): boolean {
  if (method === 'key') return !!lock.keyId && countItem(run, lock.keyId) > 0;
  const tool = (cfg.tools as Partial<Record<LockMethod, string>>)[method];
  if (!tool) return true;
  return countItem(run, tool) > 0 || run.equipment.weapon === tool;
}

/** The dc a method rolls against. */
export function lockDc(cfg: LockCfg, lock: Lock, method: LockMethod, rarity: ContainerRarity | null): number {
  const byRarity = rarity ? ((cfg.dcByRarity as Record<string, number>)[rarity] ?? 0) : 0;
  const modifier = (cfg.methodModifiers as Record<string, number>)[method] ?? 0;
  const own = method === 'knife' ? cfg.knifeDcBonus : method === 'hands' ? cfg.handsDcBonus : 0;
  return lock.dc + byRarity + modifier + own;
}

/** Game minutes of an attempt: the method's time, `critSuccess.timeFactor` of it on a critical success. */
export function lockMinutes(cfg: LockCfg, method: LockMethod, degree: Degree | null): number {
  const base = (cfg.times as Record<string, number>)[method] ?? 1;
  return Math.max(1, Math.round(degree === 'crit_success' ? base * cfg.critSuccess.timeFactor : base));
}

/** The radius of the noise of an attempt: the method's own noise, at least the degree's on a failure. */
export function lockNoise(cfg: LockCfg, method: LockMethod, degree: Degree | null): number {
  const own = (cfg.noiseByMethod as Record<string, number>)[method] ?? 0;
  if (degree === 'crit_success') return Math.round(own * cfg.critSuccess.noiseFactor);
  if (degree === 'failure' || degree === 'crit_failure') return Math.max(own, cfg.noiseByDegree[degree]);
  return own;
}

export interface UnlockResult {
  target: LockTarget;
  method: LockMethod;
  /** The roll (null for a key, and when the world interrupted the attempt). */
  roll: RollRecord | null;
  degree: Degree | null;
  unlocked: boolean;
  minutes: number;
  /** Radius of the noise made, in cells. */
  noise: number;
  /** The id of the tool that broke. */
  broke: string | null;
  /** Hit points lost (hands). */
  damage: number;
  /** A line of the container's contents was lost (force). */
  contentsDamaged: boolean;
  /** This method is now closed for this lock. */
  closed: boolean;
  interrupted: boolean;
}

/** Removes one tool after a break: a spare one in the bag first, else the equipped weapon (a knife in hand). */
function breakTool(run: RunState, tool: string): void {
  if (countItem(run, tool) > 0) removeItem(run, tool, 1);
  else if (run.equipment.weapon === tool) run.equipment.weapon = null;
}

/**
 * Tries to open a lock next to the hero on the current map (see the module comment). Errors: the target is missing
 * (`container_not_found`, `object_not_found`, `portal_not_found`), has no lock or is open (`not_locked`), the method
 * is not one of the lock's (`method_not_allowed`) or is closed (`method_closed`), the hero is not next to it
 * (`too_far`), the tool or key is missing (`no_tool`).
 */
export function unlock(run: RunState, content: Content, target: LockTarget, method: LockMethod, spend: SpendTime): UnlockResult {
  const { map, state } = currentExploration(run, content);
  const cfg = content.balance.exploration.lock;
  const r = resolve(run, content, state, map, target);
  if (r.current.unlocked) throw new GameError('not_locked', { target });
  if (!r.lock.methods.includes(method)) throw new GameError('method_not_allowed', { target, method, methods: openMethods(r.lock, r.current) });
  if (r.current.closed?.includes(method)) throw new GameError('method_closed', { target, method, methods: openMethods(r.lock, r.current) });
  if (distanceToRect(state.player, r.rect) > REACH) throw new GameError('too_far', { target });
  if (!hasTool(run, cfg, r.lock, method)) throw new GameError('no_tool', { target, method, tool: method === 'key' ? r.lock.keyId : cfg.tools[method as 'lockpick'] });

  const result: UnlockResult = { target, method, roll: null, degree: null, unlocked: false, minutes: 0, noise: 0, broke: null, damage: 0, contentsDamaged: false, closed: false, interrupted: false };
  let roll: RollRecord | null = null;
  const rng = method === 'key' ? null : nextRng(run);
  if (rng) {
    const stat = (cfg.stats as Record<string, Stat>)[method];
    const sheet = heroSheet(run, content);
    roll = rollCheck(rng, {
      type: 'check',
      who: 'player',
      stat,
      parts: [
        { key: stat, value: sheet.mods[stat] },
        { key: 'level', value: sheet.level },
        { key: 'penalty', value: stat === 'dex' ? -sheet.dexPenalty : 0 },
        { key: 'spec', value: sheet.bonuses.lockpick },
      ],
      target: lockDc(cfg, r.lock, method, r.rarity),
    });
    roll.note = `lock:${method}`;
  }
  const degree = roll?.degree ?? null;
  const minutes = lockMinutes(cfg, method, degree);
  result.minutes = spend(minutes);
  if (result.minutes < minutes || !stillExploring(run, map.id)) return { ...result, interrupted: true };

  result.roll = roll;
  result.degree = degree;
  if (degree === null || degree === 'success' || degree === 'crit_success') {
    r.write({ unlocked: true, unlockedBy: method });
    result.unlocked = true;
  } else if (rng) {
    const tool = (cfg.tools as Partial<Record<LockMethod, string>>)[method];
    const breaks = (cfg.breakChance as Partial<Record<LockMethod, Record<'failure' | 'crit_failure', number>>>)[method];
    if (tool && breaks && rng.chance(breaks[degree])) {
      breakTool(run, tool);
      result.broke = tool;
    }
    if (method === 'force' && r.contents && rng.chance(cfg.contentsDamageChance[degree])) {
      const items = r.contents();
      if (items.length) {
        items.splice(rng.int(0, items.length - 1), 1);
        result.contentsDamaged = true;
      }
    }
    if (method === 'hands') {
      result.damage = Math.min(run.hero.hp, rollDice(cfg.handsDamage[degree], rng));
      run.hero.hp -= result.damage;
    }
    if (degree === 'crit_failure') {
      r.write({ closed: [...(r.current.closed ?? []), method] });
      result.closed = true;
    }
  }
  result.noise = quieter(run, content, lockNoise(cfg, method, degree));
  heroNoise(content, map, state, result.noise);
  return result;
}
