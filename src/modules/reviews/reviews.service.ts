import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, desc, eq, sql } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customers,
  orderItems,
  orders,
  productRatingStats,
  products,
  reviewModerationEvents,
  reviews,
} from '../../database/schema/index.js';
import {
  CATALOG_CHANGED,
  type CatalogChangedEvent,
} from '../catalog/catalog.events.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { CreateReviewBody } from './dto/create-review.body.js';
import type { PatchReviewBody } from './dto/patch-review.body.js';

@Injectable()
export class ReviewsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly events: EventEmitter2,
  ) {}

  async listPublic(slug: string) {
    const product = await this.productBySlug(slug);
    const rows = await this.db
      .select()
      .from(reviews)
      .where(
        and(eq(reviews.productId, product.id), eq(reviews.status, 'published')),
      )
      .orderBy(desc(reviews.createdAt));
    return {
      items: rows.map((row) => ({
        id: row.id,
        productId: row.productId,
        customerName: row.customerName,
        rating: row.rating,
        comment: row.comment,
        createdAt: row.createdAt.toISOString(),
        verifiedPurchase: row.verifiedPurchase,
      })),
    };
  }

  async listAdmin() {
    const rows = await this.db
      .select({
        review: reviews,
        productName: products.name,
        productSlug: products.slug,
      })
      .from(reviews)
      .innerJoin(products, eq(products.id, reviews.productId))
      .orderBy(desc(reviews.createdAt));
    return {
      items: rows.map((row) => ({
        id: row.review.id,
        productId: row.review.productId,
        productName: row.productName,
        productSlug: row.productSlug,
        customerName: row.review.customerName,
        rating: row.review.rating,
        comment: row.review.comment,
        verifiedPurchase: row.review.verifiedPurchase,
        status: row.review.status,
        createdAt: row.review.createdAt.toISOString(),
      })),
    };
  }

  /** Only for who bought it, once it was delivered and paid. */
  async create(productId: string, body: CreateReviewBody, customerId: string) {
    const [product] = await this.db
      .select({ status: products.status })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (product?.status !== 'active') {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    const purchase = await this.findDeliveredPurchase(productId, customerId);
    if (!purchase) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You can review a product after you bought it and it was delivered.',
      );
    }
    try {
      const row = await this.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(reviews)
          .values({
            productId,
            customerId,
            orderId: purchase.orderId,
            orderItemId: purchase.orderItemId,
            customerName: purchase.customerName,
            phone: purchase.phone,
            rating: body.rating,
            comment: body.comment || null,
            verifiedPurchase: true,
            status: 'published',
          })
          .returning();
        await this.rebuildStats(tx, productId);
        return created!;
      });
      this.ratingChanged(productId);
      return { review: mapPublic(row) };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'You already reviewed this product.',
      );
    }
  }

  /** Whether this customer can review the product, and what they wrote. */
  async mine(productId: string, customerId: string) {
    const [row] = await this.db
      .select()
      .from(reviews)
      .where(
        and(
          eq(reviews.productId, productId),
          eq(reviews.customerId, customerId),
        ),
      )
      .limit(1);
    if (row) return { canReview: false, review: mapPublic(row) };
    const purchase = await this.findDeliveredPurchase(productId, customerId);
    return { canReview: purchase !== null, review: null };
  }

  async patch(id: string, body: PatchReviewBody, meta: StaffWriteMeta) {
    const [existing] = await this.db
      .select()
      .from(reviews)
      .where(eq(reviews.id, id))
      .limit(1);
    if (!existing) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That review was not found.',
      );
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(reviews)
        .set({ status: body.status, updatedAt: new Date() })
        .where(eq(reviews.id, id));
      if (existing.status !== body.status) {
        await tx.insert(reviewModerationEvents).values({
          reviewId: id,
          fromStatus: existing.status,
          toStatus: body.status,
          staffUserId: meta.staffUserId,
          note: body.note ?? null,
        });
      }
      await this.rebuildStats(tx, existing.productId);
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'review.moderate',
        entity: 'review',
        entityId: id,
        before: { status: existing.status },
        after: { status: body.status },
        ip: meta.ip,
      });
    });
    this.ratingChanged(existing.productId);
    return { review: { id, status: body.status } };
  }

  private async productBySlug(slug: string) {
    const [product] = await this.db
      .select()
      .from(products)
      .where(eq(products.slug, slug))
      .limit(1);
    if (!product) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    return product;
  }

  /**
   * By account only. A phone number is not proof: anybody can type one, or put
   * one in their profile.
   */
  private async findDeliveredPurchase(productId: string, customerId: string) {
    const [row] = await this.db
      .select({
        orderId: orders.id,
        orderItemId: orderItems.id,
        phone: orders.phone,
        customerName: customers.fullName,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(
        and(
          eq(orderItems.productId, productId),
          eq(orders.customerId, customerId),
          eq(orders.stage, 'delivered'),
          eq(orders.paymentStatus, 'success'),
        ),
      )
      .orderBy(desc(orders.deliveredAt))
      .limit(1);
    return row ?? null;
  }

  /** The stars are part of the saved product pages and lists. */
  private ratingChanged(productId: string) {
    const event: CatalogChangedEvent = {
      entity: 'product',
      id: productId,
      action: 'updated',
    };
    this.events.emit(CATALOG_CHANGED, event);
  }

  private async rebuildStats(tx: Transaction, productId: string) {
    const [stats] = await tx
      .select({
        ratingCount: sql<number>`count(*)::int`,
        ratingAvg: sql<string>`coalesce(round(avg(${reviews.rating})::numeric, 2), 0)`,
        rating1: sql<number>`count(*) filter (where ${reviews.rating} = 1)::int`,
        rating2: sql<number>`count(*) filter (where ${reviews.rating} = 2)::int`,
        rating3: sql<number>`count(*) filter (where ${reviews.rating} = 3)::int`,
        rating4: sql<number>`count(*) filter (where ${reviews.rating} = 4)::int`,
        rating5: sql<number>`count(*) filter (where ${reviews.rating} = 5)::int`,
      })
      .from(reviews)
      .where(
        and(eq(reviews.productId, productId), eq(reviews.status, 'published')),
      );
    await tx
      .insert(productRatingStats)
      .values({
        productId,
        ratingAvg: String(stats?.ratingAvg ?? '0'),
        ratingCount: stats?.ratingCount ?? 0,
        rating1: stats?.rating1 ?? 0,
        rating2: stats?.rating2 ?? 0,
        rating3: stats?.rating3 ?? 0,
        rating4: stats?.rating4 ?? 0,
        rating5: stats?.rating5 ?? 0,
      })
      .onConflictDoUpdate({
        target: productRatingStats.productId,
        set: {
          ratingAvg: String(stats?.ratingAvg ?? '0'),
          ratingCount: stats?.ratingCount ?? 0,
          rating1: stats?.rating1 ?? 0,
          rating2: stats?.rating2 ?? 0,
          rating3: stats?.rating3 ?? 0,
          rating4: stats?.rating4 ?? 0,
          rating5: stats?.rating5 ?? 0,
          updatedAt: new Date(),
        },
      });
  }
}

function mapPublic(row: typeof reviews.$inferSelect) {
  return {
    id: row.id,
    productId: row.productId,
    customerName: row.customerName,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.createdAt.toISOString(),
    verifiedPurchase: row.verifiedPurchase,
  };
}
