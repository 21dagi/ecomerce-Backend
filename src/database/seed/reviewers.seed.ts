import { verify } from '@node-rs/argon2';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { hashPassword } from '../../common/crypto/password-hash.js';
import type { Env } from '../../config/env.schema.js';
import { SessionCache } from '../../modules/identity/session/session.cache.js';
import { SessionRepository } from '../../modules/identity/session/session.repository.js';
import type { UserKind } from '../../modules/identity/session/session.types.js';
import type { Database } from '../database.client.js';
import {
  customerPreferences,
  customers,
  roles,
  staffUsers,
} from '../schema/index.js';
import { REVIEWER_CUSTOMER, REVIEWER_STAFF } from './reviewers.data.js';

/**
 * With a password the accounts exist and can sign in with it. Without one they
 * cannot sign in, and their sessions end. Returns whether they are on.
 */
export async function syncReviewers(
  db: Database,
  redis: Redis,
  env: Env,
): Promise<boolean> {
  const password = env.SWAGGER_PASSWORD;
  const signOut = async (kind: UserKind, id: string) => {
    const hashes = await new SessionRepository(db).deleteAllForUser(kind, id);
    await new SessionCache(redis).delete(hashes);
  };

  const knownRoles = new Set(
    (await db.select({ code: roles.code }).from(roles)).map(({ code }) => code),
  );
  for (const { email, fullName, role } of REVIEWER_STAFF) {
    const [account] = await db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.email, email));
    if (!password) {
      if (!account?.isActive) continue;
      await db
        .update(staffUsers)
        .set({ isActive: false })
        .where(eq(staffUsers.id, account.id));
      await signOut('staff', account.id);
    } else if (!account) {
      // The roles come from the first seed, which may still have to run.
      if (!knownRoles.has(role)) continue;
      const passwordHash = await hashPassword(password, env);
      await db
        .insert(staffUsers)
        .values({ email, fullName, role, passwordHash })
        .onConflictDoNothing();
    } else if (
      !account.isActive ||
      account.role !== role ||
      !(await verify(account.passwordHash, password))
    ) {
      const passwordHash = await hashPassword(password, env);
      await db
        .update(staffUsers)
        .set({ isActive: true, role, passwordHash })
        .where(eq(staffUsers.id, account.id));
      await signOut('staff', account.id);
    }
  }

  const { email, fullName } = REVIEWER_CUSTOMER;
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.email, email));
  if (!password) {
    if (customer?.passwordHash) {
      await db
        .update(customers)
        .set({ passwordHash: null })
        .where(eq(customers.id, customer.id));
      await signOut('customer', customer.id);
    }
  } else if (!customer) {
    const passwordHash = await hashPassword(password, env);
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(customers)
        .values({ email, fullName, passwordHash })
        .onConflictDoNothing()
        .returning({ id: customers.id });
      if (row) {
        await tx.insert(customerPreferences).values({ customerId: row.id });
      }
    });
  } else if (
    !customer.passwordHash ||
    !(await verify(customer.passwordHash, password))
  ) {
    const passwordHash = await hashPassword(password, env);
    await db
      .update(customers)
      .set({ passwordHash })
      .where(eq(customers.id, customer.id));
    await signOut('customer', customer.id);
  }
  return password !== undefined;
}
