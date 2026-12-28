import { z } from 'zod';

export const RestockBrandsQuery = z.object({ categoryId: z.uuid() });
export type RestockBrandsQuery = z.output<typeof RestockBrandsQuery>;

export const NO_BRAND = 'none';

export const RestockProductsQuery = z.object({
  categoryId: z.uuid(),
  /** Comma separated brand ids. `none` is products without a brand. */
  brands: z
    .string()
    .max(4000)
    .optional()
    .transform((value) => value?.split(',').filter(Boolean) ?? [])
    .pipe(z.array(z.union([z.uuid(), z.literal(NO_BRAND)])).max(100)),
  q: z.string().trim().max(120).optional(),
});
export type RestockProductsQuery = z.output<typeof RestockProductsQuery>;
