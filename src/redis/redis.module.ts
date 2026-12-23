import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { describeError } from '../common/errors/describe-error.js';
import { ENV } from '../config/env.js';
import type { Env } from '../config/env.schema.js';
import { REDIS } from './redis.tokens.js';

const logger = new Logger('Redis');

/**
 * The client connects in the background and reconnects with backoff. While
 * Redis is down, commands fail after two retries instead of hanging, and
 * `/health/ready` reports it. The app still boots, and recovers when Redis returns.
 */
function createRedisClient(env: Env): Redis {
  const client = new Redis(env.REDIS_URL, {
    connectionName: 'gibe-api',
    maxRetriesPerRequest: 2,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });

  // Log state changes once, not every reconnect attempt.
  let healthy = true;
  client.on('ready', () => {
    if (!healthy) logger.log('Connection restored');
    healthy = true;
  });
  client.on('error', (error: Error) => {
    if (healthy) logger.error(`Connection error: ${describeError(error)}`);
    healthy = false;
  });

  return client;
}

@Global()
@Module({
  providers: [{ provide: REDIS, inject: [ENV], useFactory: createRedisClient }],
  exports: [REDIS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    // QUIT waits for pending replies. Skip it if the connection is already gone.
    if (this.redis.status === 'ready') {
      await this.redis.quit();
    } else {
      this.redis.disconnect();
    }
  }
}
