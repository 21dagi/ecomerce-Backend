import { z } from 'zod';

export const OrderNumbersBody = z.object({
  orderNumbers: z
    .array(
      z
        .string()
        .trim()
        .regex(/^GIBE-\d{4}-\d+$/, 'must be an order number'),
    )
    .min(1)
    .max(50),
});

export type OrderNumbersBody = z.output<typeof OrderNumbersBody>;
