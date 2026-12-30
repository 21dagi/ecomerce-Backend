import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  mediaFiles,
  orderItems,
  orders,
  productImages,
  products,
  reviewPrompts,
  reviews,
} from '../../database/schema/index.js';

@Injectable()
export class ReviewPromptsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async closedSince(customerId: string, since: Date): Promise<boolean> {
    const [row] = await this.db
      .select({ id: reviewPrompts.orderId })
      .from(reviewPrompts)
      .innerJoin(orders, eq(orders.id, reviewPrompts.orderId))
      .where(
        and(
          eq(orders.customerId, customerId),
          gt(reviewPrompts.updatedAt, since),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** The newest delivered order with something to rate that may be asked about. */
  async due(customerId: string, when: { now: Date; deliveredAfter: Date }) {
    const [row] = await this.db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        deliveredAt: orders.deliveredAt,
      })
      .from(orders)
      .leftJoin(reviewPrompts, eq(reviewPrompts.orderId, orders.id))
      .where(
        and(
          eq(orders.customerId, customerId),
          eq(orders.stage, 'delivered'),
          eq(orders.paymentStatus, 'success'),
          gt(orders.deliveredAt, when.deliveredAfter),
          or(
            isNull(reviewPrompts.orderId),
            lte(reviewPrompts.nextAt, when.now),
          ),
          exists(
            this.db
              .select({ id: orderItems.id })
              .from(orderItems)
              .innerJoin(products, eq(products.id, orderItems.productId))
              .where(
                and(
                  eq(orderItems.orderId, orders.id),
                  ...this.open(customerId),
                ),
              ),
          ),
        ),
      )
      .orderBy(desc(orders.deliveredAt))
      .limit(1);
    return row ?? null;
  }

  /** Each product once, also when two of its variants were ordered. */
  async unreviewed(customerId: string, orderId: string) {
    return this.db
      .selectDistinctOn([products.id], {
        productId: products.id,
        productName: orderItems.productName,
        image: sql<string>`coalesce((
          select ${mediaFiles.url} from ${productImages}
          join ${mediaFiles} on ${mediaFiles.id} = ${productImages.mediaId}
          where ${productImages.productId} = ${products.id}
          order by ${productImages.sortOrder} limit 1
        ), '')`,
      })
      .from(orderItems)
      .innerJoin(products, eq(products.id, orderItems.productId))
      .where(and(eq(orderItems.orderId, orderId), ...this.open(customerId)))
      .orderBy(products.id, asc(orderItems.createdAt));
  }

  async findOwn(customerId: string, orderNumber: string) {
    const [row] = await this.db
      .select({ id: orders.id, timesClosed: reviewPrompts.timesClosed })
      .from(orders)
      .leftJoin(reviewPrompts, eq(reviewPrompts.orderId, orders.id))
      .where(
        and(
          eq(orders.orderNumber, orderNumber),
          eq(orders.customerId, customerId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Closing it in two tabs counts once. */
  async close(orderId: string, input: { now: Date; nextAt: Date | null }) {
    await this.db
      .insert(reviewPrompts)
      .values({
        orderId,
        timesClosed: 1,
        nextAt: input.nextAt,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: reviewPrompts.orderId,
        set: {
          timesClosed: sql`${reviewPrompts.timesClosed} + 1`,
          nextAt: input.nextAt,
          updatedAt: input.now,
        },
        setWhere: lte(reviewPrompts.nextAt, input.now),
      });
  }

  /** Still in the shop, and not reviewed by this customer. */
  private open(customerId: string) {
    return [
      eq(products.status, 'active'),
      notExists(
        this.db
          .select({ id: reviews.id })
          .from(reviews)
          .where(
            and(
              eq(reviews.productId, products.id),
              eq(reviews.customerId, customerId),
            ),
          ),
      ),
    ];
  }
}
