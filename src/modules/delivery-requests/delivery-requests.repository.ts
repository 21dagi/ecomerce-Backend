import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  deliveryCompanies,
  deliveryRequestOrders,
  deliveryRequests,
  drivers,
  driverVehicles,
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
  smsMessages,
  storeSettings,
} from '../../database/schema/index.js';

export type RequestRow = typeof deliveryRequests.$inferSelect;
export type RequestOrderRow = typeof deliveryRequestOrders.$inferSelect;
export type RequestEventType =
  | 'driver-requested'
  | 'driver-confirmed'
  | 'driver-problem'
  | 'driver-cancelled';

/** A request whose orders are locked, so nothing about it can change. */
export interface LockedRequest {
  request: RequestRow;
  links: { link: RequestOrderRow; orderNumber: string }[];
}

/** The same order everywhere, or two transactions could wait on each other. */
const lockOrder = sql`${orders.orderNumber} collate "C"`;

@Injectable()
export class DeliveryRequestsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  // Locking. Always orders first, by number, and then the request: order
  // changes hold the order when they reach its request.

  lockOrders(tx: Transaction, orderNumbers: string[]) {
    return tx
      .select()
      .from(orders)
      .where(inArray(orders.orderNumber, orderNumbers))
      .orderBy(lockOrder)
      .for('update');
  }

  async lockRequest(
    tx: Transaction,
    requestId: string,
  ): Promise<LockedRequest | null> {
    // Which orders a request has never changes, only whether they are current.
    const locked = await tx
      .select({ id: orders.id, orderNumber: orders.orderNumber })
      .from(orders)
      .where(
        inArray(
          orders.id,
          tx
            .select({ id: deliveryRequestOrders.orderId })
            .from(deliveryRequestOrders)
            .where(eq(deliveryRequestOrders.requestId, requestId)),
        ),
      )
      .orderBy(lockOrder)
      .for('update');
    const request = await this.lockRow(tx, requestId);
    if (!request) return null;
    const links = await this.linksTx(tx, requestId);
    return {
      request,
      links: locked.flatMap((order) => {
        const link = links.find((row) => row.orderId === order.id);
        return link ? [{ link, orderNumber: order.orderNumber }] : [];
      }),
    };
  }

  /** Only when the caller already holds an order of this request. */
  async lockRow(tx: Transaction, requestId: string) {
    const [row] = await tx
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.id, requestId))
      .for('update');
    return row ?? null;
  }

  linksTx(tx: Transaction, requestId: string) {
    return tx
      .select()
      .from(deliveryRequestOrders)
      .where(eq(deliveryRequestOrders.requestId, requestId));
  }

  /** The drivers who have these orders now. Call with the orders locked. */
  currentFor(tx: Transaction, orderIds: string[]) {
    return tx
      .select({ link: deliveryRequestOrders, request: deliveryRequests })
      .from(deliveryRequestOrders)
      .innerJoin(
        deliveryRequests,
        eq(deliveryRequests.id, deliveryRequestOrders.requestId),
      )
      .where(
        and(
          inArray(deliveryRequestOrders.orderId, orderIds),
          eq(deliveryRequestOrders.isCurrent, true),
        ),
      );
  }

  /** Shared lock: the driver cannot be deactivated while being asked. */
  async lockDriver(tx: Transaction, driverId: string) {
    const [row] = await tx
      .select({
        driver: drivers,
        vehicleId: driverVehicles.id,
        company: {
          name: deliveryCompanies.name,
          active: deliveryCompanies.active,
        },
      })
      .from(drivers)
      .leftJoin(driverVehicles, eq(driverVehicles.driverId, drivers.id))
      .leftJoin(deliveryCompanies, eq(deliveryCompanies.id, drivers.companyId))
      .where(eq(drivers.id, driverId))
      .for('share', { of: drivers });
    return row ?? null;
  }

  // Changes

  async insert(
    tx: Transaction,
    values: typeof deliveryRequests.$inferInsert & { id: string },
    orderIds: string[],
  ) {
    await tx.insert(deliveryRequests).values(values);
    await tx
      .insert(deliveryRequestOrders)
      .values(orderIds.map((orderId) => ({ requestId: values.id, orderId })));
  }

  async update(
    tx: Transaction,
    id: string,
    values: Partial<typeof deliveryRequests.$inferInsert>,
  ) {
    await tx
      .update(deliveryRequests)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(deliveryRequests.id, id));
  }

  /** Frees the orders for another driver, or because they are finished. */
  async endLinks(tx: Transaction, linkIds: string[]) {
    if (linkIds.length === 0) return;
    await tx
      .update(deliveryRequestOrders)
      .set({ isCurrent: false })
      .where(inArray(deliveryRequestOrders.id, linkIds));
  }

  async endLinkOfOrder(tx: Transaction, orderId: string) {
    await tx
      .update(deliveryRequestOrders)
      .set({ isCurrent: false })
      .where(
        and(
          eq(deliveryRequestOrders.orderId, orderId),
          eq(deliveryRequestOrders.isCurrent, true),
        ),
      );
  }

  async markHandedOver(tx: Transaction, linkId: string) {
    await tx
      .update(deliveryRequestOrders)
      .set({ handedOverAt: new Date() })
      .where(eq(deliveryRequestOrders.id, linkId));
  }

  /** Private: customers do not see how a driver was found. */
  async addOrderEvents(
    tx: Transaction,
    orderIds: string[],
    type: RequestEventType,
    detail: string,
    staffUserId: string | null,
  ) {
    if (orderIds.length === 0) return;
    await tx.insert(orderEvents).values(
      orderIds.map((orderId) => ({
        orderId,
        type,
        detail,
        isPrivate: true,
        staffUserId,
      })),
    );
  }

  async addOutbox(
    tx: Transaction,
    topic: string,
    payload: Record<string, unknown>,
  ) {
    await tx.insert(outboxEvents).values({ topic, payload });
  }

  // Reads

  async settings() {
    const [row] = await this.db.select().from(storeSettings).limit(1);
    return row ?? null;
  }

  async find(id: string) {
    const [row] = await this.db
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.id, id))
      .limit(1);
    return row ?? null;
  }

  async findByTokenHash(tokenHash: string) {
    const [row] = await this.db
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  ordersOf(requestId: string) {
    return this.db
      .select({ link: deliveryRequestOrders, order: orders })
      .from(deliveryRequestOrders)
      .innerJoin(orders, eq(orders.id, deliveryRequestOrders.orderId))
      .where(eq(deliveryRequestOrders.requestId, requestId))
      .orderBy(asc(orders.orderNumber));
  }

  itemsOf(orderIds: string[]) {
    if (orderIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({
        orderId: orderItems.orderId,
        productName: orderItems.productName,
        variantName: orderItems.variantName,
        quantity: orderItems.quantity,
      })
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds));
  }

  /** Every request these orders had, the newest first. */
  requestsFor(orderIds: string[]) {
    if (orderIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({ link: deliveryRequestOrders, request: deliveryRequests })
      .from(deliveryRequestOrders)
      .innerJoin(
        deliveryRequests,
        eq(deliveryRequests.id, deliveryRequestOrders.requestId),
      )
      .where(inArray(deliveryRequestOrders.orderId, orderIds))
      .orderBy(desc(deliveryRequests.createdAt), desc(deliveryRequests.id));
  }

  /** The newest request text sent for each of these requests. */
  async latestSms(requestIds: string[]) {
    if (requestIds.length === 0) return new Map<string, SmsRow>();
    const rows = await this.db
      .selectDistinctOn([smsMessages.deliveryRequestId])
      .from(smsMessages)
      .where(
        and(
          inArray(smsMessages.deliveryRequestId, requestIds),
          eq(smsMessages.templateKind, 'driver_request'),
        ),
      )
      .orderBy(smsMessages.deliveryRequestId, desc(smsMessages.createdAt));
    return new Map(rows.map((row) => [row.deliveryRequestId!, row]));
  }

  /** The last refusal of each driver for any of these orders. */
  async refusals(orderNumbers: string[]) {
    if (orderNumbers.length === 0) return new Map<string, string>();
    const rows = await this.db
      .selectDistinctOn([deliveryRequests.driverId], {
        driverId: deliveryRequests.driverId,
        status: deliveryRequests.status,
      })
      .from(deliveryRequests)
      .innerJoin(
        deliveryRequestOrders,
        eq(deliveryRequestOrders.requestId, deliveryRequests.id),
      )
      .innerJoin(orders, eq(orders.id, deliveryRequestOrders.orderId))
      .where(
        and(
          inArray(orders.orderNumber, orderNumbers),
          inArray(deliveryRequests.status, [
            'declined',
            'expired',
            'withdrawn',
          ]),
        ),
      )
      .orderBy(deliveryRequests.driverId, desc(deliveryRequests.createdAt));
    return new Map(rows.map((row) => [row.driverId, row.status as string]));
  }

  /** Unanswered requests whose time has passed, for these orders or for all. */
  async dueIds(now: Date, orderNumbers?: string[]): Promise<string[]> {
    const due = and(
      eq(deliveryRequests.status, 'waiting'),
      lte(deliveryRequests.expiresAt, now),
    );
    if (!orderNumbers) {
      const rows = await this.db
        .select({ id: deliveryRequests.id })
        .from(deliveryRequests)
        .where(due)
        .orderBy(asc(deliveryRequests.expiresAt))
        .limit(200);
      return rows.map((row) => row.id);
    }
    const rows = await this.db
      .selectDistinct({ id: deliveryRequests.id })
      .from(deliveryRequests)
      .innerJoin(
        deliveryRequestOrders,
        eq(deliveryRequestOrders.requestId, deliveryRequests.id),
      )
      .innerJoin(orders, eq(orders.id, deliveryRequestOrders.orderId))
      .where(and(due, inArray(orders.orderNumber, orderNumbers)));
    return rows.map((row) => row.id);
  }
}

export type SmsRow = typeof smsMessages.$inferSelect;
