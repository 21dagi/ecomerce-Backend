import { resolve } from 'node:path';
import { Redis } from 'ioredis';
import { migrate } from 'drizzle-orm/postgres/migrator';
import { parseEnv } from '../../src/config/env.js';
import { databaseEnvSchema } from '../../src/config/env.schema.js';
import { createDatabase } from '../../src/database/database.client.js';
import { applyTestEnv } from './test-env.js';

const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../drizzle');

export async function setup(): Promise<void> {
  applyTestEnv();
  const env = parseEnv(databaseEnvSchema);
  const db = createDatabase(env, {
    applicationName: 'gibe-e2e-setup',
    max: 1,
    statementTimeoutMs: 0,
  });
  const redis = new Redis(process.env.REDIS_URL!);

  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    await redis.flushdb();
  } finally {
    await db.$client.end();
    await redis.quit();
  }
}
