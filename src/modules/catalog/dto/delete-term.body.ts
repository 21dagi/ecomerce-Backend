import { z } from 'zod';

/** Replacement is optional: products may move to "no brand/category". */
export const DeleteTermBody = z
  .object({
    replacementId: z.uuid().nullable().optional(),
  })
  .default({});
export type DeleteTermBody = z.output<typeof DeleteTermBody>;
