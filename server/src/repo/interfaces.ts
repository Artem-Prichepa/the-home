/**
 * Repository pattern: the application layer talks to data only through these interfaces.
 * Implementations: SQLite (better-sqlite3) for the real server, in-memory for tests and the simulator.
 */
import type { RawContent } from '../content/loader';
import type { RunState } from '../engine/types';

export interface User {
  id: number;
  login: string;
  passwordHash: string;
}

export interface UserRepository {
  findByLogin(login: string): User | null;
  findById(id: number): User | null;
  /** Throws if the login is taken. */
  create(login: string, passwordHash: string): User;
}

export interface CatalogRepository {
  /** Whole static catalog (locations, links, scenarios, events, enemies, items, hub stock). */
  loadAll(): RawContent;
}

export interface RunRepository {
  /** Persists a new run and returns it with the assigned id. */
  create(state: RunState): RunState;
  findById(id: number): RunState | null;
  findActiveByUser(userId: number): RunState | null;
  /** Latest run of the user, active or dead (to show the death screen after a reload). */
  findLatestByUser(userId: number): RunState | null;
  /** Saves the whole aggregate (run row and all run_* child rows) atomically. */
  save(state: RunState): void;
}

export type LeaderboardType = 'days' | 'coupons' | 'kills' | 'clears';

export interface LeaderboardEntry {
  rank: number;
  login: string;
  days: number;
  coupons: number;
  kills: number;
  clears: number;
  clearScore: number;
}

export interface LeaderboardRepository {
  /** Finished runs only; every board is a plain ORDER BY. */
  top(type: LeaderboardType, limit: number): LeaderboardEntry[];
}

export interface Repositories {
  users: UserRepository;
  catalog: CatalogRepository;
  runs: RunRepository;
  leaderboard: LeaderboardRepository;
}
