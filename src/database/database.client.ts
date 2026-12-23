import { drizzle } from 'drizzle-orm/postgres';
import type { DatabaseEnv } from '../config/env.schema.js';
import { relations } from './schema/index.js';

export interface DatabaseClientOptions {
  /** Shown in `pg_stat_activity`, so connections can be traced to their process. */
  applicationName: string;
  /** Pool size. Defaults to `DATABASE_POOL_MAX`. */
  max?: number;
  /** Per-session `statement_timeout` in ms; `0` disables it. Defaults to `DB_STATEMENT_TIMEOUT_MS`. */
  statementTimeoutMs?: number;
}

/**
 * Creates a pooled Drizzle client. The timeouts are sent as startup
 * parameters, so every pooled connection gets them and `RESET ALL` keeps them.
 */
export function createDatabase(
  env: DatabaseEnv,
  options: DatabaseClientOptions,
) {
  return drizzle({
    connection: {
      url: env.DATABASE_URL,
      max: options.max ?? env.DATABASE_POOL_MAX,
      statementTimeout:
        options.statementTimeoutMs ?? env.DB_STATEMENT_TIMEOUT_MS,
      idleInTransactionSessionTimeout: env.DB_IDLE_TX_TIMEOUT_MS,
      acquireTimeoutMillis: env.DB_ACQUIRE_TIMEOUT_MS,
      applicationName: options.applicationName,
    },
    relations,
  });
}

export type Database = ReturnType<typeof createDatabase>;

/** The handle passed to `db.transaction(async (tx) => …)`. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
