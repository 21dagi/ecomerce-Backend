import { z } from 'zod';
import { fullNameField } from '../../../common/validation/fields.js';
import { DriverForm, optionalText } from './driver.body.js';

/**
 * Companies also publish landlines (`0115…`) and short codes (`6090`), unlike
 * drivers, who must be able to receive SMS.
 */
const companyPhoneField = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    const digits = value.replace(/\D/g, '');
    if (/^\d{3,5}$/.test(digits)) return digits;
    const local = digits.replace(/^(251|0)/, '');
    if (/^[1-9]\d{8}$/.test(local)) return `+251${local}`;
    ctx.addIssue({
      code: 'custom',
      message: 'Enter a phone number like 0911234567, or a short code',
    });
    return z.NEVER;
  });

export const CompanyForm = z.object({
  name: fullNameField,
  phone: companyPhoneField,
  address: z.string().trim().min(1).max(300),
  contactPerson: optionalText(120),
  /** Information only, never a limit. */
  declaredDriverCount: z.number().int().min(1).max(100_000).nullish(),
});
export type CompanyForm = z.output<typeof CompanyForm>;

export const CreateCompanyBody = CompanyForm.extend({
  note: optionalText(500),
  /** Drivers added in the same form. All are saved, or nothing is. */
  drivers: z.array(DriverForm).max(50).default([]),
});
export type CreateCompanyBody = z.output<typeof CreateCompanyBody>;

export const PatchCompanyBody = CompanyForm.extend({
  note: optionalText(500),
})
  .partial()
  .extend({ active: z.boolean().optional() });
export type PatchCompanyBody = z.output<typeof PatchCompanyBody>;

export const ApproveCompanyBody = z.object({
  /** False: approve the company now and its drivers one by one. */
  approveDrivers: z.boolean().default(true),
});
export type ApproveCompanyBody = z.output<typeof ApproveCompanyBody>;
