import {
  Controller,
  Get,
  HttpStatus,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { SkipThrottle } from '@nestjs/throttler';
import {
  HealthCheck,
  type HealthCheckResult,
  HealthCheckService,
} from '@nestjs/terminus';
import { Public } from '../identity/access/access.decorators.js';
import { MinioHealthIndicator } from './indicators/minio.indicator.js';
import { PostgresHealthIndicator } from './indicators/postgres.indicator.js';
import { RedisHealthIndicator } from './indicators/redis.indicator.js';

@Controller('health')
@Public()
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly postgres: PostgresHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly minio: MinioHealthIndicator,
  ) {}

  /**
   * Is the API running.
   *
   * Touches nothing else, so a database outage does not change the answer.
   */
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Are Postgres, Redis and storage reachable.
   *
   * 503 with the state of each when one is down.
   */
  @Get('ready')
  @HealthCheck()
  async ready(
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<HealthCheckResult> {
    try {
      return await this.health.check([
        () => this.postgres.isHealthy(),
        () => this.redis.isHealthy(),
        () => this.minio.isHealthy(),
      ]);
    } catch (error) {
      // Terminus reports "down" as a 503 exception carrying the per-dependency
      // result. Return that result as the body instead of the generic error shape.
      if (error instanceof ServiceUnavailableException) {
        response.status(HttpStatus.SERVICE_UNAVAILABLE);
        return error.getResponse() as HealthCheckResult;
      }
      throw error;
    }
  }
}
