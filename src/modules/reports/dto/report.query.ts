import { z } from 'zod';

const Day = z.iso.date();

/** What every report can be narrowed to. Days are Addis Ababa days. */
const filters = {
  /** Left out, the report starts at the first order of the store. */
  from: Day.optional(),
  to: Day.optional(),
  /** A main category includes its subcategories. */
  category: z.uuid().optional(),
  brand: z.uuid().optional(),
  product: z.uuid().optional(),
  registeredFrom: Day.optional(),
  registeredTo: Day.optional(),
};

const inOrder = ({ from, to }: { from?: string; to?: string }) =>
  !from || !to || from <= to;
const wrongOrder = {
  message: 'The first day must be before the last day.',
  path: ['to'],
};

export const ReportFilters = z.object(filters).refine(inOrder, wrongOrder);
export type ReportFilters = z.output<typeof ReportFilters>;

export const REPORT_NAMES = [
  'products',
  'categories',
  'brands',
  'stock',
  'history',
  'prices',
  'orders',
  'customers',
  'payments',
  'refunds',
  'zones',
  'drivers',
  'deliveries',
  'discounts',
  'campaigns',
  'searches',
] as const;
export type ReportName = (typeof REPORT_NAMES)[number];

export const ReportNameParam = z.enum(REPORT_NAMES);
export type ReportNameParam = z.output<typeof ReportNameParam>;

const table = {
  q: z.string().trim().max(100).optional(),
  /** Products only: the ones that sold, or the ones that did not. */
  show: z.enum(['all', 'sold', 'unsold']).default('all'),
  sort: z.string().max(40).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
};

export const ReportTableQuery = z
  .object({
    ...filters,
    ...table,
    page: z.coerce.number().int().min(1).max(100_000).default(1),
  })
  .refine(inOrder, wrongOrder);
export type ReportTableQuery = z.output<typeof ReportTableQuery>;

export const ReportExportQuery = z
  .object({ ...filters, ...table, report: z.enum(['all', ...REPORT_NAMES]) })
  .refine(inOrder, wrongOrder);
export type ReportExportQuery = z.output<typeof ReportExportQuery>;
