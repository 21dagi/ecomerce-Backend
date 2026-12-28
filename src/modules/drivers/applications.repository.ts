import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customers,
  deliveryCompanies,
  drivers,
  outboxEvents,
} from '../../database/schema/index.js';

export interface ApplicationRef {
  kind: 'self' | 'company';
  /** The driver or the company. */
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: Date;
}

@Injectable()
export class ApplicationsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Held while applying, so two tabs cannot send two applications. */
  async lockCustomer(tx: Transaction, customerId: string) {
    await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, customerId))
      .for('update');
  }

  /** The open application of a customer, or else the last rejected one. */
  async findCurrent(
    customerId: string,
    db: Database | Transaction = this.db,
  ): Promise<ApplicationRef | null> {
    const [self] = await db
      .select({
        id: drivers.id,
        status: drivers.status,
        createdAt: drivers.createdAt,
      })
      .from(drivers)
      .where(
        and(
          eq(drivers.applicantCustomerId, customerId),
          isNull(drivers.companyId),
        ),
      )
      .orderBy(sql`${drivers.status} = 'rejected'`, desc(drivers.createdAt))
      .limit(1);
    const [company] = await db
      .select({
        id: deliveryCompanies.id,
        status: deliveryCompanies.status,
        createdAt: deliveryCompanies.createdAt,
      })
      .from(deliveryCompanies)
      .where(eq(deliveryCompanies.applicantCustomerId, customerId))
      .orderBy(
        sql`${deliveryCompanies.status} = 'rejected'`,
        desc(deliveryCompanies.createdAt),
      )
      .limit(1);
    const found: ApplicationRef[] = [];
    if (self) found.push({ kind: 'self', ...self });
    if (company) found.push({ kind: 'company', ...company });
    found.sort(
      (a, b) =>
        Number(a.status === 'rejected') - Number(b.status === 'rejected') ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
    return found[0] ?? null;
  }

  /** Call with the row locked. Returns the licences that are left over. */
  async remove(
    tx: Transaction,
    { kind, id }: Pick<ApplicationRef, 'kind' | 'id'>,
  ): Promise<string[]> {
    const removed = await tx
      .delete(drivers)
      .where(kind === 'self' ? eq(drivers.id, id) : eq(drivers.companyId, id))
      .returning({ licenceId: drivers.licenceMediaId });
    if (kind === 'company') {
      await tx.delete(deliveryCompanies).where(eq(deliveryCompanies.id, id));
    }
    return removed.flatMap((row) => row.licenceId ?? []);
  }

  /** The worker tells staff or the applicant once the change is saved. */
  async addEvent(
    tx: Transaction,
    topic: 'application.submitted' | 'application.reviewed',
    payload: Record<string, unknown>,
  ) {
    await tx.insert(outboxEvents).values({ topic, payload });
  }
}
