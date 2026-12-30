import { Injectable } from '@nestjs/common';
import { ReviewPromptsRepository } from './review-prompts.repository.js';

const DAY = 24 * 60 * 60_000;
/** Older deliveries are not asked about. */
const ASK_WITHIN = 30 * DAY;
/** How long to wait after each time the customer closed the question. */
const ASK_AGAIN = [1 * DAY, 3 * DAY, 7 * DAY];

/** Asks buyers to rate what was delivered, without nagging. */
@Injectable()
export class ReviewPromptsService {
  constructor(private readonly prompts: ReviewPromptsRepository) {}

  async next(customerId: string, now = new Date()) {
    // Closing one order must not bring up the next one right away.
    const quietSince = new Date(now.getTime() - DAY);
    if (await this.prompts.closedSince(customerId, quietSince)) {
      return { order: null };
    }
    const order = await this.prompts.due(customerId, {
      now,
      deliveredAfter: new Date(now.getTime() - ASK_WITHIN),
    });
    if (!order) return { order: null };
    return {
      order: {
        orderNumber: order.orderNumber,
        deliveredAt: order.deliveredAt!.toISOString(),
        items: await this.prompts.unreviewed(customerId, order.id),
      },
    };
  }

  async close(
    customerId: string,
    orderNumber: string,
    now = new Date(),
  ): Promise<void> {
    const order = await this.prompts.findOwn(customerId, orderNumber);
    if (!order) return;
    const wait = ASK_AGAIN[order.timesClosed ?? 0];
    await this.prompts.close(order.id, {
      now,
      nextAt: wait === undefined ? null : new Date(now.getTime() + wait),
    });
  }
}
