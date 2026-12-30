import { z } from 'zod';
import { BankAccountBody } from './bank-account.body.js';

export const RequestRefundBody = z.object({
  amountEtb: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(400),
});

export type RequestRefundBody = z.output<typeof RequestRefundBody>;

export const CompleteRefundBody = z.object({
  /** The bank or Chapa reference of the money sent back. */
  chapaRefundId: z.string().trim().min(1).max(120),
  /** The returned units can be sold again. */
  restock: z.boolean().default(false),
});

export type CompleteRefundBody = z.output<typeof CompleteRefundBody>;

export const RejectRefundBody = z.object({
  /** Shown to the buyer. */
  reason: z.string().trim().min(3).max(400),
});

export type RejectRefundBody = z.output<typeof RejectRefundBody>;

export const REFUND_REASONS = [
  'Damaged',
  'Wrong item',
  'Not as described',
  "Doesn't work",
  'Missing parts',
  'Changed my mind',
  'Other',
] as const;

const unique = (values: string[]) => new Set(values).size === values.length;

/** A buyer asks for money back. The server works out the amount. */
export const CustomerRefundBody = z.object({
  items: z
    .array(
      z.object({
        orderItemId: z.uuid(),
        quantity: z.number().int().min(1).max(10_000),
      }),
    )
    .min(1)
    .max(100)
    .refine((items) => unique(items.map((item) => item.orderItemId)), {
      message: 'Send each item once.',
    }),
  reason: z.enum(REFUND_REASONS),
  details: z.string().trim().min(3).max(1000),
  /** From `POST /me/refunds/photos`. */
  photoIds: z
    .array(z.uuid())
    .max(3)
    .refine(unique, { message: 'Send each photo once.' })
    .default([]),
  ...BankAccountBody.pick({
    bankCode: true,
    bankName: true,
    accountName: true,
    accountNumber: true,
  }).shape,
});

export type CustomerRefundBody = z.output<typeof CustomerRefundBody>;

export const StartRefundPhotoBody = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  byteSize: z.number().int().positive().max(5_000_000),
});

export type StartRefundPhotoBody = z.output<typeof StartRefundPhotoBody>;
