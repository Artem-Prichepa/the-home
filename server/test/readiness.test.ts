import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BATTLEMAPS_DIR } from '../src/battlemap/store';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createServer, type ServerOptions } from '../src/server';

let server: Server | null = null;

async function ready(repos: Repositories, options: Partial<ServerOptions> = {}) {
  const app = await createServer(repos, { jwtSecret: 'test', ...options });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const res = await fetch(`http://localhost:${(server.address() as AddressInfo).port}/api/ready`);
  return { status: res.status, body: (await res.json()) as { ok: boolean; problems: string[] } };
}

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
  vi.restoreAllMocks();
});

describe('GET /api/ready on the real server', () => {
  it('ready: the storage answers and every map location has its maps', async () => {
    expect(await ready(createMemoryRepositories())).toEqual({ status: 200, body: { ok: true, problems: [] } });
  });

  it('not ready when the database does not answer (the error is logged, not shown)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const repos = createMemoryRepositories();
    repos.ping = () => Promise.reject(new Error('connection refused at 10.0.0.1'));
    const res = await ready(repos);
    expect(res.status).toBe(503);
    expect(res.body.problems).toEqual(['database: no answer']);
  });

  it('not ready when a map location misses one of its battle maps', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maps-'));
    try {
      for (const f of fs.readdirSync(BATTLEMAPS_DIR)) fs.copyFileSync(path.join(BATTLEMAPS_DIR, f), path.join(dir, f));
      fs.rmSync(path.join(dir, 'depot-office.json'));
      const res = await ready(createMemoryRepositories(), { explorationMapsDir: dir });
      expect(res.status).toBe(503);
      expect(res.body.problems.join()).toMatch(/location depot: battle map depot-office/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
