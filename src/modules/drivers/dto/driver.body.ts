import { z } from 'zod';
import { fullNameField } from '../../../common/validation/fields.js';
import { normalizeEtPhone } from '../../../common/phone/normalize-et-phone.js';

export const driverPhoneField = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    const phone = normalizeEtPhone(value);
    if (!phone) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a phone number like 0911234567',
      });
      return z.NEVER;
    }
    return phone;
  });

/** Trimmed, with an empty input meaning "not filled in". */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullish();

/** ISO weekdays, 1 (Monday) to 7 (Sunday), sorted and without repeats. */
export const availableDaysField = z
  .array(z.number().int().min(1).max(7))
  .min(1, 'Choose at least one day')
  .max(7)
  .transform((days) => [...new Set(days)].sort((a, b) => a - b));

/**
 * What a vehicle needs depends on its type, so the plate and the typed type
 * name are checked in `VehicleFormService`. Values may come from the dropdown
 * or be typed under "Other".
 */
export const VehicleBody = z.object({
  typeId: z.uuid(),
  customType: optionalText(60),
  brand: optionalText(60),
  model: optionalText(60),
  color: optionalText(40),
  plate: optionalText(20),
  seats: z.number().int().min(1).max(100).nullish(),
  loadCapacityKg: z.number().int().min(1).max(100_000).nullish(),
  engineSize: optionalText(40),
});
export type VehicleBody = z.output<typeof VehicleBody>;

/** The two tabs of the driver form. Shared by staff and applicants. */
export const DriverForm = z.object({
  name: fullNameField,
  phone: driverPhoneField,
  availableDays: availableDaysField,
  /** From `POST /admin/drivers/licences`, after the file was uploaded. */
  licenceId: z.uuid().nullish(),
  vehicle: VehicleBody,
});
export type DriverForm = z.output<typeof DriverForm>;

const staffFields = {
  awayUntil: z.iso.date().nullish(),
  note: optionalText(500),
};

export const CreateDriverBody = DriverForm.extend({
  ...staffFields,
  /** Null: the driver works for themselves. */
  companyId: z.uuid().nullish(),
});
export type CreateDriverBody = z.output<typeof CreateDriverBody>;

/** Only the fields sent are changed. `vehicle` is replaced as a whole. */
export const PatchDriverBody = CreateDriverBody.partial().extend({
  active: z.boolean().optional(),
});
export type PatchDriverBody = z.output<typeof PatchDriverBody>;

export const RejectBody = z.object({
  /** Shown to the applicant. */
  reason: z.string().trim().min(3).max(300),
});
export type RejectBody = z.output<typeof RejectBody>;

export const StartLicenceBody = z.object({
  mimeType: z.enum([
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
  ]),
  byteSize: z.number().int().positive().max(5_000_000),
});
export type StartLicenceBody = z.output<typeof StartLicenceBody>;
