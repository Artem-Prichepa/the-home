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
