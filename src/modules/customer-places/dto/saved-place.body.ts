import { z } from 'zod';
import { normalizeEtPhone } from '../../../common/phone/normalize-et-phone.js';
import { PointBody } from '../../locations/dto/point.body.js';

const optionalText = z
  .string()
  .trim()
  .max(120)
  .transform((value) => value || null)
  .nullable()
  .default(null);

/** The whole form is sent each time, for a new place and for a changed one. */
export const SavedPlaceBody = z
  .object({
    label: z.string().trim().min(1).max(40),
    /** A place from the list, or an exact point. */
    placeId: z.uuid().optional(),
    point: PointBody.optional(),
    /** Building, floor or landmark. */
    address: z.string().trim().min(1).max(240),
    /** Someone else who receives it. Empty: the customer. */
    recipientName: optionalText,
    phone: z
      .string()
      .trim()
      .max(20)
      .nullable()
      .default(null)
      .transform((value, ctx) => {
        if (!value) return null;
        const phone = normalizeEtPhone(value);
        if (phone) return phone;
        ctx.addIssue({
          code: 'custom',
          message: 'Use an Ethiopian mobile, for example 0911234567.',
        });
        return z.NEVER;
      }),
    isDefault: z.boolean().default(false),
  })
  .refine((body) => Boolean(body.placeId) !== Boolean(body.point), {
    path: ['placeId'],
    message: 'Choose where it is.',
  });
export type SavedPlaceBody = z.output<typeof SavedPlaceBody>;
