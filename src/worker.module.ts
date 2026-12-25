import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AppConfigModule } from './config/config.module.js';
import { ENV } from './config/env.js';
import type { Env } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { JobsProcessor } from './modules/notifications/jobs.processor.js';
import { JOBS_QUEUE } from './modules/notifications/jobs.constants.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OutboxDrainService } from './modules/notifications/outbox.drain.service.js';
import { RedisModule } from './redis/redis.module.js';
import { WorkerScheduler } from './worker.scheduler.js';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    DatabaseModule,
    RedisModule,
    EventEmitterModule.forRoot(),
    InventoryModule,
    NotificationsModule,
    BullModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        connection: {
          url: env.REDIS_URL,
          maxRetriesPerRequest: null,
        },
      }),
    }),
    BullModule.registerQueue({ name: JOBS_QUEUE }),
  ],
  providers: [OutboxDrainService, JobsProcessor, WorkerScheduler],
})
export class WorkerModule {}
