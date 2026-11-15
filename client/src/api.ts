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

let token = localStorage.getItem('token') ?? '';

export function setToken(value: string): void {
  token = value;
  if (value) localStorage.setItem('token', value);
  else localStorage.removeItem('token');
}

export const hasToken = (): boolean => token !== '';

export async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError('network', {}, 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code: string; params?: Record<string, unknown> } } & T;
  if (!res.ok) throw new ApiError(data.error?.code ?? 'internal_error', data.error?.params ?? {}, res.status);
  return data;
}
