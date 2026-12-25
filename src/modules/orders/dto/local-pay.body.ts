import { z } from 'zod';

export const LocalPayBody = z.object({
  txRef: z.string().trim().min(8).max(80),
});

export type LocalPayBody = z.output<typeof LocalPayBody>;
