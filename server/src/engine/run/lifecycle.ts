import { dayOf } from '../clock';
import type { Ctx } from '../events';
import { clampHp } from '../hero/stats';
import type { Content, RunState } from '../types';

/** The end of a run: one run is one life. */
export function die(ctx: Ctx, cause: string): void {
  const { run } = ctx;
  if (run.status === 'dead') return;
  run.status = 'dead';
  run.mode = 'dead';
  run.hero.hp = 0;
  run.action = null;
  run.scene = null;
  run.combat = null;
  run.encounter = null;
  run.modal = null;
  run.deathCause = cause;
  ctx.emit('PlayerDied', { cause, day: dayOf(run.elapsedMinutes), kills: run.kills, clears: run.clears });
}

/**
 * Derives the auto-pause reason from the situation. While it is set, the clock is blocked:
 * `advance` is rejected and the player cannot resume until the situation is resolved.
 */
export function syncAutoPause(run: RunState, content: Content): void {
  const flags = content.balance.autoPause;
  let reason: string | null = null;
  if (run.status === 'dead') reason = 'dead';
  // A fight that started in exploration lives in the state of its map (see explore/combat).
  else if (run.combat || Object.values(run.mapStates ?? {}).some((s) => s.pendingCombat)) reason = 'combat';
  // Mercenaries that stopped the hero on a map wait for the answer (explore/standoff).
  else if (Object.values(run.mapStates ?? {}).some((s) => s.standoff)) reason = 'standoff';
  else if (run.encounter && flags.encounter) reason = 'encounter';
  else if (run.hero.pendingLevelUps > 0) reason = 'levelup';
  else if (run.scene && flags.scene) reason = 'scene';
  else if (run.modal && flags.modal) reason = run.modal;
  run.autoPause = reason;
  if (run.status !== 'dead') clampHp(run, content);
}
