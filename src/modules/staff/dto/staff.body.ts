import { z } from 'zod';

export const CreateStaffBody = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(12).max(256),
  role: z.enum(['SUPER_ADMIN', 'CATALOG', 'FINANCE', 'DISPATCH']),
  active: z.boolean().optional(),
});

export const PatchStaffBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().toLowerCase().email().max(160).optional(),
  password: z.string().min(12).max(256).optional(),
  role: z.enum(['SUPER_ADMIN', 'CATALOG', 'FINANCE', 'DISPATCH']).optional(),
  active: z.boolean().optional(),
});

export type CreateStaffBody = z.output<typeof CreateStaffBody>;
export type PatchStaffBody = z.output<typeof PatchStaffBody>;
