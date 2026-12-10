import { buildContent, loadBalance, loadRawContent, withFileContent } from '../src/content/loader';
import { createCtx, type Ctx } from '../src/engine/events';
import { GameEngine } from '../src/engine/game';
import { Rng } from '../src/engine/rng';
import { GameError, type Balance, type Camp, type Content, type Kind, type RunState, type Unit } from '../src/engine/types';

const raw = loadRawContent();

/** "Never" for frozen units and camps: the largest minute an `integer` column of PostgreSQL can hold (~4085 years). */
export const NEVER = 2 ** 31 - 1;

/** Fresh content; `tweak` may change balance numbers for one test without touching the files. */
export function makeContent(tweak?: (b: Balance) => void): Content {
  const balance = structuredClone(loadBalance());
  tweak?.(balance);
  return withFileContent(buildContent(structuredClone(raw), balance));
}

export const content = makeContent();
export const engine = new GameEngine(content);

/**
 * A real-time clock for the server's clock check that runs fast: every reading is `stepMs` later than the previous
 * one, so each advance request is allowed its full batch (tests and the e2e script move game time quickly).
 */
export function fastClock(stepMs = 60_000): () => number {
  let t = Date.now();
  return () => (t += stepMs);
}

/** A new run with the clock running. `empty` removes all camps and groups for controlled scenarios. */
export function makeRun(opts: { seed?: number; empty?: boolean; engine?: GameEngine } = {}): RunState {
  const e = opts.engine ?? engine;
  const run = e.createRun(1, opts.seed ?? 42, { dex: 1, con: 1, per: 1 }); // +1 to each modifier
  run.paused = false;
  if (opts.empty) {
    run.camps = [];
    run.units = [];
  }
  return run;
}

export function ctxOf(run: RunState, c: Content = content): Ctx {
  return createCtx(run, c);
}

export function addUnit(run: RunState, kind: Kind, at: string, patch: Partial<Unit> = {}): Unit {
  const unit: Unit = {
    id: run.misc.nextId++,
    kind,
    size: 4,
    homeCampId: null,
    at,
    edge: null,
    state: 'holding',
    target: null,
    waitUntil: NEVER,
    holdSince: run.elapsedMinutes,
    stops: 0,
    bornAt: run.elapsedMinutes + 1,
    ...patch,
  };
  run.units.push(unit);
  return unit;
}

export function addCamp(run: RunState, kind: Kind, locationId: string, pop = 8): Camp {
  const camp: Camp = { id: run.misc.nextId++, kind, locationId, pop, state: 'active', vacantUntil: 0, spawnReadyAt: NEVER };
  run.camps.push(camp);
  return camp;
}

/** Advance in batches (the engine caps one call at maxAdvanceMinutes). Stops when the clock gets blocked. */
export function advance(run: RunState, minutes: number, e: GameEngine = engine, batch = 30): RunState {
  let state = run;
  let left = minutes;
  while (left > 0) {
    if (state.autoPause || state.paused || state.status !== 'active') break;
    const result = e.advance(state, Math.min(batch, left));
    state = result.run;
    left -= Math.min(batch, left);
  }
  return state;
}

/** Error code thrown by `fn` ('none' when it does not throw). */
export function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return err instanceof GameError ? err.code : `other:${String(err)}`;
  }
  return 'none';
}

/** Rng with scripted values: `d20(n)` makes the next d20 roll equal n. Falls back to 0.5 when the script ends. */
export class ScriptedRng extends Rng {
  private readonly queue: number[] = [];

  constructor() {
    super(1);
  }

  push(...values: number[]): this {
    this.queue.push(...values);
    return this;
  }

  d20(n: number): this {
    return this.push((n - 1) / 20 + 0.001);
  }

  override next(): number {
    return this.queue.length ? (this.queue.shift() as number) : 0.5;
  }
}

/** Puts the player on a non-hub location in plan mode. */
export function placeAt(run: RunState, locationId: string, prev = 'north'): void {
  run.locationId = locationId;
  run.prevLocationId = prev;
  run.edge = null;
  run.mode = 'plan';
  if (!run.visited.includes(locationId)) run.visited.push(locationId);
}
