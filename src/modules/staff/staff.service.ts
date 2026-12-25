import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { staffUsers } from '../../database/schema/index.js';
import { PasswordHasher } from '../identity/password/password-hasher.service.js';
import { SessionService } from '../identity/session/session.service.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { CreateStaffBody, PatchStaffBody } from './dto/staff.body.js';

@Injectable()
export class StaffAdminService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly passwords: PasswordHasher,
    private readonly sessions: SessionService,
  ) {}

  async list() {
    const rows = await this.db
      .select()
      .from(staffUsers)
      .orderBy(asc(staffUsers.fullName));
    return { items: rows.map(mapStaff) };
  }

  async create(body: CreateStaffBody, meta: StaffWriteMeta) {
    const passwordHash = await this.passwords.hash(body.password);
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const created = await tx
          .insert(staffUsers)
          .values({
            fullName: body.name,
            email: body.email,
            passwordHash,
            role: body.role,
            isActive: body.active ?? true,
          })
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'staff.create',
          entity: 'staff',
          entityId: created[0]!.id,
          after: mapStaff(created[0]!),
          ip: meta.ip,
        });
        return created;
      });
      return { staff: mapStaff(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async patch(id: string, body: PatchStaffBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    if (existing.id === meta.staffUserId && body.active === false) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You cannot disable your own account.',
      );
    }
    if (
      existing.role === 'SUPER_ADMIN' &&
      (body.active === false || (body.role && body.role !== 'SUPER_ADMIN'))
    ) {
      const [count] = await this.db
        .select({ value: sql<number>`count(*)::int` })
        .from(staffUsers)
        .where(eq(staffUsers.role, 'SUPER_ADMIN'));
      const activeSupers = await this.db
        .select({ id: staffUsers.id })
        .from(staffUsers)
        .where(eq(staffUsers.role, 'SUPER_ADMIN'));
      void count;
      const remaining = activeSupers.filter((row) => row.id !== id);
      if (remaining.length === 0) {
        throw new AppError(
          ErrorCode.FORBIDDEN,
          HttpStatus.FORBIDDEN,
          'Keep at least one super admin.',
        );
      }
    }
    const passwordHash = body.password
      ? await this.passwords.hash(body.password)
      : undefined;
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const updated = await tx
          .update(staffUsers)
          .set({
            ...(body.name !== undefined ? { fullName: body.name } : {}),
            ...(body.email !== undefined ? { email: body.email } : {}),
            ...(passwordHash ? { passwordHash } : {}),
            ...(body.role !== undefined ? { role: body.role } : {}),
            ...(body.active !== undefined ? { isActive: body.active } : {}),
            updatedAt: new Date(),
          })
          .where(eq(staffUsers.id, id))
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: body.role !== undefined ? 'staff.role' : 'staff.update',
          entity: 'staff',
          entityId: id,
          before: mapStaff(existing),
          after: updated[0] ? mapStaff(updated[0]) : null,
          ip: meta.ip,
        });
        return updated;
      });
      if (body.active === false || body.password) {
        await this.sessions.revokeAllForUser('staff', id);
      }
      return { staff: mapStaff(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async remove(id: string, meta: StaffWriteMeta) {
    if (id === meta.staffUserId) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You cannot disable your own account.',
      );
    }
    await this.patch(id, { active: false }, meta);
  }

  private async require(id: string) {
    const [row] = await this.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.id, id))
      .limit(1);
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That staff account was not found.');
    }
    return row;
  }
}

function mapStaff(row: typeof staffUsers.$inferSelect) {
  return {
    id: row.id,
    name: row.fullName,
    email: row.email,
    role: row.role,
    active: row.isActive,
  };
}

function uniqueOr(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'That email is already used.');
  }
  throw error;
}
