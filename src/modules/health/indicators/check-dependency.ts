import type { Logger } from '@nestjs/common';
import type { HealthIndicatorService } from '@nestjs/terminus';
import { describeError } from '../../../common/errors/describe-error.js';

/** A readiness probe must answer quickly even when a dependency hangs. */
export const DEPENDENCY_TIMEOUT_MS = 2_000;

/**
 * Runs `probe` under the shared timeout and reports `key` up or down. The
 * public response only says "unreachable". The real error, which may name
 * internal hosts, goes to the log.
 */
export async function checkDependency(
  health: HealthIndicatorService,
  logger: Logger,
  key: string,
  probe: (signal: AbortSignal) => Promise<unknown>,
) {
  const indicator = health.check(key);
  const signal = AbortSignal.timeout(DEPENDENCY_TIMEOUT_MS);
  try {
    await Promise.race([
      probe(signal),
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason as Error), {
          once: true,
        });
      }),
    ]);
    return indicator.up();
  } catch (error) {
    logger.warn(`${key} is not ready: ${describeError(error)}`);
    return indicator.down({ message: 'unreachable' });
  }
}
