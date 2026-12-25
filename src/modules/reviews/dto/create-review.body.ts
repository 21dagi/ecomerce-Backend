import { z } from 'zod';

export const CreateReviewBody = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
  title: z.string().trim().max(160).optional(),
  customerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  orderNumber: z.string().trim().max(40).optional(),
});

export type CreateReviewBody = z.output<typeof CreateReviewBody>;
