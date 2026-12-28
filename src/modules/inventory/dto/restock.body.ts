import { z } from 'zod';

/** Units that arrived for products the store already sells. */
export const RestockBody = z.object({
  /** Made once per attempt, so sending the same form twice adds stock once. */
  requestId: z.uuid(),
  /** Supplier or invoice number. */
  note: z.string().trim().max(240).optional(),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        variantId: z.uuid().nullable().optional(),
        quantity: z.number().int().min(1).max(100_000),
      }),
    )
    .min(1)
    .max(200)
    .refine(
      (items) =>
        new Set(
          items.map((item) => `${item.productId}:${item.variantId ?? ''}`),
        ).size === items.length,
      'each product can be listed once',
    ),
});
export type RestockBody = z.output<typeof RestockBody>;
