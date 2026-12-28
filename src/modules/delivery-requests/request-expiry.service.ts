import { Injectable, Logger } from '@nestjs/common';
import { describeError } from '../../common/errors/describe-error.js';
import { DeliveryRequestsRepository } from './delivery-requests.repository.js';

/** Ends requests nobody answered in time, so staff can ask another driver. */
@Injectable()
export class RequestExpiryService {
  private readonly logger = new Logger(RequestExpiryService.name);

  constructor(private readonly requests: DeliveryRequestsRepository) {}

  /** Run by the worker. */
  async expireDue(): Promise<void> {
    for (const id of await this.requests.dueIds(new Date())) {
      try {
        await this.expire(id);
      } catch (error) {
        // The next sweep tries again.
        this.logger.warn(
          `Could not expire delivery request ${id}: ${describeError(error)}`,
        );
      }
    }
  }

  /** So these orders can move on without waiting for the worker. */
  async expireForOrders(orderNumbers: string[]): Promise<void> {
    for (const id of await this.requests.dueIds(new Date(), orderNumbers)) {
      await this.expire(id);
    }
  }

  private async expire(id: string): Promise<void> {
    await this.requests.transaction(async (tx) => {
      const locked = await this.requests.lockRequest(tx, id);
      if (!locked) return;
      const { request } = locked;
      // The driver answered, or staff cancelled, just before this.
      if (request.status !== 'waiting' || request.expiresAt > new Date()) {
        return;
      }
      const current = locked.links.filter(({ link }) => link.isCurrent);
      await this.requests.update(tx, id, { status: 'expired' });
      await this.requests.endLinks(
        tx,
        current.map(({ link }) => link.id),
      );
      await this.requests.addOrderEvents(
        tx,
        current.map(({ link }) => link.orderId),
        'driver-problem',
        `${request.driverName} did not answer in time`,
        null,
      );
      await this.requests.addOutbox(tx, 'driver.answered', {
        requestId: id,
        outcome: 'expired',
        driverName: request.driverName,
        reason: null,
        orderNumbers: current.map(({ orderNumber }) => orderNumber),
      });
    });
  }
}
