import { z } from 'zod';

export const DispatchBody = z.object({
  orderNumbers: z
    .array(
      z
        .string()
        .trim()
        .regex(/^GIBE-\d{4}-\d+$/, 'must be an order number'),
    )
    .min(1)
    .max(50),
  courierId: z.uuid(),
  expectedOn: z
    .union([
      z.literal(''),
      z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/),
    ])
    .optional(),
  reference: z.string().trim().max(80).optional(),
});

export type DispatchBody = z.output<typeof DispatchBody>;
