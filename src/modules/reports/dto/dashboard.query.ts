import { z } from 'zod';

export const DashboardQuery = z.object({
  range: z.enum(['today', '7d', '30d', '90d']).default('30d'),
});
export type DashboardQuery = z.output<typeof DashboardQuery>;
export type DashboardRange = DashboardQuery['range'];
