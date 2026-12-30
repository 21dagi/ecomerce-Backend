import { z } from 'zod';
import { BuyNowItem } from './buy-now-item.js';

export const BeginHoldBody = z.object({
  /**
   * Lower the quantities to what is still available and hold that. Without it a
   * short item is refused, so a quantity never changes behind the buyer's back.
   */
  acceptAvailable: z.boolean().default(false),
  /** Hold this instead of the cart. */
  buyNow: BuyNowItem.optional(),
});

export type BeginHoldBody = z.output<typeof BeginHoldBody>;
