import { z } from 'zod';
import { ListProductsQuery } from './list-products.query.js';

const emptyToUndefined = (value: unknown) =>
  value === '' || value === undefined || value === null ? undefined : value;

export const HotDealsStripQuery = z.object({
  locale: z.preprocess(
    emptyToUndefined,
    z.enum(['en', 'am', 'om']).optional(),
  ),
  limit: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(24).optional(),
  ),
});

export type HotDealsStripQuery = z.output<typeof HotDealsStripQuery>;

export const HotDealsListQuery = ListProductsQuery;
export type HotDealsListQuery = z.output<typeof HotDealsListQuery>;
