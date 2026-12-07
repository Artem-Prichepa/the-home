import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BATTLEMAPS_DIR, CATALOG_FILE } from '../src/battlemap/store';
import type { DevToolsConfig } from '../src/config';
import { ensureDevTester } from '../src/dev/tester';
import { GameError } from '../src/engine/types';
import { isLoopbackAddress, loopbackOnly } from '../src/http/loopback';
import { createMemoryRepositories } from '../src/repo/memory';
import { createServer } from '../src/server';

const TOOLS: DevToolsConfig = { login: 'tester_1', password: 'admin123' };

/** A non-internal IPv4 address of this machine: requests to it arrive from a non-loopback peer. */
const lanAddress = Object.values(os.networkInterfaces())
  .flat()
  .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;

/** Runs the guard on a fake request; returns what it passed to `next`. */
function guard(remoteAddress: string | undefined, headers: Record<string, string> = {}): unknown {
  let passed: unknown = 'not called';
  const req = { socket: { remoteAddress }, headers, ip: headers['x-forwarded-for'] } as unknown as Request;
  loopbackOnly(req, {} as Response, ((err?: unknown) => {
    passed = err;
  }) as NextFunction);
  return passed;
}

describe('dev routes answer only loopback peers', () => {
  it('loopback means exactly 127.0.0.1, ::1 and ::ffff:127.0.0.1', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(isLoopbackAddress(a), a).toBe(true);
    for (const a of ['192.168.1.5', '10.0.0.1', '::ffff:192.168.1.5', 'fe80::1', '0.0.0.0', '::', '', 'localhost', undefined]) {
      expect(isLoopbackAddress(a), String(a)).toBe(false);
    }
  });

  it('the guard reads the socket peer, never X-Forwarded-For', () => {
    const refused = guard('192.168.1.5', { 'x-forwarded-for': '127.0.0.1' });
    expect(refused).toBeInstanceOf(GameError);
    expect((refused as GameError).status).toBe(404);
    expect((refused as GameError).code).toBe('not_found');
    expect(guard(undefined)).toBeInstanceOf(GameError);
    expect(guard('127.0.0.1', { 'x-forwarded-for': '203.0.113.7' })).toBeUndefined();
    expect(guard('::ffff:127.0.0.1')).toBeUndefined();
  });

  describe('over HTTP (dev tools and the battle map editor switched on)', () => {
    let server: Server;
    let dir: string;
    let port: number;
    const call = async (host: string, p: string, headers: Record<string, string> = {}) => {
      const res = await fetch(`http://${host}:${port}/api${p}`, { headers: { 'Content-Type': 'application/json', ...headers } });
      return { status: res.status, body: (await res.json()) as { token?: string; error?: { code: string } } };
    };
    const login = async (host: string) => {
      const res = await fetch(`http://${host}:${port}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(TOOLS) });
      return ((await res.json()) as { token: string }).token;
    };

    beforeAll(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-loopback-'));
      fs.copyFileSync(path.join(BATTLEMAPS_DIR, CATALOG_FILE), path.join(dir, CATALOG_FILE));
      const repos = createMemoryRepositories();
      await ensureDevTester(repos.users, TOOLS);
      const app = await createServer(repos, { jwtSecret: 'test', devTools: TOOLS, battleMapsDir: dir });
      // All interfaces (IPv4 and IPv6), as `npm run dev` listens: 127.0.0.1 then arrives as ::ffff:127.0.0.1.
      server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, () => resolve(s));
      });
      port = (server.address() as AddressInfo).port;
    });
    afterAll(() => {
      server.closeAllConnections();
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('works from loopback, whatever X-Forwarded-For says', async () => {
      const token = await login('127.0.0.1');
      const auth = { Authorization: `Bearer ${token}` };
      expect((await call('127.0.0.1', '/dev/status', auth)).status).toBe(200);
      expect((await call('127.0.0.1', '/dev/battlemaps')).status).toBe(200);
      expect((await call('127.0.0.1', '/dev/battlemaps/objects', { 'X-Forwarded-For': '203.0.113.7' })).status).toBe(200);
      expect((await call('[::1]', '/dev/battlemaps')).status).toBe(200);
    });

    it.skipIf(!lanAddress)('answers 404 to a non-loopback peer, even with a token and a forged X-Forwarded-For', async () => {
      const host = lanAddress!;
      const token = await login(host); // the game itself stays reachable from the network
      const headers = { Authorization: `Bearer ${token}`, 'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '127.0.0.1' };
      for (const p of ['/dev/status', '/dev/battlemaps', '/dev/battlemaps/objects', '/dev/battlemaps/containers', '/dev/battlemaps/locations', '/dev/battlemaps/depot-1']) {
        const r = await call(host, p, headers);
        expect(r.status, p).toBe(404);
        expect(r.body.error?.code).toBe('not_found');
      }
      const put = await fetch(`http://${host}:${port}/api/dev/battlemaps/x-map`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
      expect(put.status).toBe(404);
      for (const p of ['graph', 'validate']) {
        const res = await fetch(`http://${host}:${port}/api/dev/battlemaps/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
        expect(res.status, p).toBe(404);
      }
      expect(fs.readdirSync(dir)).toEqual([CATALOG_FILE]);
      expect((await call(host, '/health')).status).toBe(200);
    });
  });
});
