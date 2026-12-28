import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { customers, deliveryCompanies } from '../../database/schema/index.js';
import { containing } from './drivers.repository.js';
import type { ListCompaniesQuery } from './dto/list.query.js';

export type CompanyRow = typeof deliveryCompanies.$inferSelect;

// Table names are written out: in a query on one table, Drizzle drops them from
// `${column}`, and `id` would then mean the driver's.
const driverCount = sql<number>`(
  select count(*)::int from drivers d
  where d.company_id = delivery_companies.id and d.status = 'approved'
)`;

const pendingDriverCount = sql<number>`(
  select count(*)::int from drivers d
  where d.company_id = delivery_companies.id and d.status = 'pending'
)`;

@Injectable()
export class CompaniesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async list(query: ListCompaniesQuery) {
    const text = query.q ? containing(query.q) : null;
    const where = and(
      eq(deliveryCompanies.status, query.status),
      query.active === undefined
        ? undefined
        : eq(deliveryCompanies.active, query.active),
      text
        ? or(
            sql`${deliveryCompanies.name} ilike ${text}`,
            sql`${deliveryCompanies.phone} like ${text}`,
            sql`${deliveryCompanies.contactPerson} ilike ${text}`,
          )
        : undefined,
    );
    const [items, [total]] = await Promise.all([
      this.select()
        .where(where)
        .orderBy(...order(query.status))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(deliveryCompanies)
        .where(where),
    ]);
    return { items, total: total!.count };
  }

  async findDetails(id: string) {
    const [row] = await this.select()
      .where(eq(deliveryCompanies.id, id))
      .limit(1);
    return row ?? null;
  }

  async find(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(deliveryCompanies)
      .where(eq(deliveryCompanies.id, id));
    return row ?? null;
  }

  async lock(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(deliveryCompanies)
      .where(eq(deliveryCompanies.id, id))
      .for('update');
    return row ?? null;
  }

  async insert(tx: Transaction, values: typeof deliveryCompanies.$inferInsert) {
    const [row] = await tx.insert(deliveryCompanies).values(values).returning();
    return row!;
  }

  async update(
    tx: Transaction,
    id: string,
    values: Partial<typeof deliveryCompanies.$inferInsert>,
  ) {
    const [row] = await tx
      .update(deliveryCompanies)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(deliveryCompanies.id, id))
      .returning();
    return row!;
  }

  private select() {
    return this.db
      .select({
        company: deliveryCompanies,
        applicant: {
          id: customers.id,
          name: customers.fullName,
          phone: customers.phone,
          email: customers.email,
        },
        driverCount,
        pendingDriverCount,
      })
      .from(deliveryCompanies)
      .leftJoin(
        customers,
        eq(customers.id, deliveryCompanies.applicantCustomerId),
      )
      .$dynamic();
  }
}

/** The longest wait first, the latest rejection first, companies by name. */
function order(status: ListCompaniesQuery['status']) {
  const { createdAt, reviewedAt, name, id } = deliveryCompanies;
  if (status === 'pending') return [asc(createdAt), asc(id)];
  if (status === 'rejected') return [desc(reviewedAt), asc(id)];
  return [asc(name), asc(id)];
}

export type CompanyDetails = NonNullable<
  Awaited<ReturnType<CompaniesRepository['findDetails']>>
>;
