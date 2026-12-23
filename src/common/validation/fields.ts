import { z } from 'zod';

/** Trimmed and lowercased before the format check; stored this way too. */
export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

/** A display name: trimmed, 1–120 characters. */
export const fullNameField = z.string().trim().min(1).max(120);

/**
 * A password typed at sign-in. Any length the hasher accepts, so an old
 * password that predates a stricter rule still works. Never trimmed.
 */
export const loginPasswordField = z.string().min(1).max(256);

/** A new password, with the minimum length for the kind of account. */
export const newPasswordField = (minLength: number) =>
  z
    .string()
    .min(minLength, `must be at least ${minLength} characters`)
    .max(256);
