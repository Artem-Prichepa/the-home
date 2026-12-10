import type { Db } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import {
  DuplicateLoginError,
  type LeaderboardEntry,
  type LeaderboardRepository,
  type LeaderboardType,
  type Repositories,
  type User,
  type UserRepository,
} from '../interfaces';
import { PrismaCatalogRepository } from './catalog';
import { PrismaRunRepository } from './runs';

/** Logins are unique regardless of case: the lower-case copy carries the unique index. */
const loginKey = (login: string): string => login.toLowerCase();

const toUser = (r: { id: number; login: string; passwordHash: string } | null): User | null =>
  r ? { id: r.id, login: r.login, passwordHash: r.passwordHash } : null;

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly db: Db) {}

  async findByLogin(login: string): Promise<User | null> {
    return toUser(await this.db.user.findUnique({ where: { loginKey: loginKey(login) } }));
  }

  async findById(id: number): Promise<User | null> {
    return toUser(await this.db.user.findUnique({ where: { id } }));
  }

  async create(login: string, passwordHash: string): Promise<User> {
    try {
      const r = await this.db.user.create({ data: { login, loginKey: loginKey(login), passwordHash } });
      return { id: r.id, login: r.login, passwordHash: r.passwordHash };
    } catch (e) {
      // P2002: unique constraint violation (two registrations of one login at the same moment).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new DuplicateLoginError(login);
      throw e;
    }
  }
}

/** Whitelisted sort orders: the board type never reaches the query as raw text. */
const ORDER: Record<LeaderboardType, Prisma.RunOrderByWithRelationInput> = {
  days: { elapsedMinutes: 'desc' },
  coupons: { couponsEarnedTotal: 'desc' },
  kills: { kills: 'desc' },
  clears: { clearScore: 'desc' },
};

export class PrismaLeaderboardRepository implements LeaderboardRepository {
  constructor(private readonly db: Db) {}

  async top(type: LeaderboardType, limit: number, season: string): Promise<LeaderboardEntry[]> {
    const rows = await this.db.run.findMany({
      where: { status: 'dead', season },
      orderBy: [ORDER[type], { id: 'asc' }],
      take: limit,
      select: { elapsedMinutes: true, couponsEarnedTotal: true, kills: true, clears: true, clearScore: true, season: true, user: { select: { login: true } } },
    });
    return rows.map((r, i) => ({
      rank: i + 1,
      login: r.user.login,
      season: r.season,
      days: Math.floor(r.elapsedMinutes / 1440) + 1,
      coupons: r.couponsEarnedTotal,
      kills: r.kills,
      clears: r.clears,
      clearScore: r.clearScore,
    }));
  }
}

export function createPrismaRepositories(db: Db): Repositories {
  return {
    users: new PrismaUserRepository(db),
    catalog: new PrismaCatalogRepository(db),
    runs: new PrismaRunRepository(db),
    leaderboard: new PrismaLeaderboardRepository(db),
    ping: async () => {
      await db.$queryRaw`SELECT 1`;
    },
  };
}
