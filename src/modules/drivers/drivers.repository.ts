import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customers,
  deliveryCompanies,
  deliveryRequestOrders,
  deliveryRequests,
  drivers,
  driverRequestTotals,
  driverVehicles,
  orders,
  shipments,
  vehicleOptions,
  vehicleTypes,
} from '../../database/schema/index.js';
import type { AssignableQuery } from '../delivery-requests/dto/delivery-request.body.js';
import type { ListDriversQuery } from './dto/list.query.js';

export type DriverRow = typeof drivers.$inferSelect;
export type VehicleValues = Omit<
  typeof driverVehicles.$inferInsert,
  'id' | 'driverId' | 'plateReserved' | 'createdAt' | 'updatedAt'
>;

const HISTORY_LIMIT = 20;

/** Orders the driver was asked to take, accepted, or is carrying now. */
const liveOrders = sql<number>`(
  select count(*)::int from (
    select l.order_id from delivery_request_orders l
      join delivery_requests q on q.id = l.request_id
      where l.is_current and q.driver_id = ${drivers.id}
    union
    select s.order_id from shipments s
      where s.is_current and s.status = 'in_transit' and s.courier_id = ${drivers.id}
  ) live
)`;

@Injectable()
export class DriversRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async vehicleChoices() {
    const [types, options] = await Promise.all([
      this.db
        .select()
        .from(vehicleTypes)
        .where(eq(vehicleTypes.active, true))
        .orderBy(asc(vehicleTypes.sortOrder)),
      this.db
        .select()
        .from(vehicleOptions)
        .where(eq(vehicleOptions.active, true))
        .orderBy(asc(vehicleOptions.sortOrder), asc(vehicleOptions.value)),
    ]);
    return { types, options };
  }

  async findVehicleType(id: string) {
    const [row] = await this.db
      .select()
      .from(vehicleTypes)
      .where(eq(vehicleTypes.id, id))
      .limit(1);
    return row ?? null;
  }

  async list(query: ListDriversQuery) {
    const where = and(
      eq(drivers.status, query.status),
      // A company that waits or was rejected is reviewed as a whole.
      query.status === 'approved'
        ? undefined
        : or(
            isNull(drivers.companyId),
            eq(deliveryCompanies.status, 'approved'),
          ),
      query.active === undefined ? undefined : eq(drivers.active, query.active),
      query.kind === 'self' ? isNull(drivers.companyId) : undefined,
      query.kind === 'company' ? isNotNull(drivers.companyId) : undefined,
      query.companyId ? eq(drivers.companyId, query.companyId) : undefined,
      query.vehicleTypeId
        ? eq(driverVehicles.vehicleTypeId, query.vehicleTypeId)
        : undefined,
      query.day ? arrayContains(drivers.availableDays, [query.day]) : undefined,
      query.q ? matches(query.q) : undefined,
    );
    const [items, [total]] = await Promise.all([
      this.selectDetails()
        .where(where)
        .orderBy(...order(query.status))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(drivers)
        .leftJoin(driverVehicles, eq(driverVehicles.driverId, drivers.id))
        .leftJoin(
          deliveryCompanies,
          eq(deliveryCompanies.id, drivers.companyId),
        )
        .where(where),
    ]);
    return { items, total: total!.count };
  }

  /**
   * Active drivers to choose from, those who work on that day first and the
   * least busy on top. The others follow, so staff can see why they cannot.
   */
  async listAssignable(query: AssignableQuery, weekday: number) {
    const where = and(
      eq(drivers.status, 'approved'),
      eq(drivers.active, true),
      or(isNull(drivers.companyId), eq(deliveryCompanies.active, true)),
      query.kind === 'self' ? isNull(drivers.companyId) : undefined,
      query.kind === 'company' ? isNotNull(drivers.companyId) : undefined,
      query.companyId ? eq(drivers.companyId, query.companyId) : undefined,
      query.vehicleTypeId
        ? eq(driverVehicles.vehicleTypeId, query.vehicleTypeId)
        : undefined,
      query.q ? matches(query.q) : undefined,
    );
    const available = and(
      isNotNull(driverVehicles.id),
      arrayContains(drivers.availableDays, [weekday]),
      or(isNull(drivers.awayUntil), lt(drivers.awayUntil, query.date)),
    )!;
    const [items, [total]] = await Promise.all([
      this.selectDetails()
        .where(where)
        .orderBy(
          desc(available),
          liveOrders,
          asc(drivers.name),
          asc(drivers.id),
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(drivers)
        .leftJoin(driverVehicles, eq(driverVehicles.driverId, drivers.id))
        .leftJoin(
          deliveryCompanies,
          eq(deliveryCompanies.id, drivers.companyId),
        )
        .where(where),
    ]);
    return { items, total: total!.count };
  }

  /** The orders the driver has now, to list before they are deactivated. */
  live(driverId: string) {
    return this.db
      .select({
        orderNumber: orders.orderNumber,
        zone: orders.deliveryZoneName,
        stage: orders.stage,
        requestId: deliveryRequests.id,
        /** Null: sent out without a request. */
        requestStatus: deliveryRequests.status,
      })
      .from(orders)
      .leftJoin(
        deliveryRequestOrders,
        and(
          eq(deliveryRequestOrders.orderId, orders.id),
          eq(deliveryRequestOrders.isCurrent, true),
        ),
      )
      .leftJoin(
        deliveryRequests,
        eq(deliveryRequests.id, deliveryRequestOrders.requestId),
      )
      .leftJoin(
        shipments,
        and(
          eq(shipments.orderId, orders.id),
          eq(shipments.isCurrent, true),
          eq(shipments.status, 'in_transit'),
        ),
      )
      .where(
        or(
          eq(deliveryRequests.driverId, driverId),
          eq(shipments.courierId, driverId),
        ),
      )
      .orderBy(asc(orders.orderNumber));
  }

  async findDetails(id: string) {
    const [row] = await this.selectDetails().where(eq(drivers.id, id)).limit(1);
    return row ?? null;
  }

  listByCompany(companyId: string) {
    return this.selectDetails()
      .where(eq(drivers.companyId, companyId))
      .orderBy(asc(drivers.name), asc(drivers.id));
  }

  /** Delivery results, answers to requests, and the latest deliveries. */
  async history(driverId: string) {
    const [[delivered], answers, [deleted], recent] = await Promise.all([
      this.db
        .select({
          delivered: count(sql`${shipments.status} = 'delivered'`),
          failed: count(sql`${shipments.status} = 'failed'`),
        })
        .from(shipments)
        .where(eq(shipments.courierId, driverId)),
      this.db
        .select({
          status: deliveryRequests.status,
          count: sql<number>`count(*)::int`,
        })
        .from(deliveryRequests)
        .where(eq(deliveryRequests.driverId, driverId))
        .groupBy(deliveryRequests.status),
      // Old requests that led to nothing are deleted, but still counted.
      this.db
        .select({
          declined: sum(driverRequestTotals.declined).mapWith(Number),
          expired: sum(driverRequestTotals.expired).mapWith(Number),
          withdrawn: sum(driverRequestTotals.withdrawn).mapWith(Number),
        })
        .from(driverRequestTotals)
        .where(eq(driverRequestTotals.driverId, driverId)),
      this.db
        .select({
          orderNumber: orders.orderNumber,
          zone: orders.deliveryZoneName,
          status: shipments.status,
          dispatchedAt: shipments.dispatchedAt,
          deliveredAt: shipments.deliveredAt,
          failureReason: shipments.failureReason,
        })
        .from(shipments)
        .innerJoin(orders, eq(orders.id, shipments.orderId))
        .where(eq(shipments.courierId, driverId))
        .orderBy(desc(shipments.createdAt))
        .limit(HISTORY_LIMIT),
    ]);
    const answered = (status: string) =>
      answers.find((row) => row.status === status)?.count ?? 0;
    return {
      stats: {
        ...delivered!,
        accepted: answered('accepted'),
        declined: answered('declined') + (deleted?.declined ?? 0),
        noAnswer: answered('expired') + (deleted?.expired ?? 0),
        withdrawn: answered('withdrawn') + (deleted?.withdrawn ?? 0),
      },
      recent,
    };
  }

  async find(id: string) {
    const [row] = await this.db
      .select()
      .from(drivers)
      .where(eq(drivers.id, id))
      .limit(1);
    return row ?? null;
  }

  async lock(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(drivers)
      .where(eq(drivers.id, id))
      .for('update');
    return row ?? null;
  }

  lockPendingOfCompany(tx: Transaction, companyId: string) {
    return tx
      .select()
      .from(drivers)
      .where(
        and(eq(drivers.companyId, companyId), eq(drivers.status, 'pending')),
      )
      .orderBy(asc(drivers.id))
      .for('update');
  }

  async insert(
    tx: Transaction,
    values: typeof drivers.$inferInsert,
    vehicle: VehicleValues,
  ) {
    const [row] = await tx.insert(drivers).values(values).returning();
    await tx.insert(driverVehicles).values({ ...vehicle, driverId: row!.id });
    return row!;
  }

  async update(
    tx: Transaction,
    id: string,
    values: Partial<typeof drivers.$inferInsert>,
  ) {
    const [row] = await tx
      .update(drivers)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(drivers.id, id))
      .returning();
    return row!;
  }

  /** `reserved` is false for a rejected driver, whose plate stays free. */
  async saveVehicle(
    tx: Transaction,
    driverId: string,
    vehicle: VehicleValues,
    reserved: boolean,
  ) {
    const values = { ...vehicle, plateReserved: reserved };
    await tx
      .insert(driverVehicles)
      .values({ ...values, driverId })
      .onConflictDoUpdate({
        target: driverVehicles.driverId,
        set: { ...values, updatedAt: new Date() },
      });
  }

  async reservePlate(tx: Transaction, driverId: string, reserved: boolean) {
    await tx
      .update(driverVehicles)
      .set({ plateReserved: reserved, updatedAt: new Date() })
      .where(eq(driverVehicles.driverId, driverId));
  }

  async findVehicle(tx: Transaction, driverId: string) {
    const [row] = await tx
      .select()
      .from(driverVehicles)
      .where(eq(driverVehicles.driverId, driverId))
      .limit(1);
    return row ?? null;
  }

  private selectDetails() {
    return this.db
      .select({
        driver: drivers,
        vehicle: driverVehicles,
        vehicleType: { code: vehicleTypes.code, name: vehicleTypes.name },
        company: {
          id: deliveryCompanies.id,
          name: deliveryCompanies.name,
          active: deliveryCompanies.active,
          status: deliveryCompanies.status,
        },
        applicant: {
          id: customers.id,
          name: customers.fullName,
          phone: customers.phone,
          email: customers.email,
        },
        liveOrders,
      })
      .from(drivers)
      .leftJoin(driverVehicles, eq(driverVehicles.driverId, drivers.id))
      .leftJoin(vehicleTypes, eq(vehicleTypes.id, driverVehicles.vehicleTypeId))
      .leftJoin(deliveryCompanies, eq(deliveryCompanies.id, drivers.companyId))
      .leftJoin(customers, eq(customers.id, drivers.applicantCustomerId))
      .$dynamic();
  }
}

