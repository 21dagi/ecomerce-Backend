import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ReservationExpiryService } from '../inventory/reservation-expiry.service.js';
import { JOBS_QUEUE } from './jobs.constants.js';
import { OutboxDrainService } from './outbox.drain.service.js';
import { SmsService } from './sms.service.js';

@Processor(JOBS_QUEUE)
export class JobsProcessor extends WorkerHost {
  private readonly logger = new Logger(JobsProcessor.name);

  constructor(
    private readonly sms: SmsService,
    private readonly expiry: ReservationExpiryService,
    private readonly outbox: OutboxDrainService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'sms.send') {
      const orderId = String(job.data.orderId ?? '');
      const kind =
        job.data.kind === 'payment'
          ? 'payment_confirmed'
          : job.data.kind === 'dispatch'
            ? 'dispatched'
            : 'order_placed';
      if (orderId) await this.sms.sendForOrder(orderId, kind);
      return;
    }
    if (job.name === 'reservation.expire') {
      const orderId = String(job.data.orderId ?? '');
      if (orderId) await this.expiry.expireOrder(orderId);
      return;
    }
    if (job.name === 'reservation.sweep') {
      await this.expiry.sweep();
      return;
    }
    if (job.name === 'outbox.drain') {
      await this.outbox.drain();
      return;
    }
    this.logger.warn(`Unknown job ${job.name}`);
  }
}
