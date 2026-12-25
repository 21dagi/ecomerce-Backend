import { z } from 'zod';

export const DeliverBody = z.object({
  receivedBy: z.string().trim().max(120).optional(),
  cashCollected: z.boolean().optional(),
});

export type DeliverBody = z.output<typeof DeliverBody>;
