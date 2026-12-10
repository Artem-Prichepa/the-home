import type { Balance } from '../engine/types';

/**
 * The server's check of the game clock. The client asks for `minutes` every real second, but it is not trusted with
 * how many: real time since the last advance, times the game speed (game minutes per real second =
 * speed / realSecondsPerMinute), with a tolerance for timer jitter and network delays, is what may pass.
 * The unspent part carries over (a late tick may catch up), but never more than maxAdvanceMinutes: after an idle
 * hour the first tick still gets at most that much.
 *
 * `syncedAt` (ms) is the real moment up to which game time has been paid for; stored in the run (misc).
 */
export interface ClockAllowance {
  /** Game minutes this request may apply (0..maxAdvanceMinutes). */
  allowed: number;
  /** The real moment the allowance counts from. */
  from: number;
  /** Game minutes per real millisecond at this speed, tolerance included. */
  rate: number;
}

export function clockAllowance(syncedAt: number | undefined, speed: number, now: number, time: Balance['time']): ClockAllowance {
  const rate = ((Math.max(1, speed) / time.realSecondsPerMinute) * time.clockTolerance) / 1000;
  const capMs = time.maxAdvanceMinutes / rate;
  // Unknown (a run from before this check): a full allowance. In the future (the server clock went back): none.
  const from = Math.min(now, Math.max(syncedAt ?? Number.NEGATIVE_INFINITY, now - capMs));
  const allowed = Math.min(time.maxAdvanceMinutes, Math.floor((now - from) * rate));
  return { allowed, from, rate };
}

/** The new `syncedAt` after `applied` minutes were spent out of the allowance. */
export const spendAllowance = (a: ClockAllowance, applied: number): number => a.from + applied / a.rate;
