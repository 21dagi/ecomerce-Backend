import { z } from 'zod';
import {
  emailField,
  loginPasswordField,
} from '../../../common/validation/fields.js';

export const LoginBody = z.object({
  email: emailField,
  password: loginPasswordField,
});
export type LoginBody = z.output<typeof LoginBody>;
