import { randomUUID } from 'node:crypto';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { RequestCleanupService } from '../delivery-requests/request-cleanup.service.js';
import { RequestExpiryService } from '../delivery-requests/request-expiry.service.js';
import { DistanceCalculatorService } from '../locations/distance-calculator.service.js';
import { MissedSearchesService } from '../locations/missed-searches.service.js';
import { MediaService } from '../media/media.service.js';
import { PaymentSessionService } from '../payments/payment-session.service.js';
import { ProductViewsService } from '../product-views/product-views.service.js';
import { StockHoldService } from '../stock-holds/stock-hold.service.js';
import { JOBS_QUEUE } from './jobs.constants.js';
import { OutboxDrainService } from './outbox.drain.service.js';
import { type SmsDelivery, SmsService } from './sms.service.js';

@Processor(JOBS_QUEUE)
export class JobsProcessor extends WorkerHost {
  private readonly logger = new Logger(JobsProcessor.name);

  constructor(
    private readonly sms: SmsService,
    private readonly sessions: PaymentSessionService,
    private readonly outbox: OutboxDrainService,
    private readonly holds: StockHoldService,
    private readonly requests: RequestExpiryService,
    private readonly oldRequests: RequestCleanupService,
    private readonly media: MediaService,
    private readonly distances: DistanceCalculatorService,
    private readonly misses: MissedSearchesService,
    private readonly views: ProductViewsService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    const delivery: SmsDelivery = {
      // Jobs from before this version have no message id.
      messageId: String(job.data.messageId ?? randomUUID()),
      lastAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
    };
    if (job.name === 'sms.send') {
      const orderId = String(job.data.orderId ?? '');
      const kind =
        job.data.kind === 'payment'
          ? 'payment_confirmed'
          : job.data.kind === 'dispatch'
            ? 'dispatched'
            : 'order_placed';
      if (orderId) await this.sms.sendForOrder(orderId, kind, delivery);
      return;
    }
    if (job.name === 'sms.application') {
      const { customerId, phone, approved, reason } = job.data;
      await this.sms.sendApplicationResult(
        {
          customerId: String(customerId),
          phone: String(phone),
          approved: approved === true,
          reason: typeof reason === 'string' ? reason : '',
        },
        delivery,
      );
      return;
    }
    if (job.name === 'sms.driver-request') {
      await this.sms.sendDriverRequest(String(job.data.requestId), delivery);
      return;
    }
    if (job.name === 'sms.driver-cancelled') {
      await this.sms.sendDriverCancelled(
        String(job.data.requestId),
        job.data.orderNumbers as string[],
        delivery,
      );
      return;
    }
    if (job.name === 'delivery-request.sweep') {
      await this.requests.expireDue();
      return;
    }
    if (job.name === 'delivery-request.cleanup') {
      await this.oldRequests.clean();
      return;
    }
    if (job.name === 'licence.sweep') {
      await this.media.sweepUnusedUploads();
      return;
    }
    if (job.name === 'place-distance.run') {
      await this.distances.run();
      return;
    }
    if (job.name === 'place-search.cleanup') {
      await this.misses.clean();
      return;
    }
    if (job.name === 'product-views.save') {
      await this.views.saveTotals();
      return;
    }
    if (job.name === 'reservation.expire') {
      const orderId = String(job.data.orderId ?? '');
      if (orderId) await this.sessions.expire(orderId);
      return;
    }
    if (job.name === 'reservation.sweep') {
      await this.sessions.expireDue();
      return;
    }
    if (job.name === 'stock-hold.sweep') {
      await this.holds.sweepExpired();
      return;
    }
    if (job.name === 'stock-hold.reconcile') {
      await this.holds.reconcile();
      return;
    }
    if (job.name === 'outbox.drain') {
      await this.outbox.drain();
      return;
    }
    this.logger.warn(`Unknown job ${job.name}`);
  }
}
