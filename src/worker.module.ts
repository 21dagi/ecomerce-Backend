import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AppConfigModule } from './config/config.module.js';
import { ENV } from './config/env.js';
import type { Env } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { CatalogCacheModule } from './modules/catalog/catalog-cache.module.js';
import { DeliveryRequestsModule } from './modules/delivery-requests/delivery-requests.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { LocationsModule } from './modules/locations/locations.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { JobsProcessor } from './modules/notifications/jobs.processor.js';
import {
  JOBS_QUEUE,
  KEEP_JOBS,
} from './modules/notifications/jobs.constants.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OutboxDrainService } from './modules/notifications/outbox.drain.service.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { ProductViewsModule } from './modules/product-views/product-views.module.js';
import { StockHoldsModule } from './modules/stock-holds/stock-holds.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { WorkerScheduler } from './worker.scheduler.js';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    EventEmitterModule.forRoot(),
    CatalogCacheModule,
    InventoryModule,
    StockHoldsModule,
    NotificationsModule,
    PaymentsModule,
    MediaModule,
    LocationsModule,
    ProductViewsModule,
    DeliveryRequestsModule,
    BullModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        connection: {
          url: env.REDIS_URL,
          maxRetriesPerRequest: null,
        },
      }),
    }),
    BullModule.registerQueue({
      name: JOBS_QUEUE,
      defaultJobOptions: KEEP_JOBS,
    }),
  ],
  providers: [OutboxDrainService, JobsProcessor, WorkerScheduler],
})
export class WorkerModule {}
