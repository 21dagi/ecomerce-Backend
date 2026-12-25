import { z } from 'zod';

export const CreateQuoteBody = z.object({
  company: z.string().trim().max(160).optional(),
  contactName: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(9).max(20),
  email: z.string().trim().email().max(160).optional().or(z.literal('')),
  need: z.string().trim().min(1).max(4000),
});

export const PatchQuoteBody = z.object({
  status: z.enum(['new', 'quoted', 'accepted', 'closed']).optional(),
  note: z.string().trim().max(2000).optional(),
  quotedTotalEtb: z.union([z.string(), z.number()]).optional(),
});

export type CreateQuoteBody = z.output<typeof CreateQuoteBody>;
export type PatchQuoteBody = z.output<typeof PatchQuoteBody>;
