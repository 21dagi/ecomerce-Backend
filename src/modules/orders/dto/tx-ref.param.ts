import { z } from 'zod';

export const TxRefParam = z
  .string()
  .trim()
  .min(8)
  .max(80)
  .regex(/^[A-Za-z0-9._-]+$/, 'must be a transaction reference');

export type TxRefParam = z.output<typeof TxRefParam>;
