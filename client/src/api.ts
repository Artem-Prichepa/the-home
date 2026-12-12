import type { ContentView, RunView } from '../../server/src/engine/view';
import type { Bestiary, ClassDef, CreatureDef, CreatureKind, DomainEvent, LocalText, RollRecord } from '../../server/src/engine/types';
import type { BattleCatalog, ContainerCatalog } from '../../server/src/battlemap/core';
import type { ExplorationView } from '../../server/src/engine/explore/explore';
import type { PublicMap } from '../../server/src/engine/explore/publicMap';

export type { ContentView, RunView, DomainEvent, RollRecord, Bestiary, ClassDef, CreatureDef, CreatureKind, LocalText };
export type { BattleCatalog, ContainerCatalog, ExplorationView, PublicMap };

/**
 * A class of GET /api/classes. The card texts (nickname, tagline, summary, strengths, weaknesses) are optional here: until
 * classes.json has them the screen falls back to the label and the description.
 */
export type ClassCard = ClassDef & {
  nickname?: LocalText;
  tagline?: LocalText;
  summary?: LocalText;
  strengths?: LocalText[];
  weaknesses?: LocalText[];
};

/** GET /api/classes: the ready-made classes and the numbers of the own (`custom`) allocation. */
export interface ClassesResponse {
  classes: ClassCard[];
  custom: { id: string; freePoints: number; baseStat: number; minStartStat: number; maxStartStat: number };
}

/** GET /api/bestiary: what the three kinds are and who lives in the Zone. */
export interface BestiaryResponse {
  kinds: Bestiary['kinds'] | null;
  creatures: CreatureDef[];
}
export type ItemView = ContentView['items'][number];
export type Kind = 'mutants' | 'mercs' | 'allies';
export type Stat = 'str' | 'dex' | 'con' | 'per' | 'cha';
export const STATS: Stat[] = ['str', 'dex', 'con', 'per', 'cha'];

export interface RunResponse {
  run: RunView | null;
  events: DomainEvent[];
  applied?: number;
}

/** What every POST /runs/:id/exploration/... answers: the run, and the map's state (null while a fight is on). */
export interface ExploreResponse extends RunResponse {
  exploration: ExplorationView | null;
  combatStarted?: true;
}

/** GET /api/battlemap-catalog: what a map is drawn with (null: the server has no exploration maps loaded). */
export interface BattleCatalogResponse {
  catalog: BattleCatalog | null;
  containers: ContainerCatalog | null;
}

export interface BoardEntry {
  rank: number;
  login: string;
  days: number;
  coupons: number;
  kills: number;
  clears: number;
  clearScore: number;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly params: Record<string, unknown>,
    public readonly status: number,
  ) {
    super(code);
  }
}

/**
 * Where the API lives. `npm run dev` always uses `/api`, which the Vite proxy sends to the local server, so a hosting
 * address left in .env never leaks into development. A production build takes VITE_API_URL (set on the client's host
 * when the client and the server are deployed apart, e.g. Vercel + Render), otherwise `/api` on the same origin.
 */
const configuredApi = import.meta.env.DEV ? '' : import.meta.env.VITE_API_URL?.trim();
export const API_URL = (configuredApi || '/api').replace(/\/+$/, '');

let token = localStorage.getItem('token') ?? '';

export function setToken(value: string): void {
  token = value;
  if (value) localStorage.setItem('token', value);
  else localStorage.removeItem('token');
}

export const hasToken = (): boolean => token !== '';

/** A request that gets no answer in this time fails with `timeout` (the player sees "no connection"). */
export const REQUEST_TIMEOUT_MS = 15_000;

export interface RequestOptions {
  /** Cancels the request (signing out); it then fails with the `aborted` code, which nobody shows. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * One API call. Errors are always ApiError: `network` (no connection), `timeout`, `aborted`, `bad_response` (the
 * body is not JSON: a proxy's error page, a cut answer), or the server's own `{ error: { code, params } }`.
 */
export async function api<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const stop = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener('abort', stop);
  try {
    let res: Response;
    let text: string;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
        signal: controller.signal,
      });
      text = await res.text();
    } catch {
      throw new ApiError(timedOut ? 'timeout' : options.signal?.aborted ? 'aborted' : 'network', {}, 0);
    }
    let data: { error?: { code: string; params?: Record<string, unknown> } } & T;
    try {
      data = (text ? JSON.parse(text) : {}) as typeof data;
    } catch {
      // Not JSON (a proxy's HTML error page, a cut answer): say so instead of pretending it was an empty success.
      throw new ApiError('bad_response', { status: res.status }, res.status);
    }
    if (!res.ok) throw new ApiError(data.error?.code ?? 'internal_error', data.error?.params ?? {}, res.status);
    return data;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', stop);
  }
}
