import { findPostgresError } from '../common/errors/postgres-error.js';

/** Serialization failure and deadlock: the transaction rolled back and can run again. */
const RETRYABLE = new Set(['40001', '40P01']);
const ATTEMPTS = 3;

/** Runs a transaction again when Postgres chose it as the loser of a lock conflict. */
export async function retryOnDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const code = findPostgresError(error)?.code;
      if (!code || !RETRYABLE.has(code) || attempt === ATTEMPTS) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, 40 + Math.floor(Math.random() * 80)),
      );
    }
  }
}
