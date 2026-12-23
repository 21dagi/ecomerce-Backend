import { Module } from '@nestjs/common';
import {
  ThrottlerModule,
  type ThrottlerModuleOptions,
} from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import { REDIS } from '../../redis/redis.tokens.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { createThrottleTracker } from './throttle-tracker.js';

/**
 * Rate limiting shared across API processes through Redis. The default limit
 * applies to every route through the global `ThrottlerGuard`. Sensitive routes
 * tighten it with `@Throttle({ default: { limit, ttl } })`, and health checks
 * opt out with `@SkipThrottle()`.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ENV, REDIS],
      useFactory: (env: Env, redis: Redis): ThrottlerModuleOptions => ({
        throttlers: [
          {
            name: 'default',
            ttl: env.THROTTLE_TTL_MS,
            limit: env.THROTTLE_LIMIT,
          },
        ],
        storage: new RedisThrottlerStorage(redis),
        getTracker: createThrottleTracker(env.SESSION_SECRETS),
        errorMessage: 'Too many requests. Please try again later.',
      }),
    }),
  ],
  exports: [ThrottlerModule],
})
export class ThrottlingModule {}
