import { z } from 'zod';

const emptyToUndefined = (value: unknown) =>
  value === '' || value === undefined || value === null ? undefined : value;

export const CatalogLocaleQuery = z.object({
  locale: z.preprocess(
    emptyToUndefined,
    z.enum(['en', 'am', 'om']).optional(),
  ),
});
export type CatalogLocaleQuery = z.output<typeof CatalogLocaleQuery>;
