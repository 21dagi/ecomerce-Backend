import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database } from '../../../database/database.client.js';
import { DB } from '../../../database/database.tokens.js';
import {
  permissions,
  rolePermissions,
  roles,
} from '../../../database/schema/index.js';
import type { StaffRole } from './access.types.js';

const CACHE_TTL_MS = 60_000;

/**
 * Role → permission codes, read from the database and kept in memory for a
 * minute. Role edits call `invalidate()` on this process; other processes
 * catch up within the TTL.
 */
@Injectable()
export class RolePermissionsService {
  private cache: {
    map: Map<StaffRole, ReadonlySet<string>>;
    loadedAt: number;
  } | null = null;
  private loading: Promise<Map<StaffRole, ReadonlySet<string>>> | null = null;

  constructor(@Inject(DB) private readonly db: Database) {}

  async forRole(role: StaffRole): Promise<ReadonlySet<string>> {
    const map = await this.load();
    return map.get(role) ?? new Set();
  }

  invalidate(): void {
    this.cache = null;
  }

  private async load(): Promise<Map<StaffRole, ReadonlySet<string>>> {
    if (this.cache && Date.now() - this.cache.loadedAt < CACHE_TTL_MS) {
      return this.cache.map;
    }
    // One query at a time, however many requests arrive while it runs.
    this.loading ??= this.query().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async query(): Promise<Map<StaffRole, ReadonlySet<string>>> {
    const rows = await this.db
      .select({ role: roles.code, permission: permissions.code })
      .from(rolePermissions)
      .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId));
    const map = new Map<StaffRole, Set<string>>();
    for (const row of rows) {
      let set = map.get(row.role);
      if (!set) {
        set = new Set();
        map.set(row.role, set);
      }
      set.add(row.permission);
    }
    this.cache = { map, loadedAt: Date.now() };
    return map;
  }
}
