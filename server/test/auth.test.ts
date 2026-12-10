import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameError } from '../src/engine/types';
import { AuthService, BCRYPT_COST, DEFAULT_TOKEN_TTL_HOURS } from '../src/http/auth';
import type { UserRepository } from '../src/repo/interfaces';
import { MemoryUserRepository } from '../src/repo/memory';
import { PrismaUserRepository } from '../src/repo/prisma';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof GameError ? e.code : 'other';
  }
  return 'none';
};

let pgDb: TestDatabase | null = null;
const implementations: [string, () => Promise<UserRepository>, boolean][] = [
  ['memory', async () => new MemoryUserRepository(), true],
  [
    'prisma (PostgreSQL)',
    async () => {
      await pgDb!.clearPlayers();
      return new PrismaUserRepository(pgDb!.db);
    },
    TEST_DATABASE_URL !== null,
  ],
];

describe.each(implementations)('auth with %s user repository', (name, make, enabled) => {
  const usesDb = enabled && name.startsWith('prisma');
  beforeAll(async () => {
    if (usesDb) pgDb = await createTestDatabase('auth');
  }, 60_000);
  afterAll(async () => {
    if (usesDb) await pgDb?.drop();
  });
  const test = enabled ? it : it.skip;

  test('registers, logs in and verifies the token', async () => {
    const users = await make();
    const auth = new AuthService(users, 'secret');
    const reg = await auth.register({ login: 'Wanderer', password: 'hunter22' });
    // Only the token and the login go back.
    expect(Object.keys(reg).sort()).toEqual(['login', 'token']);
    expect(reg.login).toBe('Wanderer');
    expect((await auth.verify(reg.token)).login).toBe('Wanderer');
    const login = await auth.login({ login: 'wanderer', password: 'hunter22' });
    expect((await auth.verify(login.token)).sub).toBe((await auth.verify(reg.token)).sub);
    // A bcrypt hash with cost 10 is stored, never the password; the token expires in 30 days.
    const stored = await users.findByLogin('Wanderer');
    expect(stored?.passwordHash).not.toContain('hunter22');
    expect(bcrypt.getRounds(stored!.passwordHash)).toBeGreaterThanOrEqual(10);
    const claims = jwt.decode(reg.token) as { iat: number; exp: number };
    // 7 days (balance.json http.tokenTtlHours in the server).
    expect(claims.exp - claims.iat).toBe(DEFAULT_TOKEN_TTL_HOURS * 3600);
    expect(DEFAULT_TOKEN_TTL_HOURS).toBe(168);
  });

  test('rejects duplicates, bad passwords, malformed input, foreign and expired tokens', async () => {
    const auth = new AuthService(await make(), 'secret');
    const reg = await auth.register({ login: 'neighbor', password: 'hunter22' });
    expect(await code(auth.register({ login: 'NEIGHBOR', password: 'another1' }))).toBe('login_taken');
    expect(await code(auth.login({ login: 'neighbor', password: 'wrong-pass' }))).toBe('bad_login');
    expect(await code(auth.login({ login: 'nobody', password: 'hunter22' }))).toBe('bad_login');
    expect(await code(auth.register({ login: 'x', password: 'hunter22' }))).toBe('invalid_credentials_format');
    expect(await code(auth.register({ login: 'valid_name', password: '123' }))).toBe('invalid_credentials_format');
    expect(await code(auth.verify('garbage'))).toBe('unauthorized');
    // Signed with another secret, or already expired.
    const { sub, login } = jwt.decode(reg.token) as unknown as { sub: number; login: string };
    expect(await code(auth.verify(jwt.sign({ sub, login }, 'other-secret')))).toBe('unauthorized');
    expect(await code(auth.verify(jwt.sign({ sub, login, exp: Math.floor(Date.now() / 1000) - 10 }, 'secret')))).toBe('unauthorized');
  });

  test('only HS256, and the claims must have the expected shape', async () => {
    const users = await make();
    const auth = new AuthService(users, 'secret');
    const reg = await auth.register({ login: 'shape', password: 'hunter22' });
    const { sub, login } = jwt.decode(reg.token) as unknown as { sub: number; login: string };
    expect((await auth.verify(reg.token)).sub).toBe(sub);
    // Another HMAC algorithm with the same secret, or no signature at all.
    expect(await code(auth.verify(jwt.sign({ sub, login }, 'secret', { algorithm: 'HS512' })))).toBe('unauthorized');
    expect(await code(auth.verify(jwt.sign({ sub, login }, '', { algorithm: 'none' } as jwt.SignOptions)))).toBe('unauthorized');
    // Correctly signed, but the wrong shape: sub as a string, no login, sub not a positive integer.
    expect(await code(auth.verify(jwt.sign({ sub: String(sub), login }, 'secret')))).toBe('unauthorized');
    expect(await code(auth.verify(jwt.sign({ sub }, 'secret')))).toBe('unauthorized');
    expect(await code(auth.verify(jwt.sign({ sub: -1, login }, 'secret')))).toBe('unauthorized');
    // The lifetime comes from the server's settings.
    const short = new AuthService(users, 'secret', 1);
    const claims = jwt.decode((await short.login({ login: 'shape', password: 'hunter22' })).token) as { iat: number; exp: number };
    expect(claims.exp - claims.iat).toBe(3600);
  });

  test('password: at least 8 characters, at most 72 bytes (Cyrillic counts 2 bytes a letter)', async () => {
    const users = await make();
    const auth = new AuthService(users, 'secret');
    expect(await code(auth.register({ login: 'seven', password: 'abcdefg' }))).toBe('invalid_credentials_format');
    expect((await auth.register({ login: 'eight', password: 'abcdefgh' })).login).toBe('eight');
    // 36 Cyrillic letters = 72 bytes: fine; 37 = 74 bytes: refused, though only 37 characters.
    const ok = 'пароль'.repeat(6);
    expect([ok.length, Buffer.byteLength(ok)]).toEqual([36, 72]);
    expect((await auth.register({ login: 'кирило', password: ok })).login).toBe('кирило');
    expect((await auth.login({ login: 'кирило', password: ok })).login).toBe('кирило');
    expect(await code(auth.register({ login: 'кирило2', password: `${ok}ь` }))).toBe('invalid_credentials_format');
    expect(await code(auth.login({ login: 'кирило', password: `${ok}ь` }))).toBe('bad_login');
    // 72 ASCII characters are fine, 73 are not (bcrypt would silently cut the rest).
    expect((await auth.register({ login: 'longpass', password: 'a'.repeat(72) })).login).toBe('longpass');
    expect(await code(auth.register({ login: 'longpass2', password: 'a'.repeat(73) }))).toBe('invalid_credentials_format');
  });

  test('an account made under the old 6-character rule still signs in', async () => {
    const users = await make();
    await users.create('oldtimer', await bcrypt.hash('abc123', BCRYPT_COST));
    const auth = new AuthService(users, 'secret');
    expect((await auth.login({ login: 'oldtimer', password: 'abc123' })).login).toBe('oldtimer');
  });
});
