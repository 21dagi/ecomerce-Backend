import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { LoginThrottle, tooManyAttempts } from './login-throttle.service.js';

function createMockRedis(initialCount = 0) {
  let count = initialCount;
  const exec = vi.fn(async () => [
    [null, ++count],
    [null, 1],
  ]);
  const multi = vi.fn(() => ({
    incr: vi.fn().mockReturnThis(),
    expire: vi.fn().mockReturnThis(),
    exec,
  }));
  const get = vi.fn(async () => (count === 0 ? null : String(count)));
  const del = vi.fn(async () => {
    count = 0;
    return 1;
  });
  return { multi, get, del } as unknown as Redis;
}

describe('LoginThrottle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('locks customer at 10 failures and staff at 5 failures', async () => {
    const customerRedis = createMockRedis(9);
    const customerThrottle = new LoginThrottle(customerRedis);
    expect(await customerThrottle.isLocked('customer', 'a@b.et')).toBe(false);
    await customerThrottle.recordFailure('customer', 'a@b.et');
    expect(await customerThrottle.isLocked('customer', 'a@b.et')).toBe(true);

    const staffRedis = createMockRedis(4);
    const staffThrottle = new LoginThrottle(staffRedis);
    expect(await staffThrottle.isLocked('staff', 's@b.et')).toBe(false);
    await staffThrottle.recordFailure('staff', 's@b.et');
    expect(await staffThrottle.isLocked('staff', 's@b.et')).toBe(true);
  });

  it('applies progressive delay after 3 failures capped at 2s', async () => {
    vi.useFakeTimers();
    const redis = createMockRedis(2);
    const throttle = new LoginThrottle(redis);

    // 3rd failure: no delay
    await throttle.recordFailure('customer', 'a@b.et');

    // 4th failure: 250ms * 2^(4-3) = 500ms
    const p4 = throttle.recordFailure('customer', 'a@b.et');
    await vi.advanceTimersByTimeAsync(500);
    await p4;

    // 7th failure: 250ms * 2^4 = 4000ms -> capped at 2000ms
    const redisHigh = createMockRedis(6);
    const throttleHigh = new LoginThrottle(redisHigh);
    const p7 = throttleHigh.recordFailure('customer', 'a@b.et');
    await vi.advanceTimersByTimeAsync(2000);
    await p7;

    vi.useRealTimers();
  });

  it('resets counter and fails open if Redis errors', async () => {
    const redis = createMockRedis(5);
    const throttle = new LoginThrottle(redis);
    await throttle.reset('staff', 's@b.et');
    expect(await throttle.isLocked('staff', 's@b.et')).toBe(false);

    const brokenRedis = {
      get: vi.fn().mockRejectedValue(new Error('redis down')),
      del: vi.fn().mockRejectedValue(new Error('redis down')),
      multi: vi.fn(() => {
        throw new Error('redis down');
      }),
    } as unknown as Redis;
    const brokenThrottle = new LoginThrottle(brokenRedis);
    expect(await brokenThrottle.isLocked('customer', 'a@b.et')).toBe(false);
    await expect(
      brokenThrottle.recordFailure('customer', 'a@b.et'),
    ).resolves.toBeUndefined();
    await expect(
      brokenThrottle.reset('customer', 'a@b.et'),
    ).resolves.toBeUndefined();
  });

  it('builds a 429 RATE_LIMITED AppError for tooManyAttempts()', () => {
    const err = tooManyAttempts();
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
  });
});
