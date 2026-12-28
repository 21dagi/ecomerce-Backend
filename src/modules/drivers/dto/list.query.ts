import { z } from 'zod';

const paging = {
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};

const status = z.enum(['pending', 'approved', 'rejected']).default('approved');
const active = z.stringbool().optional();

export const ListDriversQuery = z.object({
  ...paging,
  status,
  active,
  kind: z.enum(['self', 'company']).optional(),
  companyId: z.uuid().optional(),
  vehicleTypeId: z.uuid().optional(),
  /** Works on this weekday, 1 (Monday) to 7 (Sunday). */
  day: z.coerce.number().int().min(1).max(7).optional(),
});
export type ListDriversQuery = z.output<typeof ListDriversQuery>;

export const ListCompaniesQuery = z.object({ ...paging, status, active });
export type ListCompaniesQuery = z.output<typeof ListCompaniesQuery>;
