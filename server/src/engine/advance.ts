import { tickAction } from './actions/commands';
import { isNight } from './clock';
import type { Ctx } from './events';
import { heroSheet } from './hero/stats';
import { nextRng } from './rng';
import { die, syncAutoPause } from './run/lifecycle';
import { changeHp } from './scenes/effects';
import { tickPoints } from './scenes/points';
import { playerWorldChecks } from './world/encounters';
import { worldStep } from './world/world';
import { isLegacy, worldRng } from './worldSeed';

/** Food goes down continuously; at zero the hero starts losing health. */
function hunger(ctx: Ctx): void {
  const { run, content } = ctx;
  const cfg = content.balance.hunger;
  const sheet = heroSheet(run, content);
  run.misc.hungerAcc += 100 + sheet.hungerPct;
  const threshold = 100 * cfg.minutesPerFood;
  while (run.misc.hungerAcc >= threshold) {
    run.misc.hungerAcc -= threshold;
    if (run.food > 0) {
      run.food -= 1;
      if (run.food <= cfg.warnAt && !run.misc.hungerWarned) {
        run.misc.hungerWarned = true;
        ctx.emit('HungerWarning', { food: run.food });
      }
    }
  }
  if (run.food > cfg.warnAt) run.misc.hungerWarned = false;
  if (run.food > 0) {
    run.misc.starveAcc = 0;
  } else {
    run.misc.starveAcc += 1;
    if (run.misc.starveAcc >= cfg.starveMinutesPerHp) {
      run.misc.starveAcc = 0;
      changeHp(ctx, -1);
      if (run.hero.hp <= 0) die(ctx, 'starvation');
    }
  }
  if (run.status === 'active' && sheet.regenPerHour > 0) {
    run.misc.regenAcc += sheet.regenPerHour;
    while (run.misc.regenAcc >= 60) {
      run.misc.regenAcc -= 60;
      changeHp(ctx, 1);
    }
  }
}

function dayNight(ctx: Ctx): void {
  const night = isNight(ctx.run.elapsedMinutes, ctx.content.balance);
  if (night !== ctx.run.misc.lastNight) {
    ctx.run.misc.lastNight = night;
    ctx.emit('DayNightChanged', { night });
  }
}

/**
 * Moves the game clock by up to `minutes`, one game minute at a time.
 * Player-side things (hunger, the current action) run every minute and use no randomness;
 * the world runs in substeps on a fixed grid (every `stepMinutes` of absolute game time), each with
 * its own Rng derived from (rng_seed, tick_counter). Because the grid is absolute, splitting the same
 * time into different batches gives the same state: advance(60) equals advance(30) twice.
 * Stops early when something auto-pauses the clock. Returns the minutes actually applied. `ignorePause`: time spent
 * by a player's action (walking in a `map` location) passes even while the player's clock is paused; an auto-pause
 * (a scene, a fight, a standoff, death) still stops it.
 */
export function advanceCore(ctx: Ctx, minutes: number, opts: { ignorePause?: boolean } = {}): number {
  const { run, content } = ctx;
  const step = content.balance.time.stepMinutes;
  let applied = 0;
  for (let i = 0; i < minutes; i++) {
    syncAutoPause(run, content);
    if (run.status !== 'active' || run.autoPause || (run.paused && !opts.ignorePause)) break;
    run.elapsedMinutes += 1;
    applied += 1;
    hunger(ctx);
    if (run.status !== 'active') break;
    tickAction(ctx, 1);
    dayNight(ctx);
    if (run.elapsedMinutes % step === 0) {
      const rng = nextRng(run);
      // The world's own step (camps, groups, points) is the shared world's, keyed by the step's time, so the player's
      // actions never shift it; what meets the player (road events, attacks) stays on the run's stream.
      const world = isLegacy(run) ? rng : worldRng(run, 'step', run.elapsedMinutes);
      worldStep(ctx, world);
      tickPoints(ctx, world);
      playerWorldChecks(ctx, rng);
    }
  }
  syncAutoPause(run, content);
  return applied;
}
