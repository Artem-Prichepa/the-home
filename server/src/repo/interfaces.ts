/**
 * Repository pattern: the application layer talks to data only through these interfaces.
 * Implementations: Prisma + PostgreSQL for the real server, in-memory for tests and for running without a database.
 * The engine never sees them: it gets a RunState and returns the next one. Methods are async because a database is.
 */
import type { RawContent } from '../content/loader';
import type { RunState } from '../engine/types';

export interface User {
  id: number;
  login: string;
  passwordHash: string;
}

/** Thrown by `UserRepository.create` when the login is already taken (in any letter case). */
export class DuplicateLoginError extends Error {
  constructor(login: string) {
    super(`Login is taken: ${login}`);
    this.name = 'DuplicateLoginError';
  }
}

export interface UserRepository {
  /** Case-insensitive: "Walker" and "walker" are the same login. */
  findByLogin(login: string): Promise<User | null>;
  findById(id: number): Promise<User | null>;
  /** Throws if the login is taken (in any letter case). */
  create(login: string, passwordHash: string): Promise<User>;
}

export interface CatalogRepository {
  /** Whole static catalog (locations, links, scenarios, events, enemies, items, hub stock). */
  loadAll(): Promise<RawContent>;
}

/** A player may have one active run: a second one is refused (by the database's unique index in PostgreSQL). */
export class ActiveRunExistsError extends Error {
  constructor(userId: number) {
    super(`User ${userId} already has an active run`);
    this.name = 'ActiveRunExistsError';
  }
}

export interface RunRepository {
  /** Persists a new run and returns it with the assigned id. */
  create(state: RunState): Promise<RunState>;
  /**
   * Starts a new run in one transaction: saves `abandoned` (the player's active run, already ended by the engine) if
   * it is still active, then stores `fresh`. Either both happen or neither: a failed insert keeps the old run active.
   * Throws ActiveRunExistsError when the player would end up with two active runs (another request was faster).
   */
  replaceActiveRun(abandoned: RunState | null, fresh: RunState): Promise<RunState>;
  findById(id: number): Promise<RunState | null>;
  findActiveByUser(userId: number): Promise<RunState | null>;
  /** Latest run of the user, active or dead (to show the death screen after a reload). */
  findLatestByUser(userId: number): Promise<RunState | null>;
  /** Saves the whole aggregate (run row and all run_* child rows) atomically. */
  save(state: RunState): Promise<void>;
}

export type LeaderboardType = 'days' | 'coupons' | 'kills' | 'clears';

export interface LeaderboardEntry {
  rank: number;
  login: string;
  /** The season of the run (the label only, never the world's seed). */
  season: string;
  days: number;
  coupons: number;
  kills: number;
  clears: number;
  clearScore: number;
}

export interface LeaderboardRepository {
  /** Finished runs of one season only; every board is a plain ORDER BY. */
  top(type: LeaderboardType, limit: number, season: string): Promise<LeaderboardEntry[]>;
}

export interface Repositories {
  users: UserRepository;
  catalog: CatalogRepository;
  runs: RunRepository;
  leaderboard: LeaderboardRepository;
  /** Resolves when the storage answers (GET /api/ready); rejects otherwise. */
  ping(): Promise<void>;
}
