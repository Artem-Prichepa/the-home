import { loadRawContent, type RawContent } from '../../content/loader';
import type { RunState } from '../../engine/types';
import {
  ActiveRunExistsError,
  DuplicateLoginError,
  type CatalogRepository,
  type LeaderboardEntry,
  type LeaderboardRepository,
  type LeaderboardType,
  type Repositories,
  type RunRepository,
  type User,
  type UserRepository,
} from '../interfaces';

/**
 * In-memory implementations: used by tests, and by the server when no DATABASE_URL is set (local runs only:
 * nothing survives a restart). They follow the same contract as the Prisma ones (test/repository-contract.ts).
 */

export class MemoryUserRepository implements UserRepository {
  private readonly users: User[] = [];

  private byLogin(login: string): User | null {
    return this.users.find((u) => u.login.toLowerCase() === login.toLowerCase()) ?? null;
  }

  async findByLogin(login: string): Promise<User | null> {
    return this.byLogin(login);
  }

  async findById(id: number): Promise<User | null> {
    return this.users.find((u) => u.id === id) ?? null;
  }

  async create(login: string, passwordHash: string): Promise<User> {
    if (this.byLogin(login)) throw new DuplicateLoginError(login);
    const user: User = { id: this.users.length + 1, login, passwordHash };
    this.users.push(user);
    return user;
  }
}

export class MemoryCatalogRepository implements CatalogRepository {
  constructor(private readonly raw: RawContent = loadRawContent()) {}

  async loadAll(): Promise<RawContent> {
    return this.raw;
  }
}

export class MemoryRunRepository implements RunRepository {
  readonly runs = new Map<number, RunState>();
  private nextId = 1;

  async create(state: RunState): Promise<RunState> {
    const created = structuredClone({ ...state, id: this.nextId++ });
    this.runs.set(created.id, created);
    return structuredClone(created);
  }

  async replaceActiveRun(abandoned: RunState | null, fresh: RunState): Promise<RunState> {
    // No await until the end: the check and both writes happen in one step of the event loop, like a transaction.
    const stillActive = abandoned && this.runs.get(abandoned.id)?.status === 'active' ? abandoned : null;
    const others = [...this.runs.values()].filter((r) => r.userId === fresh.userId && r.status === 'active' && r.id !== stillActive?.id);
    if (fresh.status === 'active' && others.length) throw new ActiveRunExistsError(fresh.userId);
    const created = structuredClone({ ...fresh, id: this.nextId });
    if (stillActive) this.runs.set(stillActive.id, structuredClone(stillActive));
    this.nextId += 1;
    this.runs.set(created.id, created);
    return structuredClone(created);
  }

  async findById(id: number): Promise<RunState | null> {
    const run = this.runs.get(id);
    return run ? structuredClone(run) : null;
  }

  private latest(userId: number, activeOnly: boolean): RunState | null {
    const list = [...this.runs.values()].filter((r) => r.userId === userId && (!activeOnly || r.status === 'active'));
    const last = list.sort((a, b) => b.id - a.id)[0];
    return last ? structuredClone(last) : null;
  }

  async findActiveByUser(userId: number): Promise<RunState | null> {
    return this.latest(userId, true);
  }

  async findLatestByUser(userId: number): Promise<RunState | null> {
    return this.latest(userId, false);
  }

  async save(state: RunState): Promise<void> {
    this.runs.set(state.id, structuredClone(state));
  }
}

export class MemoryLeaderboardRepository implements LeaderboardRepository {
  constructor(
    private readonly runs: MemoryRunRepository,
    private readonly users: UserRepository,
  ) {}

  async top(type: LeaderboardType, limit: number, season: string): Promise<LeaderboardEntry[]> {
    const key: Record<LeaderboardType, (r: RunState) => number> = {
      days: (r) => r.elapsedMinutes,
      coupons: (r) => r.couponsEarnedTotal,
      kills: (r) => r.kills,
      clears: (r) => r.clearScore,
    };
    const runs = [...this.runs.runs.values()]
      .filter((r) => r.status === 'dead' && r.season === season)
      .sort((a, b) => key[type](b) - key[type](a) || a.id - b.id)
      .slice(0, limit);
    const logins = await Promise.all(runs.map(async (r) => (await this.users.findById(r.userId))?.login ?? '?'));
    return runs.map((r, i) => ({
      rank: i + 1,
      login: logins[i],
      season: r.season,
      days: Math.floor(r.elapsedMinutes / 1440) + 1,
      coupons: r.couponsEarnedTotal,
      kills: r.kills,
      clears: r.clears,
      clearScore: r.clearScore,
    }));
  }
}

export function createMemoryRepositories(raw?: RawContent): Repositories {
  const users = new MemoryUserRepository();
  const runs = new MemoryRunRepository();
  return {
    users,
    catalog: new MemoryCatalogRepository(raw),
    runs,
    leaderboard: new MemoryLeaderboardRepository(runs, users),
    ping: async () => {},
  };
}
