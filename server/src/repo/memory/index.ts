import { loadRawContent, type RawContent } from '../../content/loader';
import type { RunState } from '../../engine/types';
import type {
  CatalogRepository,
  LeaderboardEntry,
  LeaderboardRepository,
  LeaderboardType,
  Repositories,
  RunRepository,
  User,
  UserRepository,
} from '../interfaces';

/** In-memory implementations: used by tests and the simulator, no SQLite involved. */

export class MemoryUserRepository implements UserRepository {
  private readonly users: User[] = [];

  findByLogin(login: string): User | null {
    return this.users.find((u) => u.login.toLowerCase() === login.toLowerCase()) ?? null;
  }

  findById(id: number): User | null {
    return this.users.find((u) => u.id === id) ?? null;
  }

  create(login: string, passwordHash: string): User {
    if (this.findByLogin(login)) throw new Error('UNIQUE constraint failed: users.login');
    const user: User = { id: this.users.length + 1, login, passwordHash };
    this.users.push(user);
    return user;
  }
}

export class MemoryCatalogRepository implements CatalogRepository {
  constructor(private readonly raw: RawContent = loadRawContent()) {}

  loadAll(): RawContent {
    return this.raw;
  }
}

export class MemoryRunRepository implements RunRepository {
  readonly runs = new Map<number, RunState>();
  private nextId = 1;

  create(state: RunState): RunState {
    const created = structuredClone({ ...state, id: this.nextId++ });
    this.runs.set(created.id, created);
    return structuredClone(created);
  }

  findById(id: number): RunState | null {
    const run = this.runs.get(id);
    return run ? structuredClone(run) : null;
  }

  private latest(userId: number, activeOnly: boolean): RunState | null {
    const list = [...this.runs.values()].filter((r) => r.userId === userId && (!activeOnly || r.status === 'active'));
    const last = list.sort((a, b) => b.id - a.id)[0];
    return last ? structuredClone(last) : null;
  }

  findActiveByUser(userId: number): RunState | null {
    return this.latest(userId, true);
  }

  findLatestByUser(userId: number): RunState | null {
    return this.latest(userId, false);
  }

  save(state: RunState): void {
    this.runs.set(state.id, structuredClone(state));
  }
}

export class MemoryLeaderboardRepository implements LeaderboardRepository {
  constructor(
    private readonly runs: MemoryRunRepository,
    private readonly users: UserRepository,
  ) {}

  top(type: LeaderboardType, limit: number): LeaderboardEntry[] {
    const key: Record<LeaderboardType, (r: RunState) => number> = {
      days: (r) => r.elapsedMinutes,
      coupons: (r) => r.couponsEarnedTotal,
      kills: (r) => r.kills,
      clears: (r) => r.clearScore,
    };
    return [...this.runs.runs.values()]
      .filter((r) => r.status === 'dead')
      .sort((a, b) => key[type](b) - key[type](a) || a.id - b.id)
      .slice(0, limit)
      .map((r, i) => ({
        rank: i + 1,
        login: this.users.findById(r.userId)?.login ?? '?',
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
  };
}
