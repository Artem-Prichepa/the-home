import type { Db } from '../../db/database';
import type {
  LeaderboardEntry,
  LeaderboardRepository,
  LeaderboardType,
  Repositories,
  User,
  UserRepository,
} from '../interfaces';
import { SqliteCatalogRepository } from './catalog';
import { SqliteRunRepository } from './runs';

type Row = Record<string, unknown>;

export class SqliteUserRepository implements UserRepository {
  constructor(private readonly db: Db) {}

  private map(r: Row | undefined): User | null {
    return r ? { id: Number(r.id), login: String(r.login), passwordHash: String(r.password_hash) } : null;
  }

  findByLogin(login: string): User | null {
    return this.map(this.db.prepare('SELECT * FROM users WHERE login = ?').get(login) as Row | undefined);
  }

  findById(id: number): User | null {
    return this.map(this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined);
  }

  create(login: string, passwordHash: string): User {
    const info = this.db.prepare('INSERT INTO users (login, password_hash) VALUES (?, ?)').run(login, passwordHash);
    return { id: Number(info.lastInsertRowid), login, passwordHash };
  }
}

/** Whitelisted ORDER BY columns: the board type never reaches SQL as raw text. */
const ORDER: Record<LeaderboardType, string> = {
  days: 'r.elapsed_minutes DESC',
  coupons: 'r.coupons_earned_total DESC',
  kills: 'r.kills DESC',
  clears: 'r.clear_score DESC',
};

export class SqliteLeaderboardRepository implements LeaderboardRepository {
  constructor(private readonly db: Db) {}

  top(type: LeaderboardType, limit: number): LeaderboardEntry[] {
    const rows = this.db
      .prepare(
        `SELECT u.login, r.elapsed_minutes, r.coupons_earned_total, r.kills, r.clears, r.clear_score
         FROM runs r JOIN users u ON u.id = r.user_id
         WHERE r.status = 'dead'
         ORDER BY ${ORDER[type]}, r.id ASC
         LIMIT ?`,
      )
      .all(limit) as Row[];
    return rows.map((r, i) => ({
      rank: i + 1,
      login: String(r.login),
      days: Math.floor(Number(r.elapsed_minutes) / 1440) + 1,
      coupons: Number(r.coupons_earned_total),
      kills: Number(r.kills),
      clears: Number(r.clears),
      clearScore: Number(r.clear_score),
    }));
  }
}

export function createSqliteRepositories(db: Db): Repositories {
  return {
    users: new SqliteUserRepository(db),
    catalog: new SqliteCatalogRepository(db),
    runs: new SqliteRunRepository(db),
    leaderboard: new SqliteLeaderboardRepository(db),
  };
}
