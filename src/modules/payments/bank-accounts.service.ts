import { HttpStatus, Injectable } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import type { bankAccounts } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { BankAccountsRepository } from './bank-accounts.repository.js';
import { referenceRule } from './bank-reference.js';
import type { BankAccountBody } from './dto/bank-account.body.js';

type BankAccountRow = typeof bankAccounts.$inferSelect;

/**
 * Where customers send a manual payment. Whoever changes these decides where
 * the money goes, so every change is in the activity log with both numbers.
 */
@Injectable()
export class BankAccountsService {
  constructor(private readonly accounts: BankAccountsRepository) {}

  async list() {
    return { items: (await this.accounts.list(false)).map(mapAccount) };
  }

  async listForCustomers() {
    const items = await this.accounts.list(true);
    return {
      items: items.map((row) => ({
        id: row.id,
        bankCode: row.bankCode,
        bankName: row.bankName,
        accountName: row.accountName,
        accountNumber: row.accountNumber,
        /** What a transaction code of this bank looks like. */
        reference: referenceRule(row.bankCode),
      })),
    };
  }

  /** An account that customers can pay into right now. */
  async requireActive(id: string): Promise<BankAccountRow> {
    const row = await this.accounts.find(id);
    if (row?.active) return row;
    throw new AppError(
      ErrorCode.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      'This bank account is not used any more. Reload the page and choose again.',
    );
  }

  async create(body: BankAccountBody, meta: StaffWriteMeta) {
    return this.write(() =>
      this.accounts.transaction(async (tx) => {
        const row = await this.accounts.insert(tx, body);
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'bank_account.create',
          entity: 'bank_account',
          entityId: row.id,
          after: mapAccount(row),
          ip: meta.ip,
        });
        return { account: mapAccount(row) };
      }),
    );
  }

  async update(id: string, body: BankAccountBody, meta: StaffWriteMeta) {
    return this.write(() =>
      this.accounts.transaction(async (tx) => {
        const before = await this.accounts.lock(tx, id);
        if (!before) throw notFound();
        const row = await this.accounts.update(tx, id, body);
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'bank_account.update',
          entity: 'bank_account',
          entityId: id,
          before: mapAccount(before),
          after: mapAccount(row),
          ip: meta.ip,
        });
        return { account: mapAccount(row) };
      }),
    );
  }

  async remove(id: string, meta: StaffWriteMeta): Promise<void> {
    await this.accounts.transaction(async (tx) => {
      const before = await this.accounts.lock(tx, id);
      if (!before) throw notFound();
      await this.accounts.remove(tx, id);
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'bank_account.delete',
        entity: 'bank_account',
        entityId: id,
        before: mapAccount(before),
        ip: meta.ip,
      });
    });
  }

  private async write<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!isUniqueViolation(error, 'bank_accounts_number_key')) throw error;
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This account is already in the list.',
      );
    }
  }
}

function mapAccount(row: BankAccountRow) {
  return {
    id: row.id,
    bankCode: row.bankCode,
    bankName: row.bankName,
    accountName: row.accountName,
    accountNumber: row.accountNumber,
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

function notFound() {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That bank account was not found.',
  );
}
