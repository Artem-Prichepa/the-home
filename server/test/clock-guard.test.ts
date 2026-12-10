import { describe, expect, it } from 'vitest';
import { clockAllowance, spendAllowance } from '../src/http/clockGuard';
import { GameService } from '../src/http/game';
import { createMemoryRepositories } from '../src/repo/memory';
import { content } from './helpers';

const time = content.balance.time;
// Speed 1: 1 / 0.25 = 4 game minutes a real second, ×1.5 tolerance = 6.
const PER_SECOND = (1 / time.realSecondsPerMinute) * time.clockTolerance;

describe('clock guard: the allowance', () => {
  it('real time × speed × tolerance, capped at maxAdvanceMinutes; unknown start = full cap; future start = nothing', () => {
    expect(clockAllowance(0, 1, 1000, time).allowed).toBe(PER_SECOND);
    expect(clockAllowance(0, 4, 1000, time).allowed).toBe(PER_SECOND * 4);
    expect(clockAllowance(0, 1, 3_600_000, time).allowed).toBe(time.maxAdvanceMinutes);
    expect(clockAllowance(undefined, 1, 5000, time).allowed).toBe(time.maxAdvanceMinutes);
    expect(clockAllowance(10_000, 1, 5000, time).allowed).toBe(0);
  });

  it('what is not spent carries over; what is spent is gone', () => {
    const a = clockAllowance(0, 1, 1000, time);
    const after = spendAllowance(a, 2); // 2 of 6 used
    expect(clockAllowance(after, 1, 1000, time).allowed).toBe(PER_SECOND - 2);
    expect(clockAllowance(spendAllowance(a, a.allowed), 1, 1000, time).allowed).toBe(0);
  });
});

describe('clock guard: POST /runs/:id/advance through the service', () => {
  async function setup() {
    let now = 1_000_000;
    const repos = createMemoryRepositories();
    const user = await repos.users.create('clocky', 'hash');
    const service = new GameService(repos, content, null, () => now);
    const run = (await service.create(user.id, undefined, false)).run!;
    const tick = (minutes: number) => service.advance(user.id, run.id, minutes);
    const clock = (body: { paused?: boolean; speed?: number }) => service.apply(user.id, run.id, (e, r) => e.setClock(r, body));
    const passReal = (ms: number) => {
      now += ms;
    };
    const elapsed = async () => (await repos.runs.findById(run.id))!.elapsedMinutes;
    return { tick, clock, passReal, elapsed };
  }

  it('a forged large `minutes` is cut to what real time allows', async () => {
    const { tick, clock, passReal, elapsed } = await setup();
    await clock({ paused: false });
    const start = await elapsed();
    passReal(1000);
    const res = await tick(60);
    expect(res.applied).toBe(PER_SECOND);
    expect((await elapsed()) - start).toBe(PER_SECOND);
    // At once again: nothing left, the run is not even saved.
    expect((await tick(60)).applied).toBe(0);
    expect((await elapsed()) - start).toBe(PER_SECOND);
  });

  it('the honest client (a batch every second) always gets its full batch', async () => {
    const { tick, clock, passReal } = await setup();
    await clock({ paused: false, speed: 2 });
    const batch = Math.round(2 / time.realSecondsPerMinute);
    for (let i = 0; i < 10; i++) {
      passReal(900 + (i % 3) * 100); // timer jitter
      expect((await tick(batch)).applied).toBe(batch);
    }
  });

  it('a pause does not advance and is not paid back afterwards', async () => {
    const { tick, clock, passReal, elapsed } = await setup();
    // The run starts paused.
    passReal(60_000);
    await expect(tick(10)).rejects.toMatchObject({ code: 'clock_paused' });
    await clock({ paused: false });
    const start = await elapsed();
    passReal(1000);
    expect((await tick(60)).applied).toBe(PER_SECOND);
    expect((await elapsed()) - start).toBe(PER_SECOND);
  });

  it('the first tick after a long idle stretch catches up at most maxAdvanceMinutes', async () => {
    const { tick, clock, passReal } = await setup();
    await clock({ paused: false });
    passReal(3_600_000); // an hour with the tab closed
    expect((await tick(500)).applied).toBe(time.maxAdvanceMinutes);
    expect((await tick(60)).applied).toBe(0);
  });
});
