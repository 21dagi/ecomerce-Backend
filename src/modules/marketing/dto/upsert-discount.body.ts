import { z } from 'zod';

const money = z.union([z.string(), z.number()]).transform((value) => String(value));
const dateOrEmpty = z
  .string()
  .trim()
  .regex(/^$|^\d{4}-\d{2}-\d{2}$/)
  .optional();

export const UpsertDiscountBody = z.object({
  code: z.string().trim().min(1).max(40),
  kind: z.enum(['percent', 'fixed']),
  value: money,
  minOrderEtb: money.optional(),
  usageLimit: z.coerce.number().int().min(0).max(1_000_000).optional(),
  startsOn: dateOrEmpty,
  endsOn: dateOrEmpty,
  active: z.boolean().optional(),
});

export const PatchDiscountBody = UpsertDiscountBody.partial();

export type UpsertDiscountBody = z.output<typeof UpsertDiscountBody>;
export type PatchDiscountBody = z.output<typeof PatchDiscountBody>;
