import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { describeError } from '../../common/errors/describe-error.js';
import { STOCK_LOW, type StockChangedEvent } from './inventory.events.js';

/** Side effects after a stock write. Failures stay here; the write already committed. */
@Injectable()
export class InventoryListeners {
  private readonly logger = new Logger(InventoryListeners.name);

  @OnEvent(STOCK_LOW, { async: true })
  onStockLow(event: StockChangedEvent): void {
    try {
      this.logger.debug(
        `stock.low product ${event.productId} qty ${event.quantityAfter}`,
      );
    } catch (error) {
      this.logger.warn(`stock.low ${event.productId}: ${describeError(error)}`);
    }
  }
}
