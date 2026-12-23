import { Inject, Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { Redis } from 'ioredis';
import { REDIS } from '../../../redis/redis.tokens.js';
import { checkDependency } from './check-dependency.js';

@Injectable()
export class RedisHealthIndicator {
  private readonly logger = new Logger(RedisHealthIndicator.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly health: HealthIndicatorService,
  ) {}

  isHealthy(key = 'redis') {
    return checkDependency(this.health, this.logger, key, async () => {
      const reply = await this.redis.ping();
      if (reply !== 'PONG') {
        throw new Error(`unexpected PING reply: ${JSON.stringify(reply)}`);
      }
    });
  }
}
