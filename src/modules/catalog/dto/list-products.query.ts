import { z } from 'zod';
import { toMoney } from '../../../common/money/etb.js';

const emptyToUndefined = (value: unknown) =>
  value === '' || value === undefined || value === null ? undefined : value;

const optionalText = (max: number) =>
  z.preprocess(emptyToUndefined, z.string().trim().min(1).max(max).optional());

const optionalMoney = z.preprocess(
  emptyToUndefined,
  z
    .union([z.string(), z.number()])
    .transform((value, ctx) => {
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
    })
    .optional(),
);

const optionalFlag = z.preprocess(
  emptyToUndefined,
  z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
);

const uuidList = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value)
    ? value.map((entry) => (typeof entry === 'string' ? entry : '')).join(',')
    : typeof value === 'string'
      ? value
      : '';
  const ids = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return ids.length ? ids : undefined;
}, z.array(z.uuid()).max(50).optional());

const brandList = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === '') return undefined;
    const parts = (Array.isArray(value) ? value : [value])
      .flatMap((entry) => String(entry).split(','))
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length ? parts : undefined;
  },
  z.array(z.string().min(1).max(80)).max(20).optional(),
);

export const ListProductsQuery = z.object({
  q: optionalText(120),
  category: optionalText(80),
  brand: brandList,
  minPrice: optionalMoney,
  maxPrice: optionalMoney,
  inStock: optionalFlag,
  featured: optionalFlag,
  onSale: optionalFlag,
  condition: z.preprocess(
    emptyToUndefined,
    z.enum(['New', 'Refurbished', 'Used']).optional(),
  ),
  ids: uuidList,
  sort: z.preprocess(
    // `week_sold` was the order of the old hot deals. Saved links still send it.
    (value) => (value === 'week_sold' ? undefined : emptyToUndefined(value)),
    z
      .enum([
        'relevance',
        'recommended',
        'newest',
        'price_asc',
        'price_desc',
        'top_rated',
        'popular',
        'newest_deal',
      ])
      .optional(),
  ),
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(1000).optional(),
  ),
  limit: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(100).optional(),
  ),
  attributes: z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return undefined;
    const raw = Array.isArray(value)
      ? value.map(String).join(',')
      : String(value);
    const items = raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    return items.length ? items : undefined;
  }, z.array(z.string().min(1).max(160)).max(40).optional()),
  locale: z.preprocess(
    emptyToUndefined,
    z.enum(['en', 'am', 'om']).optional(),
  ),
});

export type ListProductsQuery = z.output<typeof ListProductsQuery>;
