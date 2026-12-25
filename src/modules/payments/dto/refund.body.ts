import { z } from 'zod';

export const RequestRefundBody = z.object({
  amountEtb: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(400),
});

export type RequestRefundBody = z.output<typeof RequestRefundBody>;

export const CompleteRefundBody = z.object({
  chapaRefundId: z.string().trim().min(1).max(120),
});

export type CompleteRefundBody = z.output<typeof CompleteRefundBody>;
