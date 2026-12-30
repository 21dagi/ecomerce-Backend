import { z } from 'zod';

export const BankAccountBody = z.object({
  /** The bank in the storefront's list: `cbe`, `awash`. */
  bankCode: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,40}$/),
  bankName: z.string().trim().min(2).max(60),
  accountName: z.string().trim().min(2).max(120),
  /** Spaces and dashes are only for reading. */
  accountNumber: z
    .string()
    .trim()
    .transform((value) => value.replace(/[\s-]/g, ''))
    .pipe(
      z.string().regex(/^\d{6,24}$/, 'Enter only the digits of the account.'),
    ),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});
export type BankAccountBody = z.output<typeof BankAccountBody>;
