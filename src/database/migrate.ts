/**
 * Applies pending migrations from `drizzle/` without drizzle-kit, for
 * production images: `pnpm db:migrate:prod` (runs `dist/database/migrate.js`).
 * Needs only the database variables, not the full API environment.
 */
import { resolve } from 'node:path';
import { migrate } from 'drizzle-orm/postgres/migrator';
import { EnvValidationError, loadDotEnvFile, parseEnv } from '../config/env.js';
import { databaseEnvSchema } from '../config/env.schema.js';
import { createDatabase } from './database.client.js';

// `src/database` and `dist/database` both sit two levels below the project root.
const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../drizzle');

async function runMigrations(): Promise<void> {
  loadDotEnvFile();
  const env = parseEnv(databaseEnvSchema);
  // One connection, and no statement timeout: building an index can take longer than an API query.
  const db = createDatabase(env, {
    applicationName: 'gibe-migrate',
    max: 1,
    statementTimeoutMs: 0,
  });
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await db.$client.end();
  }
}

try {
  await runMigrations();
  console.log(`Migrations applied from ${MIGRATIONS_FOLDER}`);
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
}
