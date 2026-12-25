import { z } from 'zod';

export const PreviewDiscountBody = z.object({
  code: z.string().trim().min(1).max(40),
});

export type PreviewDiscountBody = z.output<typeof PreviewDiscountBody>;
