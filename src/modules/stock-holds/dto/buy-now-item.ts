import { z } from 'zod';

/** One product bought straight away. The cart is not used and not changed. */
export const BuyNowItem = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().default(null),
  quantity: z.coerce.number().int().min(1).max(999),
});

export type BuyNowItem = z.output<typeof BuyNowItem>;
