import { z } from 'zod';

export const PatchReviewBody = z.object({
  status: z.enum(['published', 'hidden']),
  note: z.string().trim().max(400).optional(),
});

export type PatchReviewBody = z.output<typeof PatchReviewBody>;
