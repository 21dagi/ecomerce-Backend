import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  permissions,
  rolePermissions,
  roles,
} from '../../src/database/schema/index.js';
import { seedRolesAndPermissions } from '../../src/database/seed/roles.seed.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';

/** This runs at every deployment, so it must not undo what the owner decided. */
describe('adding permissions at a deployment', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.resetState();
    await ctx.db.transaction(seedRolesAndPermissions);
  });

  const holders = async (code: string) =>
    (
      await ctx.db
        .select({ role: roles.code })
        .from(rolePermissions)
        .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
        .innerJoin(
          permissions,
          eq(permissions.id, rolePermissions.permissionId),
        )
        .where(eq(permissions.code, code))
    )
      .map((row) => row.role as string)
      .sort();

  it('adds nothing the second time', async () => {
    const again = await ctx.db.transaction(seedRolesAndPermissions);
    expect(again.grantsAdded).toBe(0);
  });

  it('gives a new permission to its roles, and does not give back a removed one', async () => {
    const [all, dispatch] = [
      await holders('zones.write'),
      (
        await ctx.db
          .select({ id: roles.id, code: roles.code })
          .from(roles)
          .where(eq(roles.code, 'DISPATCH'))
      )[0]!,
    ];
    expect(all).toContain('DISPATCH');
    const [permission] = await ctx.db
      .select({ id: permissions.id })
      .from(permissions)
      .where(eq(permissions.code, 'zones.write'));

    await ctx.db
      .delete(rolePermissions)
      .where(
        and(
          eq(rolePermissions.roleId, dispatch.id),
          eq(rolePermissions.permissionId, permission!.id),
        ),
      );
    await ctx.db.transaction(seedRolesAndPermissions);
    expect(await holders('zones.write')).not.toContain('DISPATCH');

    await ctx.db.delete(permissions).where(eq(permissions.id, permission!.id));
    await ctx.db.transaction(seedRolesAndPermissions);
    expect(await holders('zones.write')).toEqual(all);
  });
});
