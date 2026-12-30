import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  cartItems,
  categories,
  products,
  stockReservations,
  storeSettings,
} from '../../database/schema/index.js';
import { DEFAULT_RESERVATION_MINUTES } from '../payments/payment-session.js';
import {
  DEFAULT_CHECKOUT_HOLD_MINUTES,
  type StockLine,
} from './stock-hold.rules.js';
import type { HeldItem } from './stock-hold.types.js';

export type CheckoutHoldRow = {
  id: string;
  customerId: string | null;
  productId: string;
  variantId: string | null;
  quantity: number;
  buyNow: boolean;
  expiresAt: Date | null;
};

export type CartStockLine = StockLine & {
  /** Null: bought straight away, so there is no cart line. */
  cartItemId: string | null;
  name: string;
  allowBackorder: boolean;
  sellable: boolean;
};

export type HoldLimits = {
  /** Null: checkout keeps the stock as long as an order has to be paid. */
  holdMinutes: number | null;
  maxUnpaidOrders: number;
};

export type ActiveHold = {
  customerId: string | null;
  customerName: string;
  phone: string;
  orderNumber: string | null;
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  sku: string;
  image: string;
  quantity: number;
  heldSince: Date;
  expiresAt: Date | null;
};

/** A hold that belongs to checkout: no order yet. */
const isCheckoutHold = and(
  isNull(stockReservations.orderId),
  eq(stockReservations.status, 'held'),
);

const holdColumns = {
  id: stockReservations.id,
  customerId: stockReservations.customerId,
  productId: stockReservations.productId,
  variantId: stockReservations.variantId,
  quantity: stockReservations.quantity,
  buyNow: stockReservations.buyNow,
  expiresAt: stockReservations.expiresAt,
};

const firstImage = sql`
  (select i.url from product_images i where i.product_id = p.id
   order by i.sort_order limit 1)
`;

