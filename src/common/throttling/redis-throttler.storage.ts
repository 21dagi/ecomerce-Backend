import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Redis, Result } from 'ioredis';

/**
 * One atomic step for a key. Counts hits in a fixed window of `ttl` ms. When
 * the count goes over `limit`, it blocks the key for `blockDuration` ms and
 * resets the count, so counting restarts after the block, as Nest's in-memory
 * storage does. A block duration of 0 or less never blocks; extra hits are
 * refused until the window ends.
 *
 * KEYS[1] hit counter, KEYS[2] block marker
 * ARGV[1] ttl ms, ARGV[2] limit, ARGV[3] blockDuration ms
 * Returns { totalHits, msUntilWindowEnds, isBlocked (0|1), msUntilBlockEnds }
 */
const THROTTLE_SCRIPT = `
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockDuration = tonumber(ARGV[3])

local blockLeft = redis.call('PTTL', KEYS[2])
if blockLeft > 0 then
  local hits = tonumber(redis.call('GET', KEYS[1]) or '0')
  return { math.max(hits, limit + 1), blockLeft, 1, blockLeft }
end

local hits = redis.call('INCR', KEYS[1])
local windowLeft = redis.call('PTTL', KEYS[1])
if windowLeft < 0 then
  redis.call('PEXPIRE', KEYS[1], ttl)
  windowLeft = ttl
end

if hits > limit then
  if blockDuration > 0 then
    redis.call('SET', KEYS[2], '1', 'PX', blockDuration)
    redis.call('DEL', KEYS[1])
    return { hits, windowLeft, 1, blockDuration }
  end
  return { hits, windowLeft, 1, windowLeft }
end

return { hits, windowLeft, 0, 0 }
`;

const KEY_PREFIX = 'throttle:';

declare module 'ioredis' {
  interface RedisCommander<Context> {
    gibeThrottle(
      hitsKey: string,
      blockKey: string,
      ttlMs: number,
      limit: number,
      blockDurationMs: number,
    ): Result<[number, number, number, number], Context>;
  }
}

/**
 * Rate-limit counters in Redis, so every API process shares the same limits.
 * Nest's default storage is in-memory and per process.
 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: Redis) {
    // defineCommand runs the script with EVALSHA and resends it if Redis has
    // flushed its script cache.
    redis.defineCommand('gibeThrottle', {
      numberOfKeys: 2,
      lua: THROTTLE_SCRIPT,
    });
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): ReturnType<ThrottlerStorage['increment']> {
    const base = `${KEY_PREFIX}${throttlerName}:${key}`;
    const [totalHits, windowLeftMs, blocked, blockLeftMs] =
      await this.redis.gibeThrottle(
        base,
        `${base}:block`,
        ttl,
        limit,
        blockDuration,
      );
    // Nest expects both remaining times in whole seconds.
    return {
      totalHits,
      timeToExpire: Math.ceil(windowLeftMs / 1000),
      isBlocked: blocked === 1,
      timeToBlockExpire: Math.ceil(blockLeftMs / 1000),
    };
  }
}
