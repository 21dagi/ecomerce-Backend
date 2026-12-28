import { z } from 'zod';

export const PayBody = z.object({
  paymentMethod: z.enum(['CHAPA', 'TELEBIRR', 'CBE', 'BANK_TRANSFER']),
});

export type PayBody = z.output<typeof PayBody>;
