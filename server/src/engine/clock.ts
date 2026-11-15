import { GameError, type Balance, type RunState, type Speed } from './types';

export const hourOf = (minutes: number): number => Math.floor(minutes / 60) % 24;
export const minuteOf = (minutes: number): number => minutes % 60;
export const dayOf = (minutes: number): number => Math.floor(minutes / 1440) + 1;

export function isNightHour(hour: number, balance: Balance): boolean {
  const { nightStartHour, nightEndHour } = balance.time;
  return hour >= nightStartHour || hour < nightEndHour;
}

export const isNight = (minutes: number, balance: Balance): boolean => isNightHour(hourOf(minutes), balance);

/**
 * State pattern for the clock: running / paused / blocked (auto-pause).
 * Each state decides what pausing, resuming and advancing mean.
 */
export interface ClockState {
  readonly name: 'running' | 'paused' | 'blocked';
  /** Throws a GameError when time may not move in this state. */
  assertCanAdvance(run: RunState): void;
  setPaused(run: RunState, paused: boolean): void;
}

const runningClock: ClockState = {
  name: 'running',
  assertCanAdvance: () => undefined,
  setPaused(run, paused) {
    run.paused = paused;
  },
};

const pausedClock: ClockState = {
  name: 'paused',
  assertCanAdvance() {
    throw new GameError('clock_paused');
  },
  setPaused(run, paused) {
    run.paused = paused;
  },
};

const blockedClock: ClockState = {
  name: 'blocked',
  assertCanAdvance(run) {
    throw new GameError('clock_blocked', { reason: run.autoPause });
  },
  setPaused(run, paused) {
    // The player may pre-set the manual pause, but cannot resume through an auto-pause.
    if (!paused) throw new GameError('clock_blocked', { reason: run.autoPause });
    run.paused = true;
  },
};

export function clockStateOf(run: RunState): ClockState {
  if (run.autoPause) return blockedClock;
  return run.paused ? pausedClock : runningClock;
}

export function setSpeed(run: RunState, speed: number, balance: Balance): void {
  if (!balance.time.speeds.includes(speed)) throw new GameError('bad_speed', { speed }, 400);
  run.speed = speed as Speed;
}
