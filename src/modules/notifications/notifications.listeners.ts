import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { describeError } from '../../common/errors/describe-error.js';
import {
  STOCK_LOW,
  type StockChangedEvent,
} from '../inventory/inventory.events.js';
import { NotificationsService } from './notifications.service.js';

@Injectable()
export class NotificationsListeners {
  private readonly logger = new Logger(NotificationsListeners.name);

  constructor(private readonly notifications: NotificationsService) {}

  @OnEvent(STOCK_LOW, { async: true })
  async onStockLow(event: StockChangedEvent): Promise<void> {
    try {
      await this.notifications.notifyStaff({
        kind: 'stock',
        title: 'Low stock',
        body: `${event.quantityAfter} left`,
        href: '/admin/products/inventory',
        entity: 'product',
        entityId: event.productId,
      });
    } catch (error) {
      this.logger.warn(`stock.low notify failed: ${describeError(error)}`);
    }
  }
}
