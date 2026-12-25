import { z } from 'zod';
import { toMoney } from '../../../common/money/etb.js';

const moneyField = z.union([z.string(), z.number()]).transform((value, ctx) => {
  try {
    const money = toMoney(value);
    if (money.startsWith('-')) {
      ctx.addIssue({ code: 'custom', message: 'must be zero or more' });
      return z.NEVER;
    }
    return money;
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be an ETB amount' });
    return z.NEVER;
  }
});

export const UpdatePricesBody = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        priceEtb: moneyField,
        compareEtb: moneyField,
        costEtb: z.union([moneyField, z.null()]).optional(),
      }),
    )
    .min(1)
    .max(500),
});
export type UpdatePricesBody = z.output<typeof UpdatePricesBody>;
