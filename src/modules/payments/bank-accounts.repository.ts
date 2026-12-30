import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { bankAccounts } from '../../database/schema/index.js';
import type { BankAccountBody } from './dto/bank-account.body.js';

@Injectable()
export class BankAccountsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(run: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(run);
  }

  list(onlyActive: boolean) {
    return this.db
      .select()
      .from(bankAccounts)
      .where(onlyActive ? eq(bankAccounts.active, true) : undefined)
      .orderBy(
        asc(bankAccounts.sortOrder),
        asc(bankAccounts.bankName),
        asc(bankAccounts.createdAt),
      );
  }

  async find(id: string) {
    const [row] = await this.db
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.id, id));
    return row ?? null;
  }

  async lock(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.id, id))
      .for('update');
    return row ?? null;
  }

  async insert(tx: Transaction, values: BankAccountBody) {
    const [row] = await tx.insert(bankAccounts).values(values).returning();
    return row!;
  }

  async update(tx: Transaction, id: string, values: BankAccountBody) {
    const [row] = await tx
      .update(bankAccounts)
      .set(values)
      .where(eq(bankAccounts.id, id))
      .returning();
    return row!;
  }

  async remove(tx: Transaction, id: string) {
    await tx.delete(bankAccounts).where(eq(bankAccounts.id, id));
  }
}
