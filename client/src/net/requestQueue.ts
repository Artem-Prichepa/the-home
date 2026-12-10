/** What `run` gives back when the task's answer no longer matters (the session it belonged to is gone). */
export const STALE = Symbol('stale');
export type Stale = typeof STALE;

/**
 * The client's requests to its own run, one after another: an action never overtakes the clock tick sent before it,
 * and two answers never arrive in the wrong order. Each task starts only after every earlier one has settled
 * (whatever its outcome), so there is no waiting loop and no shared "in flight" flag that someone else might clear.
 *
 * Sessions: `reset()` (signing out) aborts the running request through its AbortSignal, drops the tasks still waiting
 * and starts a new generation; anything that belonged to an older generation resolves to STALE and must be ignored.
 */
export class RequestQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private controller = new AbortController();
  private waiting = 0;

  /** Tasks queued or running (the clock skips its tick while anything is pending, so it never piles up). */
  get pending(): number {
    return this.waiting;
  }

  /** Runs `task` after the earlier ones; STALE when the session was reset before or while it ran. */
  run<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T | Stale> {
    const generation = this.generation;
    const signal = this.controller.signal;
    this.waiting += 1;
    const result = this.tail.then(async (): Promise<T | Stale> => {
      try {
        if (generation !== this.generation) return STALE;
        const value = await task(signal);
        return generation === this.generation ? value : STALE;
      } catch (e) {
        if (generation !== this.generation) return STALE;
        throw e;
      } finally {
        // Before the caller sees the answer, so `pending` is already right when it looks.
        this.waiting -= 1;
      }
    });
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.tail = settled;
    return result;
  }

  /** Ends the session: aborts the request in flight, drops the waiting ones; later answers of it are STALE. */
  reset(): void {
    this.generation += 1;
    this.controller.abort();
    this.controller = new AbortController();
  }
}
