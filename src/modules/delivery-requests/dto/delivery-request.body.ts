import { z } from 'zod';
import { optionalText } from '../../drivers/dto/driver.body.js';
import { OrderNumbersBody } from '../../orders/dto/order-numbers.body.js';

/** Asks one driver to deliver these orders, with one SMS and one link. */
export const CreateRequestBody = OrderNumbersBody.extend({
  driverId: z.uuid(),
  deliveryDate: z.iso.date(),
  /** Shown to the driver. */
  note: optionalText(300),
  /**
   * "Change driver": the request that has the orders now, and what staff saw it
   * as, so a driver who accepts at that moment is not replaced by accident.
   */
  replace: z
    .object({
      requestId: z.uuid(),
      status: z.enum(['waiting', 'accepted']),
    })
    .optional(),
});
export type CreateRequestBody = z.output<typeof CreateRequestBody>;

export const DeclineBody = z.object({ reason: optionalText(300) });
export type DeclineBody = z.output<typeof DeclineBody>;

/** Drivers to choose from in the assignment window. */
export const AssignableQuery = z.object({
  date: z.iso.date(),
  /** Comma-separated. Marks drivers who already refused one of these orders. */
  orders: z
    .string()
    .max(1_500)
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  kind: z.enum(['self', 'company']).optional(),
  companyId: z.uuid().optional(),
  vehicleTypeId: z.uuid().optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type AssignableQuery = z.output<typeof AssignableQuery>;

/** A wrong code gives the same "not found" whatever it looks like. */
export const LinkCodeParam = z.string().max(100);
