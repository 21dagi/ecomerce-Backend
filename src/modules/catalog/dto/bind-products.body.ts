import { z } from 'zod';

export const BindProductsBody = z.object({
  field: z.enum(['brandId', 'categoryId']),
  termId: z.uuid(),
  productIds: z.array(z.uuid()).max(2000),
});
export type BindProductsBody = z.output<typeof BindProductsBody>;
