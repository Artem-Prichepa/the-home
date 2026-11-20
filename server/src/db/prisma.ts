import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

export type Db = PrismaClient;

/**
 * One client (one connection pool) per process. The URL always comes from the environment
 * (`DATABASE_URL`, or `TEST_DATABASE_URL` in tests); there is no default in the code.
 */
export function createPrismaClient(connectionString: string, options: { schema?: string } = {}): PrismaClient {
  // `schema` lets tests give each test file its own PostgreSQL schema in one database.
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }, options.schema ? { schema: options.schema } : undefined) });
}
