import bcrypt from 'bcryptjs';
import type { DevToolsConfig } from '../config';
import { BCRYPT_COST, credentials } from '../http/auth';
import { DuplicateLoginError, type UserRepository } from '../repo/interfaces';

/**
 * Creates the local test user of the developer tools if it does not exist yet (idempotent: a second call
 * changes nothing). The password is stored as a bcrypt hash, like every other password.
 * Callers pass a DevToolsConfig only when loadDevTools() allowed it (not production, ENABLE_DEV_TOOLS=true).
 */
export async function ensureDevTester(users: UserRepository, tools: DevToolsConfig): Promise<'created' | 'exists'> {
  const parsed = credentials.safeParse({ login: tools.login, password: tools.password });
  if (!parsed.success) {
    throw new Error('DEV_TESTER_LOGIN / DEV_TESTER_PASSWORD break the login rules (login 3-20 letters, digits or _ . -; password at least 8 characters and at most 72 bytes).');
  }
  if (await users.findByLogin(parsed.data.login)) return 'exists';
  try {
    await users.create(parsed.data.login, await bcrypt.hash(parsed.data.password, BCRYPT_COST));
    return 'created';
  } catch (e) {
    if (e instanceof DuplicateLoginError) return 'exists';
    throw e;
  }
}

/** The test user is recognised by login, in any letter case (logins are case-insensitive). */
export const isTester = (tools: DevToolsConfig | null | undefined, login: string | undefined): boolean =>
  !!tools && !!login && login.toLowerCase() === tools.login.toLowerCase();
