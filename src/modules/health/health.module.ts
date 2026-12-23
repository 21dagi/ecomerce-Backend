import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller.js';
import { MinioHealthIndicator } from './indicators/minio.indicator.js';
import { PostgresHealthIndicator } from './indicators/postgres.indicator.js';
import { RedisHealthIndicator } from './indicators/redis.indicator.js';

/** `GET /health/live` and `GET /health/ready`, for Docker, Nginx and orchestrators. */
@Module({
  // The indicators log failures themselves. Terminus's own logging would duplicate them.
  imports: [TerminusModule.forRoot({ logger: false })],
  controllers: [HealthController],
  providers: [
    PostgresHealthIndicator,
    RedisHealthIndicator,
    MinioHealthIndicator,
  ],
})
export class HealthModule {}
