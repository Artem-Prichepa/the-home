import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestQueue, STALE } from './requestQueue';

/** A request that answers `value` after `ms` (fake timers), or fails when its signal aborts. */
const request = <T>(log: string[], name: string, ms: number, value: T) => (signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    log.push(`start ${name}`);
    const timer = setTimeout(() => {
      log.push(`end ${name}`);
      resolve(value);
    }, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      log.push(`abort ${name}`);
      reject(new Error('aborted'));
    });
  });

describe('RequestQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs requests one after another in the order they were asked, however long each takes', async () => {
    const q = new RequestQueue();
    const log: string[] = [];
    const tick = q.run(request(log, 'tick', 300, 1));
    const action = q.run(request(log, 'action', 10, 2));
    expect(q.pending).toBe(2);
    await vi.runAllTimersAsync();
    expect(await tick).toBe(1);
    expect(await action).toBe(2);
    expect(log).toEqual(['start tick', 'end tick', 'start action', 'end action']);
    expect(q.pending).toBe(0);
  });

  it('a failed request does not block the next one and keeps its own error', async () => {
    const q = new RequestQueue();
    const failing = q.run(() => Promise.reject(new Error('boom')));
    const next = q.run(async () => 'ok');
    await expect(failing).rejects.toThrow('boom');
    expect(await next).toBe('ok');
    expect(q.pending).toBe(0);
  });

  it('pending counts only its own tasks: an early finisher cannot clear a later one (no shared in-flight flag)', async () => {
    const q = new RequestQueue();
    const log: string[] = [];
    const first = q.run(request(log, 'first', 10, 'a'));
    const second = q.run(request(log, 'second', 500, 'b'));
    await vi.advanceTimersByTimeAsync(20);
    await first;
    expect(q.pending).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    await second;
    expect(q.pending).toBe(0);
  });

  it('reset (sign-out) aborts the running request, drops the waiting ones, and their answers are STALE', async () => {
    const q = new RequestQueue();
    const log: string[] = [];
    const running = q.run(request(log, 'running', 1000, 'old'));
    const waiting = q.run(request(log, 'waiting', 10, 'old too'));
    await vi.advanceTimersByTimeAsync(5);
    q.reset();
    expect(await running).toBe(STALE);
    expect(await waiting).toBe(STALE);
    expect(log).toEqual(['start running', 'abort running']);
    // The new session works at once.
    const fresh = q.run(request(log, 'fresh', 10, 'new'));
    await vi.runAllTimersAsync();
    expect(await fresh).toBe('new');
  });

  it('an answer that arrives after the reset is ignored even if the request did not listen to the signal', async () => {
    const q = new RequestQueue();
    const deaf = q.run(() => new Promise<string>((resolve) => setTimeout(() => resolve('late'), 100)));
    q.reset();
    await vi.runAllTimersAsync();
    expect(await deaf).toBe(STALE);
  });
});
