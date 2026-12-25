import { z } from 'zod';

const emptyToUndefined = (value: unknown) =>
  value === '' || value === undefined || value === null ? undefined : value;

export const SearchHintsQuery = z.object({
  locale: z.preprocess(
    emptyToUndefined,
    z.enum(['en', 'am', 'om']).optional(),
  ),
  q: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(120).optional(),
  ),
  category: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).max(80).optional(),
  ),
});
export type SearchHintsQuery = z.output<typeof SearchHintsQuery>;

export const RecordSearchBody = z.object({
  query: z.string().trim().min(1).max(120),
  resultCount: z.coerce.number().int().min(0).max(10_000).optional(),
  locale: z.enum(['en', 'am', 'om']).optional(),
  category: z.string().trim().min(1).max(80).optional(),
});
export type RecordSearchBody = z.output<typeof RecordSearchBody>;
