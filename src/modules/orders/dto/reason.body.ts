import { z } from 'zod';

export const ReasonBody = z.object({
  reason: z.string().trim().min(1).max(400),
});

export type ReasonBody = z.output<typeof ReasonBody>;
