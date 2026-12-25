import { z } from 'zod';

export const AddCartItemBody = z.object({
  productId: z.uuid(),
  variantId: z.uuid().optional(),
  quantity: z.coerce.number().int().min(1).max(999).default(1),
});

export type AddCartItemBody = z.output<typeof AddCartItemBody>;
