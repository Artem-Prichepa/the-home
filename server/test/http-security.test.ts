import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppDeps } from '../src/app';

/** Starts the bare app (no database) with a large JSON route for the compression check. */
async function start(deps: AppDeps): Promise<{ base: string; server: Server }> {
  const app = createApp({
    ...deps,
    mountApi: (api) => api.get('/big', (_req, res) => res.json({ rows: Array.from({ length: 500 }, (_, i) => ({ i, text: 'the home' })) })),
  });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { base: `http://localhost:${(server.address() as AddressInfo).port}`, server };
}

describe('HTTP: CORS, security headers, compression', () => {
  let open: { base: string; server: Server };
  let closed: { base: string; server: Server };

  beforeAll(async () => {
    open = await start({ corsOrigins: ['https://client.example'] });
    closed = await start({});
  });
  afterAll(() => {
    for (const s of [open.server, closed.server]) {
      s.closeAllConnections();
      s.close();
    }
  });

  it('answers CORS only for the origins from CORS_ORIGIN, with the Authorization header allowed', async () => {
    const preflight = await fetch(`${open.base}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://client.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://client.example');
    expect(preflight.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('authorization');

    const stranger = await fetch(`${open.base}/api/health`, { headers: { Origin: 'https://evil.example' } });
    expect(stranger.headers.get('access-control-allow-origin')).toBeNull();

    // Without CORS_ORIGIN no origin gets CORS headers.
    const none = await fetch(`${closed.base}/api/health`, { headers: { Origin: 'https://client.example' } });
    expect(none.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('sends security headers (helmet) and no X-Powered-By', async () => {
    const res = await fetch(`${closed.base}/api/health`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('content-security-policy')).not.toContain('upgrade-insecure-requests');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('compresses large responses with brotli or gzip', async () => {
    const br = await fetch(`${closed.base}/api/big`, { headers: { 'Accept-Encoding': 'br, gzip' } });
    expect(br.headers.get('content-encoding')).toBe('br');
    expect((await br.json()).rows).toHaveLength(500);
    const gz = await fetch(`${closed.base}/api/big`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(gz.headers.get('content-encoding')).toBe('gzip');
  });
});

describe('HTTP: error answers and readiness', () => {
  let app: { base: string; server: Server };
  let problems: string[] = [];
  const logged: unknown[][] = [];
  const realError = console.error;

  beforeAll(async () => {
    console.error = (...args: unknown[]) => void logged.push(args);
    const express = createApp({
      readiness: async () => problems,
      mountApi: (api) => {
        api.post('/echo', (req, res) => res.json(req.body));
        api.get('/broken', () => {
          JSON.parse('{ not json'); // our own bug, not the client's
        });
      },
    });
    const server = await new Promise<Server>((resolve) => {
      const s = express.listen(0, () => resolve(s));
    });
    app = { base: `http://localhost:${(server.address() as AddressInfo).port}`, server };
  });
  afterAll(() => {
    console.error = realError;
    app.server.closeAllConnections();
    app.server.close();
  });

  const post = (body: string) => fetch(`${app.base}/api/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

  it('a broken JSON body is 400 invalid_json; a body over 100 kB is 413 payload_too_large; neither is logged', async () => {
    const broken = await post('{ "a": ');
    expect([broken.status, ((await broken.json()) as { error: { code: string } }).error.code]).toEqual([400, 'invalid_json']);
    const big = await post(JSON.stringify({ text: 'x'.repeat(150_000) }));
    expect([big.status, ((await big.json()) as { error: { code: string } }).error.code]).toEqual([413, 'payload_too_large']);
    expect((await post('{"a":1}')).status).toBe(200);
    expect(logged).toHaveLength(0);
  });

  it('a SyntaxError of our own code is a logged 500, not a client error', async () => {
    const res = await fetch(`${app.base}/api/broken`);
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([500, 'internal_error']);
    expect(logged).toHaveLength(1);
    expect(String(logged[0]![0])).toContain('GET /api/broken');
    expect(logged[0]![1]).toBeInstanceOf(SyntaxError);
  });

  it('/api/ready answers 503 with the problems, 200 when there are none; /api/health stays plain', async () => {
    problems = ['database: no answer'];
    const down = await fetch(`${app.base}/api/ready`);
    expect([down.status, await down.json()]).toEqual([503, { ok: false, problems: ['database: no answer'] }]);
    expect((await fetch(`${app.base}/api/health`)).status).toBe(200);
    problems = [];
    const up = await fetch(`${app.base}/api/ready`);
    expect([up.status, await up.json()]).toEqual([200, { ok: true, problems: [] }]);
  });
});
