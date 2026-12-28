import { z } from 'zod';

export const StaffSearchQuery = z.object({
  q: z.string().trim().min(2).max(80),
});
export type StaffSearchQuery = z.output<typeof StaffSearchQuery>;
