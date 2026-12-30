import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  JOBS_QUEUE,
  KEEP_JOBS,
} from './modules/notifications/jobs.constants.js';

const SECOND = 1_000;
const HOUR = 3_600 * SECOND;

const SCHEDULE = [
  ['outbox.drain', 2 * SECOND],
  ['stock-hold.sweep', 15 * SECOND],
  ['delivery-request.sweep', 15 * SECOND],
  ['reservation.sweep', 60 * SECOND],
  ['place-distance.run', 60 * SECOND],
  ['product-views.save', 600 * SECOND],
  ['stock-hold.reconcile', HOUR],
  ['delivery-request.cleanup', HOUR],
  ['licence.sweep', HOUR],
  ['place-search.cleanup', 24 * HOUR],
] as const;

@Injectable()
export class WorkerScheduler implements OnModuleInit {
  private readonly logger = new Logger(WorkerScheduler.name);

  constructor(@InjectQueue(JOBS_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    for (const [name, every] of SCHEDULE) {
      await this.queue.upsertJobScheduler(
        name,
        { every },
        { name, data: {}, opts: KEEP_JOBS },
      );
    }
    this.logger.log(`Scheduled ${SCHEDULE.map(([name]) => name).join(', ')}`);
  }
}
