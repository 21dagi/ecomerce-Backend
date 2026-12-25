import { z } from 'zod';

export const AdjustStockBody = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().optional(),
  quantity: z.number().int().min(0),
  reason: z.enum([
    'Received',
    'Returned',
    'Damaged',
    'Count correction',
    'Product edit',
  ]),
  note: z.string().trim().max(240).optional(),
});
export type AdjustStockBody = z.output<typeof AdjustStockBody>;
