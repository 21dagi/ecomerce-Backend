import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { staffUsers } from '../../database/schema/index.js';

/** What the admin may see about the signed-in staff member. */
export interface StaffProfile {
  id: string;
  fullName: string;
  email: string;
  role: 'SUPER_ADMIN' | 'CATALOG' | 'FINANCE' | 'DISPATCH';
}

const profileColumns = {
  id: staffUsers.id,
  fullName: staffUsers.fullName,
  email: staffUsers.email,
  role: staffUsers.role,
};

@Injectable()
export class StaffRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findCredentialsByEmail(email: string) {
    const [row] = await this.db
      .select({
        id: staffUsers.id,
        passwordHash: staffUsers.passwordHash,
        isActive: staffUsers.isActive,
      })
      .from(staffUsers)
      .where(eq(staffUsers.email, email))
      .limit(1);
    return row ?? null;
  }

  async findProfile(id: string): Promise<StaffProfile | null> {
    const [row] = await this.db
      .select(profileColumns)
      .from(staffUsers)
      .where(eq(staffUsers.id, id))
      .limit(1);
    return row ?? null;
  }

  /** Records the login, and stores a fresh hash when the old one used outdated parameters. */
  async markLoggedIn(
    id: string,
    newPasswordHash: string | null,
  ): Promise<StaffProfile> {
    const [row] = await this.db
      .update(staffUsers)
      .set({
        lastLoginAt: new Date(),
        ...(newPasswordHash ? { passwordHash: newPasswordHash } : {}),
      })
      .where(eq(staffUsers.id, id))
      .returning(profileColumns);
    return row!;
  }
}
