import { z } from 'zod';
import {
  emailField,
  fullNameField,
  newPasswordField,
} from '../../../common/validation/fields.js';

/**
 * No phone: an unverified phone would let anyone claim a guest's orders. The
 * phone is attached at checkout or on the profile.
 */
export const RegisterBody = z.object({
  fullName: fullNameField,
  email: emailField,
  password: newPasswordField(10),
});
export type RegisterBody = z.output<typeof RegisterBody>;