export type DriverDetails = NonNullable<
  Awaited<ReturnType<DriversRepository['findDetails']>>
>;

/** The longest wait first, the latest rejection first, drivers by name. */
function order(status: ListDriversQuery['status']) {
  if (status === 'pending') return [asc(drivers.createdAt), asc(drivers.id)];
  if (status === 'rejected') return [desc(drivers.reviewedAt), asc(drivers.id)];
  return [asc(drivers.name), asc(drivers.id)];
}

function count(condition: SQL) {
  return sql<number>`(count(*) filter (where ${condition}))::int`;
}

/** Name, company, phone in any common form, or plate however it is spaced. */
function matches(q: string): SQL | undefined {
  const text = containing(q);
  const digits = q.replace(/\D/g, '').replace(/^(251|0)/, '');
  const plate = q.replace(/[\s./-]/g, '');
  return or(
    sql`${drivers.name} ilike ${text}`,
    sql`${deliveryCompanies.name} ilike ${text}`,
    digits.length >= 3
      ? sql`${drivers.phone} like ${containing(digits)}`
      : undefined,
    plate
      ? sql`regexp_replace(${driverVehicles.plate}, '[[:space:]./-]', '', 'g') ilike ${containing(plate)}`
      : undefined,
  );
}

export function containing(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}
