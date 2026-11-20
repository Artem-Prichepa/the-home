import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// TEST_DATABASE_URL may live in the root .env, like the other variables.
loadEnv({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });
const withDatabase = !!process.env.TEST_DATABASE_URL?.trim();

export default defineConfig({
  test: {
    // With a database the test files run one after another: the local `prisma dev` server (PGlite) shares one
    // session between connections, and a remote database (Neon) is slower. Without one they run in parallel.
    fileParallelism: !withDatabase,
    testTimeout: withDatabase ? 30_000 : 5_000,
    hookTimeout: withDatabase ? 60_000 : 10_000,
  },
});
