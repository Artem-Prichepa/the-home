import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// The same `.env` as the server: it lives in the repository root, next to client/ and server/.
loadEnv({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // `npm run db:seed` (prisma db seed): fills the catalog from server/content/*.json.
    seed: 'tsx src/db/seed.ts',
  },
  datasource: {
    // Not `env('DATABASE_URL')`: that throws when the variable is missing, and `prisma generate`
    // (run on install) does not need a database. Commands that do need one report the missing URL.
    url: process.env.DATABASE_URL || undefined,
    // Only `prisma migrate dev` uses it (to diff the schema); local `prisma dev` prints this URL too.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL || undefined,
  },
});
