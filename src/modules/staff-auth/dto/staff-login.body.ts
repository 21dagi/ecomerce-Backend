import { z } from 'zod';
import {
  emailField,
  loginPasswordField,
} from '../../../common/validation/fields.js';

export const StaffLoginBody = z.object({
  email: emailField,
  password: loginPasswordField,
});
export type StaffLoginBody = z.output<typeof StaffLoginBody>;
