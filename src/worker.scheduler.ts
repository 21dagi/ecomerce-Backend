import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { JOBS_QUEUE } from './modules/notifications/jobs.constants.js';

@Injectable()
export class WorkerScheduler implements OnModuleInit {
  private readonly logger = new Logger(WorkerScheduler.name);

  constructor(@InjectQueue(JOBS_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'outbox.drain',
      { every: 2_000 },
      { name: 'outbox.drain', data: {} },
    );
    await this.queue.upsertJobScheduler(
      'reservation.sweep',
      { every: 60_000 },
      { name: 'reservation.sweep', data: {} },
    );
    await this.queue.upsertJobScheduler(
      'stock-hold.sweep',
      { every: 15_000 },
      { name: 'stock-hold.sweep', data: {} },
    );
    await this.queue.upsertJobScheduler(
      'stock-hold.reconcile',
      { every: 60 * 60_000 },
      { name: 'stock-hold.reconcile', data: {} },
    );
    this.logger.log('Scheduled outbox drain, reservation and hold sweeps');
  }
}
