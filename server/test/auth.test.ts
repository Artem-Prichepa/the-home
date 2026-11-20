import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameError } from '../src/engine/types';
import { AuthService } from '../src/http/auth';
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
    expect(claims.exp - claims.iat).toBe(30 * 24 * 3600);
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
});
