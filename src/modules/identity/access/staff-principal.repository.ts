import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database } from '../../../database/database.client.js';
import { DB } from '../../../database/database.tokens.js';
import { staffUsers } from '../../../database/schema/index.js';

/** Read on every staff request, so a disabled account fails on its next request. */
@Injectable()
export class StaffPrincipalRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findById(id: string) {
    const [row] = await this.db
      .select({
        id: staffUsers.id,
        role: staffUsers.role,
        isActive: staffUsers.isActive,
      })
      .from(staffUsers)
      .where(eq(staffUsers.id, id))
      .limit(1);
    return row ?? null;
  }
}
