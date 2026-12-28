import { z } from 'zod';

export const ProductIdParam = z.uuid();
export type ProductIdParam = z.output<typeof ProductIdParam>;

export const ProductHistoryQuery = z.object({
  type: z.enum(['all', 'added', 'sold', 'other']).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type ProductHistoryQuery = z.output<typeof ProductHistoryQuery>;
