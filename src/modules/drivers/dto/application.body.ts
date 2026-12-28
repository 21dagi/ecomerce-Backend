import { z } from 'zod';
import { CompanyForm } from './company.body.js';
import { DriverForm } from './driver.body.js';

/**
 * "Work with us". The same forms as staff use, without the staff-only fields:
 * anything else a customer sends, such as a status or note, is dropped.
 */
export const ApplicationBody = z.discriminatedUnion('kind', [
  DriverForm.extend({ kind: z.literal('self') }),
  CompanyForm.extend({
    kind: z.literal('company'),
    drivers: z.array(DriverForm).max(50).default([]),
  }),
]);
export type ApplicationBody = z.output<typeof ApplicationBody>;
