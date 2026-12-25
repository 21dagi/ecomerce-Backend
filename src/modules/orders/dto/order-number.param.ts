import { z } from 'zod';

export const OrderNumberParam = z
  .string()
  .trim()
  .regex(/^GIBE-\d{4}-\d+$/, 'must be an order number');

export type OrderNumberParam = z.output<typeof OrderNumberParam>;
