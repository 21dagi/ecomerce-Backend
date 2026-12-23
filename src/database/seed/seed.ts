/**
 * Seeds roles, permissions, the first Super Admin and reference data:
 * `pnpm db:seed` (after `pnpm db:migrate`). Safe to run again: every step
 * only adds what is missing, all in one transaction.
 *
 * The Super Admin is created only when `SEED_SUPER_ADMIN_EMAIL` and
 * `SEED_SUPER_ADMIN_PASSWORD` are set. Set them for one run and remove the
 * password from `.env` afterwards.
 */
import { z } from 'zod';
import {
  EnvValidationError,
  loadDotEnvFile,
  parseEnv,
} from '../../config/env.js';
import {
  databaseEnvSchema,
  passwordHashEnvSchema,
} from '../../config/env.schema.js';
import { createDatabase } from '../database.client.js';
import { seedReferenceData } from './reference-data.seed.js';
import { seedRolesAndPermissions } from './roles.seed.js';
import { seedSuperAdmin, type SuperAdminInput } from './super-admin.seed.js';

const seedEnvSchema = z
  .object({
    ...databaseEnvSchema.shape,
    ...passwordHashEnvSchema.shape,
    // Stored lowercased, as the `staff_users_email_lowercase` check requires.
    SEED_SUPER_ADMIN_EMAIL: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email())
      .optional(),
    // Same rule as staff login: 12 to 256 characters.
    SEED_SUPER_ADMIN_PASSWORD: z.string().min(12).max(256).optional(),
    SEED_SUPER_ADMIN_NAME: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .default('Gibe Admin'),
  })
  .refine(
    (env) =>
      (env.SEED_SUPER_ADMIN_EMAIL === undefined) ===
      (env.SEED_SUPER_ADMIN_PASSWORD === undefined),
    {
      message:
        'Set SEED_SUPER_ADMIN_EMAIL and SEED_SUPER_ADMIN_PASSWORD together, or neither',
      path: ['SEED_SUPER_ADMIN_PASSWORD'],
    },
  );

async function runSeed(): Promise<void> {
  loadDotEnvFile();
  const env = parseEnv(seedEnvSchema);
  const superAdmin: SuperAdminInput | undefined =
    env.SEED_SUPER_ADMIN_EMAIL && env.SEED_SUPER_ADMIN_PASSWORD
      ? {
          email: env.SEED_SUPER_ADMIN_EMAIL,
          password: env.SEED_SUPER_ADMIN_PASSWORD,
          fullName: env.SEED_SUPER_ADMIN_NAME,
        }
      : undefined;

  // Hashing the password can take longer than the API's statement timeout.
  const db = createDatabase(env, {
    applicationName: 'gibe-seed',
    max: 1,
    statementTimeoutMs: 0,
  });
  try {
    const result = await db.transaction(async (tx) => ({
      access: await seedRolesAndPermissions(tx),
      reference: await seedReferenceData(tx, new Date()),
      superAdmin: await seedSuperAdmin(tx, superAdmin, env),
    }));

    const { access, reference } = result;
    console.log(
      [
        'Seed complete.',
        `  permissions: ${access.permissions} defined; roles: ${access.roles}; grants added: ${access.grantsAdded}`,
        `  categories added: ${reference.categoriesAdded}; delivery zones added: ${reference.zonesAdded}`,
        `  store settings: ${reference.settingsAdded ? 'created' : 'already present'}`,
        `  order sequence ${reference.orderSequence.year}: ${reference.orderSequence.added ? 'created' : 'already present'}`,
        `  super admin: ${describeSuperAdmin(result.superAdmin, superAdmin?.email)}`,
      ].join('\n'),
    );
  } finally {
    await db.$client.end();
  }
}

function describeSuperAdmin(
  outcome: Awaited<ReturnType<typeof seedSuperAdmin>>,
  email: string | undefined,
): string {
  switch (outcome) {
    case 'created':
      return `created ${email}`;
    case 'exists':
      return `${email} already exists, left unchanged`;
    case 'skipped':
      return 'skipped (SEED_SUPER_ADMIN_EMAIL and SEED_SUPER_ADMIN_PASSWORD are not set)';
  }
}

try {
  await runSeed();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
}
