import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import { addMoney, mulMoney, toMoney } from '../../common/money/etb.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  campaigns,
  cartItems,
  carts,
  customers,
  guestIdentities,
  orderAttributions,
  orderEvents,
  orderItems,
  orderSequences,
  orders,
  outboxEvents,
  payments,
  productVariants,
  products,
  storeSettings,
} from '../../database/schema/index.js';
import type { CheckoutLine } from './checkout.types.js';

const SEQUENCE_START = 1000;

@Injectable()
export class CheckoutRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async findCustomerById(id: string) {
    const [row] = await this.db
      .select()
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    return row ?? null;
  }

  async findCustomerByPhone(phone: string) {
    const [row] = await this.db
      .select()
      .from(customers)
      .where(eq(customers.phone, phone))
      .limit(1);
    return row ?? null;
  }

  async upsertGuestCustomer(
    tx: Transaction,
    input: { phone: string; fullName: string },
  ) {
    const existing = await this.findCustomerByPhoneTx(tx, input.phone);
    if (existing) {
      const [updated] = await tx
        .update(customers)
        .set({
          fullName: existing.fullName || input.fullName,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, existing.id))
        .returning();
      return updated!;
    }
    const [created] = await tx
      .insert(customers)
      .values({ phone: input.phone, fullName: input.fullName })
      .returning();
    return created!;
  }

  async findCustomerByPhoneTx(tx: Transaction, phone: string) {
    const [row] = await tx
      .select()
      .from(customers)
      .where(eq(customers.phone, phone))
      .limit(1);
    return row ?? null;
  }

  async loadOffer(
    tx: Transaction,
    productId: string,
    variantId: string | null,
  ): Promise<CheckoutLine | { missing: true }> {
    const [product] = await tx
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!product || product.status !== 'active') return { missing: true };

    const variants = await tx
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.productId, productId),
          eq(productVariants.isActive, true),
        ),
      );

    if (variants.length > 0 && !variantId) return { missing: true };

    if (variantId) {
      const variant = variants.find((item) => item.id === variantId);
      if (!variant) return { missing: true };
      const unitPriceEtb = addMoney(product.priceEtb, variant.extraEtb);
      return {
        productId,
        variantId,
        quantity: 0,
        name: product.name,
        variantName: variant.name,
        sku: variant.sku,
        unitPriceEtb,
        compareEtb: toMoney(product.compareEtb),
        lineTotalEtb: '0.00',
        allowBackorder: product.allowBackorder,
        prepayOnly: product.prepayOnly,
        refundable: product.refundable,
      };
    }

    if (variants.length > 0) return { missing: true };
    return {
      productId,
      variantId: null,
      quantity: 0,
      name: product.name,
      variantName: null,
      sku: product.sku,
      unitPriceEtb: toMoney(product.priceEtb),
      compareEtb: toMoney(product.compareEtb),
      lineTotalEtb: '0.00',
      allowBackorder: product.allowBackorder,
      prepayOnly: product.prepayOnly,
      refundable: product.refundable,
    };
  }

  async nextOrderNumber(tx: Transaction, year: number): Promise<string> {
    await tx
      .insert(orderSequences)
      .values({ year, lastValue: SEQUENCE_START })
      .onConflictDoNothing({ target: orderSequences.year });
    const result = await tx.execute<{ last_value: number }>(sql`
      UPDATE order_sequences
      SET last_value = last_value + 1
      WHERE year = ${year}
      RETURNING last_value
    `);
    const row = sqlRows<{ last_value: number }>(result)[0];
    if (!row) {
      throw new Error('Could not allocate an order number.');
    }
    return `GIBE-${year}-${row.last_value}`;
  }

  async insertOrder(tx: Transaction, values: typeof orders.$inferInsert) {
    const [row] = await tx.insert(orders).values(values).returning();
    return row!;
  }

  async insertItems(tx: Transaction, orderId: string, lines: CheckoutLine[]) {
    // Kept with the order, so later changes do not touch what the buyer was told.
    const [settings] = await tx
      .select({ refundDays: storeSettings.refundDays })
      .from(storeSettings)
      .limit(1);
    const rows = await tx
      .insert(orderItems)
      .values(
        lines.map((line) => ({
          orderId,
          productId: line.productId,
          variantId: line.variantId,
          productName: line.name,
          variantName: line.variantName,
          sku: line.sku,
          quantity: line.quantity,
          unitPriceEtb: line.unitPriceEtb,
          compareEtb: line.compareEtb,
          lineTotalEtb: line.lineTotalEtb,
          refundDays: line.refundable ? (settings?.refundDays ?? null) : null,
        })),
      )
      .returning();
    return rows;
  }

  async insertPayment(tx: Transaction, values: typeof payments.$inferInsert) {
    const [row] = await tx.insert(payments).values(values).returning();
    return row!;
  }

  async insertPlacedEvent(tx: Transaction, orderId: string) {
    await tx.insert(orderEvents).values({
      orderId,
      type: 'placed',
      detail: 'Order placed',
    });
  }

  async insertOutbox(
    tx: Transaction,
    topic: string,
    payload: Record<string, unknown>,
  ) {
    await tx.insert(outboxEvents).values({ topic, payload });
  }

  async findCampaign(code: string) {
    const [row] = await this.db
      .select()
      .from(campaigns)
      .where(eq(campaigns.code, code))
      .limit(1);
    return row ?? null;
  }

  async insertAttribution(
    tx: Transaction,
    values: typeof orderAttributions.$inferInsert,
  ) {
    await tx.insert(orderAttributions).values(values);
  }

  /**
   * The ordered lines leave the cart, and what is left is selected again.
   * Returns false when a line was already gone: another order took it.
   */
  async takeFromCart(
    tx: Transaction,
    customerId: string,
    lineIds: string[],
  ): Promise<boolean> {
    const [cart] = await tx
      .select({ id: carts.id })
      .from(carts)
      .where(eq(carts.customerId, customerId))
      .limit(1);
    if (!cart) return false;
    const taken = await tx
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), inArray(cartItems.id, lineIds)))
      .returning({ id: cartItems.id });
    await tx
      .update(cartItems)
      .set({ selected: true })
      .where(eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({ updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
    return taken.length === lineIds.length;
  }

  /** A number belongs to one account, so one that is taken is left alone. */
  async fillEmptyPhone(customerId: string, phone: string) {
    await this.db
      .update(customers)
      .set({ phone })
      .where(
        and(
          eq(customers.id, customerId),
          isNull(customers.phone),
          sql`not exists (select 1 from customers other where other.phone = ${phone})`,
        ),
      );
  }

  async linkGuest(tx: Transaction, guestId: string, customerId: string) {
    await tx
      .update(guestIdentities)
      .set({ customerId, lastSeenAt: new Date() })
      .where(eq(guestIdentities.id, guestId));
  }

  async touchCustomerOrder(
    tx: Transaction,
    customerId: string,
    zoneName: string,
  ) {
    await tx
      .update(customers)
      .set({
        lastOrderAt: new Date(),
        lastZoneName: zoneName,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customerId));
  }

  async findPaymentByOrderId(orderId: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .limit(1);
    return row ?? null;
  }

  async findPaymentByIdempotency(key: string) {
    const [row] = await this.db
      .select({
        payment: payments,
        order: orders,
      })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .where(eq(payments.idempotencyKey, key))
      .limit(1);
    return row ?? null;
  }

  async setCheckoutUrl(paymentId: string, checkoutUrl: string) {
    await this.db
      .update(payments)
      .set({ checkoutUrl, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
  }

  lineTotal(unitPriceEtb: string, quantity: number): string {
    return mulMoney(unitPriceEtb, quantity);
  }
}
