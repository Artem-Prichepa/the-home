import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database';
import { GameError } from '../src/engine/types';
import { AuthService } from '../src/http/auth';
import type { UserRepository } from '../src/repo/interfaces';
import { MemoryUserRepository } from '../src/repo/memory';
import { SqliteUserRepository } from '../src/repo/sqlite';

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof GameError ? e.code : 'other';
  }
  return 'none';
};

const implementations: [string, () => UserRepository][] = [
  ['memory', () => new MemoryUserRepository()],
  ['sqlite', () => new SqliteUserRepository(openDatabase(':memory:'))],
];

describe.each(implementations)('auth with %s user repository', (_name, make) => {
  it('registers, logs in and verifies the token', () => {
    const auth = new AuthService(make(), 'secret');
    const reg = auth.register({ login: 'Wanderer', password: 'hunter22' });
    expect(reg.login).toBe('Wanderer');
    expect(auth.verify(reg.token).login).toBe('Wanderer');
    const login = auth.login({ login: 'wanderer', password: 'hunter22' });
    expect(auth.verify(login.token).sub).toBe(auth.verify(reg.token).sub);
  });

  it('rejects duplicates, bad passwords and malformed input', () => {
    const auth = new AuthService(make(), 'secret');
    auth.register({ login: 'neighbor', password: 'hunter22' });
    expect(code(() => auth.register({ login: 'NEIGHBOR', password: 'another1' }))).toBe('login_taken');
    expect(code(() => auth.login({ login: 'neighbor', password: 'wrong-pass' }))).toBe('bad_login');
    expect(code(() => auth.login({ login: 'nobody', password: 'hunter22' }))).toBe('bad_login');
    expect(code(() => auth.register({ login: 'x', password: 'hunter22' }))).toBe('invalid_credentials_format');
    expect(code(() => auth.register({ login: 'valid_name', password: '123' }))).toBe('invalid_credentials_format');
    expect(code(() => auth.verify('garbage'))).toBe('unauthorized');
  });
});
