import { loadDotEnvFile } from '../../src/config/env.js';

/**
 * Configures process.env for E2E tests against `gibe_test` and Redis DB 1.
 * Must be called before `AppModule` or `loadEnv()` is evaluated.
 */
export function applyTestEnv(): void {
  loadDotEnvFile();
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.SWAGGER_ENABLED = 'false';
  process.env.SWAGGER_PASSWORD = '';

  const baseDb =
    process.env.DATABASE_URL ?? 'postgres://gibe:gibe@localhost:5432/gibe';
  const dbUrl = new URL(baseDb);
  // E2E_SHARD lets several runs share one Postgres and Redis at the same time.
  // Create `gibe_test_<shard>` first. Redis has 16 databases, so use 2 to 15.
  const shard = process.env.E2E_SHARD;
  dbUrl.pathname = shard ? `/gibe_test_${shard}` : '/gibe_test';
  process.env.DATABASE_URL = dbUrl.toString();

  const baseRedis = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const redisUrl = new URL(baseRedis);
  redisUrl.pathname = `/${shard ?? 1}`;
  process.env.REDIS_URL = redisUrl.toString();

  // Minimum valid Argon2id cost so E2E auth suites stay fast.
  process.env.ARGON2_MEMORY_KIB = '7168';
  process.env.ARGON2_TIME_COST = '1';
  process.env.ARGON2_PARALLELISM = '1';

  // Empty values count as unset. Deleting the keys would let loadEnv() reload
  // the developer .env secrets and send e2e checkouts to live Chapa.
  process.env.CHAPA_SECRET = '';
  process.env.CHAPA_SECRET_KEY = '';

  process.env.STOREFRONT_ORIGIN ??= 'http://localhost:3001';
  process.env.ADMIN_ORIGIN ??= 'http://localhost:3001';
  process.env.SESSION_SECRET ??=
    'e2e-session-secret-change-me-0123456789abcdef';
  process.env.MINIO_ENDPOINT ??= 'http://localhost:9000';
  process.env.MINIO_ACCESS_KEY ??= 'gibe';
  process.env.MINIO_SECRET_KEY ??= 'gibe-minio-secret';
  process.env.MINIO_PUBLIC_BASE_URL ??= 'http://localhost:9000/gibe-public';
}
