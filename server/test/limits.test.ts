import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { parseTrustProxy } from '../src/config';
import { loadBalance } from '../src/content/loader';
import { createMemoryRepositories } from '../src/repo/memory';
import { createServer, type ServerOptions } from '../src/server';

let server: Server | null = null;

async function start(options: Partial<ServerOptions> = {}): Promise<string> {
  const app = await createServer(createMemoryRepositories(), { jwtSecret: 'test', ...options });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return `http://localhost:${(server.address() as AddressInfo).port}/api`;
}

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
});

const signIn = (base: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ login: 'nobody', password: 'wrong-pass' }),
  });

describe('rate limits', () => {
  it('the numbers live in balance.json: 20 sign-in attempts per 15 minutes, a soft budget for the rest', () => {
    const http = loadBalance().http;
    expect(http.authLimit).toEqual({ windowMinutes: 15, max: 20 });
    expect(http.apiLimit.max).toBeGreaterThan(http.authLimit.max);
  });

  it('the 21st sign-in attempt from one IP gets 429 too_many_requests', async () => {
    const base = await start();
    for (let i = 0; i < 20; i++) expect((await signIn(base)).status).toBe(401);
    const blocked = await signIn(base);
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('too_many_requests');
    expect(blocked.headers.get('ratelimit-policy')).toContain('20');
    // Registration shares the budget; health stays open.
    const reg = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: 'late', password: 'secret123' }),
    });
    expect(reg.status).toBe(429);
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it('game routes have their own, softer budget, counted before the token check', async () => {
    const base = await start({ rateLimits: { api: { windowMinutes: 1, max: 3 } } });
    for (let i = 0; i < 3; i++) expect((await fetch(`${base}/runs/current`)).status).toBe(401);
    expect((await fetch(`${base}/runs/current`)).status).toBe(429);
    // Sign-in has its own budget.
    expect((await signIn(base)).status).toBe(401);
  });

  it('behind one proxy (Render) the client IP comes from X-Forwarded-For, counted from the right', async () => {
    const base = await start({ trustProxy: 1, rateLimits: { auth: { windowMinutes: 15, max: 2 } } });
    const from = (ip: string) => ({ 'X-Forwarded-For': ip });
    expect((await signIn(base, from('203.0.113.1'))).status).toBe(401);
    expect((await signIn(base, from('203.0.113.1'))).status).toBe(401);
    expect((await signIn(base, from('203.0.113.1'))).status).toBe(429);
    // Another player is not blocked by the first one.
    expect((await signIn(base, from('203.0.113.2'))).status).toBe(401);
    // A forged left part does not help: the proxy appends the real address on the right.
    expect((await signIn(base, from('198.51.100.7, 203.0.113.1'))).status).toBe(429);
  });

  it('TRUST_PROXY is a number of proxies, never true', () => {
    expect(parseTrustProxy(undefined)).toBe(0);
    expect(parseTrustProxy('')).toBe(0);
    expect(parseTrustProxy('1')).toBe(1);
    expect(() => parseTrustProxy('true')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxy('-1')).toThrow(/TRUST_PROXY/);
  });
});
