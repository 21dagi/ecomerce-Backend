import { z } from 'zod';

export const PatchCartItemBody = z.object({
  quantity: z.coerce.number().int().min(0).max(999),
});

export type PatchCartItemBody = z.output<typeof PatchCartItemBody>;
