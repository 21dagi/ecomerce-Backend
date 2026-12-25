import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { discountCodes } from '../../database/schema/index.js';

@Injectable()
export class DiscountsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findByCode(code: string) {
    const [row] = await this.db
      .select()
      .from(discountCodes)
      .where(eq(discountCodes.code, code))
      .limit(1);
    return row ?? null;
  }
}
