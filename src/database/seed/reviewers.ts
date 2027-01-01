/**
 * Makes the test accounts of the API documentation match `SWAGGER_PASSWORD`:
 * `node dist/database/seed/reviewers.js`. The API's container runs it at every
 * start. Without the password the accounts are switched off.
 */
import { Redis } from 'ioredis';
import { EnvValidationError, loadEnv } from '../../config/env.js';
import { createDatabase } from '../database.client.js';
import { syncReviewers } from './reviewers.seed.js';

async function run(): Promise<void> {
  const env = loadEnv();
  const db = createDatabase(env, {
    applicationName: 'gibe-reviewers',
    max: 1,
    statementTimeoutMs: 0,
  });
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
  try {
    const active = await syncReviewers(db, redis, env);
    console.log(`Reviewer accounts: ${active ? 'on' : 'off'}.`);
  } finally {
    redis.disconnect();
    await db.$client.end();
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
}
