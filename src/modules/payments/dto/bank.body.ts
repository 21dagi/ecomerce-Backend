import { z } from 'zod';

export const StartReceiptBody = z.object({
  phone: z.string().trim().min(9).max(20),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  byteSize: z.number().int().positive().max(5_000_000),
  payerName: z.string().trim().max(120).optional(),
  bankName: z.string().trim().max(120).optional(),
  transferReference: z.string().trim().max(80).optional(),
});

export const ConfirmReceiptBody = z.object({
  phone: z.string().trim().min(9).max(20),
  mediaId: z.uuid(),
  payerName: z.string().trim().max(120).optional(),
  bankName: z.string().trim().max(120).optional(),
  transferReference: z.string().trim().max(80).optional(),
});

export const SubmitReferenceBody = z.object({
  phone: z.string().trim().min(9).max(20),
  bankName: z.string().trim().min(1).max(120),
  transferReference: z.string().trim().min(3).max(80),
  payerName: z.string().trim().max(120).optional(),
});

export const RejectBankBody = z.object({
  reason: z.string().trim().min(1).max(400),
});

export type StartReceiptBody = z.output<typeof StartReceiptBody>;
export type ConfirmReceiptBody = z.output<typeof ConfirmReceiptBody>;
export type SubmitReferenceBody = z.output<typeof SubmitReferenceBody>;
export type RejectBankBody = z.output<typeof RejectBankBody>;
