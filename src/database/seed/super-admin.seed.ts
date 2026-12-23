import { eq } from 'drizzle-orm';
import { hashPassword } from '../../common/crypto/password-hash.js';
import type { PasswordHashEnv } from '../../config/env.schema.js';
import type { Transaction } from '../database.client.js';
import { staffUsers } from '../schema/index.js';

export interface SuperAdminInput {
  email: string;
  password: string;
  fullName: string;
}

export type SuperAdminSeedResult = 'created' | 'exists' | 'skipped';

/**
 * Creates the first Super Admin from `SEED_SUPER_ADMIN_*`. An existing account
 * with that email is never changed, so re-running the seed cannot reset a
 * password or re-enable a disabled account.
 */
export async function seedSuperAdmin(
  tx: Transaction,
  input: SuperAdminInput | undefined,
  hashEnv: PasswordHashEnv,
): Promise<SuperAdminSeedResult> {
  if (!input) {
    return 'skipped';
  }

  const [existing] = await tx
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(eq(staffUsers.email, input.email))
    .limit(1);
  if (existing) {
    return 'exists';
  }

  await tx.insert(staffUsers).values({
    fullName: input.fullName,
    email: input.email,
    passwordHash: await hashPassword(input.password, hashEnv),
    role: 'SUPER_ADMIN',
  });
  return 'created';
}