@Injectable()
export class StockHoldRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /**
   * Time to finish an order, per product: its subcategory, else the parent
   * category, else the store default. Categories have two levels at most.
   */
  async paymentMinutes(
    productIds: string[],
    executor: Transaction | Database = this.db,
  ): Promise<number[]> {
    const parents = alias(categories, 'parent_categories');
    const [store] = await executor
      .select({ minutes: storeSettings.reservationMinutes })
      .from(storeSettings)
      .limit(1);
    const fallback = store?.minutes ?? DEFAULT_RESERVATION_MINUTES;
    if (productIds.length === 0) return [fallback];
    const rows = await executor
      .select({
        own: categories.paymentMinutes,
        parent: parents.paymentMinutes,
      })
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(parents, eq(parents.id, categories.parentId))
      .where(inArray(products.id, productIds));
    return rows.length
      ? rows.map((row) => row.own ?? row.parent ?? fallback)
      : [fallback];
  }

  async limits(tx: Transaction): Promise<HoldLimits> {
    const [row] = await tx
      .select({
        holdMinutes: storeSettings.checkoutHoldMinutes,
        maxUnpaidOrders: storeSettings.maxUnpaidOrders,
      })
      .from(storeSettings)
      .limit(1);
    return (
      row ?? {
        holdMinutes: DEFAULT_CHECKOUT_HOLD_MINUTES,
        maxUnpaidOrders: 3,
      }
    );
  }

  /**
   * First lock of every hold change. It makes two tabs of one customer wait
   * for each other. `no key` lets foreign keys to the customer still insert.
   */
  async lockCustomer(tx: Transaction, customerId: string) {
    const result = await tx.execute(sql`
      select blocked from customers where id = ${customerId} for no key update
    `);
    return sqlRows<{ blocked: boolean }>(result)[0] ?? null;
  }

  /** Second lock. Nobody else can hold, release or sell these until commit. */
  async lockProducts(tx: Transaction, productIds: string[]) {
    if (productIds.length === 0) return;
    await tx.execute(sql`
      select id from products
      where ${inArray(sql`id`, [...new Set(productIds)])}
      order by id for update
    `);
  }

  /** Orders that still keep stock without being paid or accepted by staff. */
  async countUnpaidOrders(tx: Transaction, customerId: string) {
    const result = await tx.execute(sql`
      select count(*)::int as total from orders
      where customer_id = ${customerId}
        and stage = 'new'
        and payment_status in ('pending', 'failed')
        and (reservation_expires_at is null or reservation_expires_at > now())
    `);
    return sqlRows<{ total: number }>(result)[0]?.total ?? 0;
  }

  /** Of the selected lines, like `cartLines`. */
  async cartProductIds(tx: Transaction, customerId: string) {
    const result = await tx.execute(sql`
      select distinct i.product_id
      from cart_items i join carts c on c.id = i.cart_id
      where c.customer_id = ${customerId} and i.selected
    `);
    return sqlRows<{ product_id: string }>(result).map((row) => row.product_id);
  }

  /** Only what the customer selected. The rest of the cart is never held. */
  cartLines(tx: Transaction, customerId: string): Promise<CartStockLine[]> {
    return this.stockLines(
      tx,
      sql`
        select i.id, i.product_id, i.variant_id, i.quantity
        from cart_items i join carts c on c.id = i.cart_id
        where c.customer_id = ${customerId} and i.selected
      `,
    );
  }

  /** Empty when there is no such product at all. */
  buyNowLines(tx: Transaction, item: StockLine): Promise<CartStockLine[]> {
    return this.stockLines(
      tx,
      sql`
        select null::uuid as id, ${item.productId}::uuid as product_id,
          ${item.variantId}::uuid as variant_id, ${item.quantity}::int as quantity
      `,
    );
  }

  private async stockLines(
    tx: Transaction,
    wanted: SQL,
  ): Promise<CartStockLine[]> {
    const result = await tx.execute(sql`
      select i.id, i.product_id, i.variant_id, i.quantity, p.allow_backorder,
        p.name || coalesce(', ' || v.name, '') as name,
        (
          p.status = 'active'
          and (p.brand_id is null or b.status = 'active')
          and (p.category_id is null or g.status = 'active')
          and case
            when i.variant_id is null then not exists (
              select 1 from product_variants x
              where x.product_id = p.id and x.is_active
            )
            else coalesce(v.is_active, false)
          end
        ) as sellable
      from (${wanted}) i
      join products p on p.id = i.product_id
      left join product_variants v
        on v.id = i.variant_id and v.product_id = p.id
      left join brands b on b.id = p.brand_id
      left join categories g on g.id = p.category_id
    `);
    return sqlRows<{
      id: string | null;
      product_id: string;
      variant_id: string | null;
      quantity: number;
      allow_backorder: boolean;
      name: string;
      sellable: boolean;
    }>(result).map((row) => ({
      cartItemId: row.id,
      productId: row.product_id,
      variantId: row.variant_id,
      quantity: row.quantity,
      allowBackorder: row.allow_backorder,
      name: row.name,
      sellable: row.sellable,
    }));
  }

  async setCartQuantity(tx: Transaction, cartItemId: string, quantity: number) {
    if (quantity < 1) {
      await tx.delete(cartItems).where(eq(cartItems.id, cartItemId));
      return;
    }
    await tx
      .update(cartItems)
      .set({ quantity, updatedAt: new Date() })
      .where(eq(cartItems.id, cartItemId));
  }

  /** Units nobody has bought or held. */
  async freeUnits(
    tx: Transaction,
    item: Omit<StockLine, 'quantity'>,
  ): Promise<number> {
    const result = await tx.execute(
      item.variantId
        ? sql`select stock_qty - reserved_qty as free from product_variants where id = ${item.variantId}`
        : sql`select stock_qty - reserved_qty as free from products where id = ${item.productId}`,
    );
    return Math.max(0, sqlRows<{ free: number }>(result)[0]?.free ?? 0);
  }

  ofCustomer(
    executor: Transaction | Database,
    customerId: string,
  ): Promise<CheckoutHoldRow[]> {
    return executor
      .select(holdColumns)
      .from(stockReservations)
      .where(and(isCheckoutHold, eq(stockReservations.customerId, customerId)));
  }

  listForCustomer(customerId: string): Promise<CheckoutHoldRow[]> {
    return this.ofCustomer(this.db, customerId);
  }

  /** Checkout holds whose time is over, for these products. */
  expiredForProducts(
    tx: Transaction,
    productIds: string[],
    now: Date,
  ): Promise<CheckoutHoldRow[]> {
    return tx
      .select(holdColumns)
      .from(stockReservations)
      .where(
        and(
          isCheckoutHold,
          inArray(stockReservations.productId, productIds),
          lte(stockReservations.expiresAt, now),
        ),
      );
  }

  async customersWithExpiredHolds(limit: number): Promise<string[]> {
    const result = await this.db.execute(sql`
      select customer_id from stock_reservations
      where status = 'held' and order_id is null and expires_at <= now()
      group by customer_id order by min(expires_at) limit ${limit}
    `);
    return sqlRows<{ customer_id: string }>(result).map(
      (row) => row.customer_id,
    );
  }

  async insert(tx: Transaction, values: typeof stockReservations.$inferInsert) {
    await tx.insert(stockReservations).values(values);
  }

  async setQuantity(tx: Transaction, id: string, quantity: number) {
    await tx
      .update(stockReservations)
      .set({ quantity, updatedAt: new Date() })
      .where(eq(stockReservations.id, id));
  }

  /** What the running checkout is for. All its holds change together. */
  async markBuyNow(tx: Transaction, customerId: string, buyNow: boolean) {
    await tx
      .update(stockReservations)
      .set({ buyNow })
      .where(
        and(
          isCheckoutHold,
          eq(stockReservations.customerId, customerId),
          ne(stockReservations.buyNow, buyNow),
        ),
      );
  }

  /** The hold becomes the order's hold. The units never go back on sale between. */
  async moveToOrder(
    tx: Transaction,
    id: string,
    input: { orderId: string; orderItemId: string; expiresAt: Date },
  ) {
    await tx
      .update(stockReservations)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(stockReservations.id, id));
  }

  /** Puts units of a hold back on sale. The product must be locked. */
  async giveBack(tx: Transaction, row: CheckoutHoldRow, quantity: number) {
    await this.lowerReserved(tx, row, quantity);
    await tx
      .update(stockReservations)
      .set(
        quantity >= row.quantity
          ? { status: 'released', updatedAt: new Date() }
          : { quantity: row.quantity - quantity, updatedAt: new Date() },
      )
      .where(eq(stockReservations.id, row.id));
  }

  /** Who else keeps this item, and when it could come back. */
  async heldElsewhere(
    tx: Transaction,
    customerId: string | null,
    item: Omit<StockLine, 'quantity'>,
  ) {
    const mine = sql`coalesce(r.customer_id = ${customerId}::uuid, false)`;
    const result = await tx.execute(sql`
      select
        coalesce(sum(r.quantity) filter (where not ${mine}), 0)::int as others,
        min(r.expires_at) filter (where not ${mine} and r.expires_at > now()) as returns_at,
        min(o.order_number) filter (where ${mine}) as your_order
      from stock_reservations r
      left join orders o on o.id = r.order_id
      where r.status = 'held' and ${sameItem(item)}
    `);
    const row = sqlRows<{
      others: number;
      returns_at: Date | string | null;
      your_order: string | null;
    }>(result)[0];
    return {
      others: row?.others ?? 0,
      returnsAt: row?.returns_at ? new Date(row.returns_at) : null,
      yourOrder: row?.your_order ?? null,
    };
  }

  /** Names and pictures of what a customer holds. */
  async describe(customerId: string): Promise<HeldItem[]> {
    const result = await this.db.execute(sql`
      select r.product_id, r.variant_id, r.quantity, p.name, p.slug,
        v.name as variant_name, ${firstImage} as image
      from stock_reservations r
      join products p on p.id = r.product_id
      left join product_variants v on v.id = r.variant_id
      where r.status = 'held' and r.order_id is null
        and r.customer_id = ${customerId}
      order by r.created_at, p.name
    `);
    return sqlRows<{
      product_id: string;
      variant_id: string | null;
      quantity: number;
      name: string;
      slug: string;
      variant_name: string | null;
      image: string | null;
    }>(result).map((row) => ({
      productId: row.product_id,
      variantId: row.variant_id,
      quantity: row.quantity,
      name: row.name,
      variantName: row.variant_name,
      slug: row.slug,
      image: row.image ?? '',
    }));
  }

  /**
   * Every unit that is set aside right now, the first to come back on top. The
   * time is paused while staff check a bank receipt, so it shows no end.
   */
  async listActive(limit: number): Promise<ActiveHold[]> {
    const result = await this.db.execute(sql`
      select r.customer_id, r.product_id, r.variant_id, r.quantity,
        r.created_at, o.order_number,
        case when o.payment_status = 'awaiting_verification' then null
          else r.expires_at end as expires_at,
        coalesce(o.customer_name, c.full_name, '') as customer_name,
        coalesce(o.phone, c.phone, '') as phone,
        p.name as product_name, v.name as variant_name,
        coalesce(v.sku, p.sku) as sku, ${firstImage} as image
      from stock_reservations r
      join products p on p.id = r.product_id
      left join product_variants v on v.id = r.variant_id
      left join orders o on o.id = r.order_id
      left join customers c on c.id = r.customer_id
      where r.status = 'held'
      order by expires_at asc nulls last, r.created_at
      limit ${limit}
    `);
    return sqlRows<{
      customer_id: string | null;
      product_id: string;
      variant_id: string | null;
      quantity: number;
      created_at: Date | string;
      expires_at: Date | string | null;
      order_number: string | null;
      customer_name: string;
      phone: string;
      product_name: string;
      variant_name: string | null;
      sku: string;
      image: string | null;
    }>(result).map((row) => ({
      customerId: row.customer_id,
      customerName: row.customer_name,
      phone: row.phone,
      orderNumber: row.order_number,
      productId: row.product_id,
      variantId: row.variant_id,
      productName: row.product_name,
      variantName: row.variant_name,
      sku: row.sku,
      image: row.image ?? '',
      quantity: row.quantity,
      heldSince: new Date(row.created_at),
      expiresAt: row.expires_at ? new Date(row.expires_at) : null,
    }));
  }

  /** Items whose reserved counter is not the sum of their holds. */
  async findDrift(): Promise<Omit<StockLine, 'quantity'>[]> {
    const result = await this.db.execute(sql`
      select s.product_id, s.variant_id
      from (
        select id as product_id, null::uuid as variant_id, reserved_qty from products
        union all
        select product_id, id, reserved_qty from product_variants
      ) s
      left join (
        select product_id, variant_id, sum(quantity)::int as held
        from stock_reservations where status = 'held'
        group by product_id, variant_id
      ) h on h.product_id = s.product_id
        and h.variant_id is not distinct from s.variant_id
      where s.reserved_qty <> coalesce(h.held, 0)
      order by s.product_id, s.variant_id
    `);
    return sqlRows<{ product_id: string; variant_id: string | null }>(
      result,
    ).map((row) => ({ productId: row.product_id, variantId: row.variant_id }));
  }

  /**
   * Sets the counter to the sum of the holds. The product must be locked.
   * Null when it was right after all, because a sale finished in between.
   */
  async repairReserved(
    tx: Transaction,
    item: Omit<StockLine, 'quantity'>,
  ): Promise<{ before: number; after: number } | null> {
    const held = sql`(
      select coalesce(sum(r.quantity), 0)::int from stock_reservations r
      where r.status = 'held' and ${sameItem(item)}
    )`;
    const target = item.variantId
      ? sql`product_variants where id = ${item.variantId}`
      : sql`products where id = ${item.productId}`;
    const read = await tx.execute(
      sql`select reserved_qty as before, ${held} as after from ${target}`,
    );
    const row = sqlRows<{ before: number; after: number }>(read)[0];
    if (!row || row.before === row.after) return null;
    await this.updateReserved(tx, item, sql`${row.after}::int`);
    return row;
  }

  private lowerReserved(
    tx: Transaction,
    item: Omit<StockLine, 'quantity'>,
    quantity: number,
  ) {
    return this.updateReserved(
      tx,
      item,
      sql`greatest(0, reserved_qty - ${quantity}::int)`,
    );
  }

  private async updateReserved(
    tx: Transaction,
    item: Omit<StockLine, 'quantity'>,
    value: SQL,
  ) {
    await tx.execute(
      item.variantId
        ? sql`update product_variants set reserved_qty = ${value}, updated_at = now() where id = ${item.variantId}`
        : sql`update products set reserved_qty = ${value}, updated_at = now() where id = ${item.productId}`,
    );
  }
}

function sameItem(item: Omit<StockLine, 'quantity'>): SQL {
  return sql`r.product_id = ${item.productId} and r.variant_id is not distinct from ${item.variantId}::uuid`;
}
