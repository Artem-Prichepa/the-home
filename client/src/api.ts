import type { ContentView, RunView } from '../../server/src/engine/view';
import type { DomainEvent, RollRecord } from '../../server/src/engine/types';

export type { ContentView, RunView, DomainEvent, RollRecord };
export type ItemView = ContentView['items'][number];
export type Kind = 'mutants' | 'mercs' | 'allies';
export type Stat = 'str' | 'dex' | 'con' | 'per' | 'cha';
export const STATS: Stat[] = ['str', 'dex', 'con', 'per', 'cha'];

export interface RunResponse {
  run: RunView | null;
  events: DomainEvent[];
  applied?: number;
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

export async function api<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new ApiError('network', {}, 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code: string; params?: Record<string, unknown> } } & T;
  if (!res.ok) throw new ApiError(data.error?.code ?? 'internal_error', data.error?.params ?? {}, res.status);
  return data;
}
