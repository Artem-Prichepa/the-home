/**
 * Fast-forward of the game clock to an event (`agent-task-travel-modes-1.md`): instead of the manual ×8 and a pause,
 * one request moves time on until the travel arrives, until something needs the player's attention, or until morning.
 *
 * The clock moves through the usual advanceCore, one minute at a time (hunger, the current action, the world's steps
 * on their absolute grid), so a fast-forward of N minutes changes the run exactly like N minutes of ordinary ticks.
 * After every minute the stop conditions are checked; they are the ones that already stop or slow the clock:
 * an auto-pause (fight, standoff, scene, level-up, modal, death: syncAutoPause), a hostile group near the player
 * (ThreatNear, the event of the auto-pause/auto-slow on threat), the hunger warning (HungerWarning at
 * `hunger.warnAt`), HP falling below `autoPause.hpThreshold` of the maximum, and, in the `danger` mode only,
 * nightfall (DayNightChanged, when `autoPause.nightfall` allows it).
 * At most `time.maxAdvanceMinutes` pass in one call (`limit`): the client calls again.
 */
import { advanceCore } from './advance';
import { hourOf, minuteOf } from './clock';
import type { Ctx } from './events';
import { heroSheet } from './hero/stats';
import { syncAutoPause } from './run/lifecycle';
import { GameError } from './types';

export const ADVANCE_UNTIL_MODES = ['arrival', 'danger', 'morning'] as const;
export type AdvanceUntilMode = (typeof ADVANCE_UNTIL_MODES)[number];
export type StopReason = 'arrival' | 'danger' | 'morning' | 'limit' | 'hp' | 'food';

export interface AdvanceUntilOutcome {
  stoppedBecause: StopReason;
  /** What exactly stopped it: the auto-pause reason (`combat`, `scene`...), `threat`, `night`, `run_over`; else null. */
  detail: string | null;
  minutesAdvanced: number;
}

/** Minutes from `elapsed` to the next `hour`:00 (a full day when it is that moment now). */
export function minutesToHour(elapsed: number, hour: number): number {
  const now = hourOf(elapsed) * 60 + minuteOf(elapsed);
  const diff = (hour * 60 - now + 1440) % 1440;
  return diff === 0 ? 1440 : diff;
}

/**
 * Runs the fast-forward on the run of `ctx`. The caller has checked that the clock is not blocked. The manual pause
 * does not stop it (the request itself is the player's decision to let time pass) and is kept as it was.
 */
export function advanceUntil(ctx: Ctx, mode: AdvanceUntilMode): AdvanceUntilOutcome {
  const { run, content } = ctx;
  if (mode === 'arrival' && run.action?.type !== 'travel') throw new GameError('no_travel', {}, 409);
  const limit = content.balance.time.maxAdvanceMinutes;
  const target = mode === 'morning' ? minutesToHour(run.elapsedMinutes, content.balance.time.morningHour) : Infinity;
  const hpStart = run.hero.hp;

  // What happened during the current minute (the events are emitted inside advanceCore).
  let threat = false;
  let hungry = false;
  let nightfall = false;
  let arrived = false;
  ctx.bus.subscribe('ThreatNear', () => (threat = true));
  ctx.bus.subscribe('HungerWarning', () => (hungry = true));
  ctx.bus.subscribe('DayNightChanged', (e) => (nightfall ||= e.data.night === true));
  ctx.bus.subscribe('ActionCompleted', (e) => (arrived ||= e.data.action === 'travel'));

  const wasPaused = run.paused;
  let minutes = 0;
  let stop: { reason: StopReason; detail: string | null } | null = null;
  while (!stop) {
    run.paused = false;
    const step = advanceCore(ctx, 1);
    minutes += step;
    syncAutoPause(run, content);
    stop = check(step);
  }
  run.paused = run.paused || wasPaused;
  ctx.emit('TimeSkipped', { mode, minutes, reason: stop.reason, detail: stop.detail });
  return { stoppedBecause: stop.reason, detail: stop.detail, minutesAdvanced: minutes };

  /** The stop after a minute, by priority: danger first, so it wins over an arrival or morning at the same minute. */
  function check(step: number): { reason: StopReason; detail: string | null } | null {
    if (run.status !== 'active') return { reason: 'danger', detail: run.status === 'dead' ? 'dead' : 'run_over' };
    if (run.autoPause) return { reason: 'danger', detail: run.autoPause };
    if (threat) return { reason: 'danger', detail: 'threat' };
    if (run.hero.hp < hpStart && run.hero.hp < heroSheet(run, content).maxHp * content.balance.autoPause.hpThreshold) return { reason: 'hp', detail: null };
    if (hungry) return { reason: 'food', detail: null };
    if (mode === 'danger' && nightfall && content.balance.autoPause.nightfall) return { reason: 'danger', detail: 'night' };
    if (mode === 'arrival' && (arrived || run.action?.type !== 'travel')) return arrived ? { reason: 'arrival', detail: null } : { reason: 'danger', detail: 'interrupted' };
    if (minutes >= target) return { reason: 'morning', detail: null };
    if (minutes >= limit || step === 0) return { reason: 'limit', detail: null };
    return null;
  }
}
