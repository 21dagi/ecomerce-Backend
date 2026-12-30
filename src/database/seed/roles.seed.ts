import { inArray, sql } from 'drizzle-orm';
import type { Transaction } from '../database.client.js';
import { permissions, rolePermissions, roles } from '../schema/index.js';
import { PERMISSIONS, ROLES } from './permissions.data.js';

export interface RolesSeedResult {
  permissions: number;
  roles: number;
  grantsAdded: number;
}

/**
 * Upserts permission definitions (their names and areas belong to the code),
 * creates missing roles, and grants what is new: every seeded permission to a
 * new role, and new permissions to the roles that should have them. Grants
 * that were removed later stay removed, except that Super Admin always ends up
 * with every permission.
 */
export async function seedRolesAndPermissions(
  tx: Transaction,
): Promise<RolesSeedResult> {
  const knownPermissions = new Set(
    (await tx.select({ code: permissions.code }).from(permissions)).map(
      (row) => row.code,
    ),
  );
  const knownRoles = new Set(
    (await tx.select({ code: roles.code }).from(roles)).map((row) => row.code),
  );

  const permissionRows = await tx
    .insert(permissions)
    .values(PERMISSIONS.map(({ code, name, area }) => ({ code, name, area })))
    .onConflictDoUpdate({
      target: permissions.code,
      set: { name: sql`excluded.name`, area: sql`excluded.area` },
    })
    .returning({ id: permissions.id, code: permissions.code });
  const permissionIdByCode = new Map(
    permissionRows.map((row) => [row.code, row.id]),
  );

  await tx
    .insert(roles)
    .values(
      ROLES.map(({ code, name, description }) => ({ code, name, description })),
    )
    .onConflictDoNothing({ target: roles.code });
  const roleRows = await tx
    .select({ id: roles.id, code: roles.code })
    .from(roles)
    .where(
      inArray(
        roles.code,
        ROLES.map((role) => role.code),
      ),
    );
  const roleIdByCode = new Map(roleRows.map((row) => [row.code, row.id]));

  const grants = ROLES.flatMap((role) => {
    const roleId = roleIdByCode.get(role.code);
    if (!roleId) {
      throw new Error(`Role ${role.code} is missing after insert`);
    }
    const codes =
      role.permissions === 'all'
        ? PERMISSIONS.map((permission) => permission.code)
        : role.permissions.filter(
            (code) => !knownRoles.has(role.code) || !knownPermissions.has(code),
          );
    return codes.map((code) => {
      const permissionId = permissionIdByCode.get(code);
      if (!permissionId) {
        throw new Error(`Permission ${code} is missing after upsert`);
      }
      return { roleId, permissionId };
    });
  });

  if (grants.length === 0) {
    return {
      permissions: permissionRows.length,
      roles: roleRows.length,
      grantsAdded: 0,
    };
  }
  const added = await tx
    .insert(rolePermissions)
    .values(grants)
    .onConflictDoNothing()
    .returning({ roleId: rolePermissions.roleId });

  return {
    permissions: permissionRows.length,
    roles: roleRows.length,
    grantsAdded: added.length,
  };
}
