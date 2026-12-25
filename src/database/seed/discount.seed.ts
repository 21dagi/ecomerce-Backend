import { discountCodes } from '../schema/index.js';
import type { Transaction } from '../database.client.js';

const DISCOUNT_CODES = [
  {
    code: 'WELCOME5',
    kind: 'percent' as const,
    value: '5.00',
    minOrderEtb: '5000.00',
    usageLimit: 200,
    usedCount: 18,
    startsOn: '2026-12-01',
    endsOn: '2026-12-31',
    active: true,
  },
  {
    code: 'SETUP1500',
    kind: 'fixed' as const,
    value: '1500.00',
    minOrderEtb: '20000.00',
    usageLimit: 50,
    usedCount: 7,
    startsOn: '2026-12-15',
    endsOn: '2027-01-15',
    active: true,
  },
  {
    code: 'YEAR2025',
    kind: 'percent' as const,
    value: '10.00',
    minOrderEtb: '0.00',
    usageLimit: 100,
    usedCount: 100,
    startsOn: '2025-12-01',
    endsOn: '2025-12-31',
    active: false,
  },
];

/** Storefront coupon seeds. Inserts skip codes that already exist. */
export async function seedDiscountCodes(tx: Transaction): Promise<number> {
  const added = await tx
    .insert(discountCodes)
    .values(DISCOUNT_CODES)
    .onConflictDoNothing({ target: discountCodes.code })
    .returning({ id: discountCodes.id });
  return added.length;
}
