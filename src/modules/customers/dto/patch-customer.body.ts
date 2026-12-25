import { z } from 'zod';

export const PatchCustomerBody = z.object({
  note: z.string().trim().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  blocked: z.boolean().optional(),
  blockedReason: z.string().trim().max(400).optional(),
});

export type PatchCustomerBody = z.output<typeof PatchCustomerBody>;
