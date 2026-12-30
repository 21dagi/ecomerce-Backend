import { z } from 'zod';
import { BuyNowItem } from '../../stock-holds/dto/buy-now-item.js';

export const PreviewDiscountBody = z.object({
  code: z.string().trim().min(1).max(40),
  /** Check it against this instead of the cart. */
  buyNow: BuyNowItem.optional(),
});

export type PreviewDiscountBody = z.output<typeof PreviewDiscountBody>;
