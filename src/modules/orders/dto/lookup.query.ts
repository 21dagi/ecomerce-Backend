import { z } from 'zod';

export const LookupQuery = z.object({
  orderNumber: z
    .string()
    .trim()
    .regex(/^GIBE-\d{4}-\d+$/, 'must be an order number'),
  phone: z.string().trim().min(9).max(20),
});

export type LookupQuery = z.output<typeof LookupQuery>;
