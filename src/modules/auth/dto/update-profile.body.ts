import { z } from 'zod';
import { normalizeEtPhone } from '../../../common/phone/normalize-et-phone.js';

export const UpdateProfileBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  /** Empty removes it. */
  phone: z
    .string()
    .trim()
    .max(20)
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
});
export type UpdateProfileBody = z.output<typeof UpdateProfileBody>;
