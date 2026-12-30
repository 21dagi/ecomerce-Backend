import { z } from 'zod';

export const CreateReviewBody = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  /** Left out: only stars. */
  comment: z.string().trim().max(2000).optional(),
});

export type CreateReviewBody = z.output<typeof CreateReviewBody>;
