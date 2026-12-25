import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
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
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { CreateReviewBody } from './dto/create-review.body.js';
import type { PatchReviewBody } from './dto/patch-review.body.js';

@Injectable()
export class ReviewsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listPublic(slug: string) {
    const product = await this.productBySlug(slug);
    const rows = await this.db
      .select()
      .from(reviews)
      .where(and(eq(reviews.productId, product.id), eq(reviews.status, 'published')))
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

  async create(productId: string, body: CreateReviewBody, customerId: string | null) {
    const [product] = await this.db
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!product || product.status !== 'active') {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That product was not found.');
    }
    const phone = body.phone ? normalizeEtPhone(body.phone) : null;
    if (body.phone && !phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Use an Ethiopian mobile, for example 0911234567.',
      );
    }
    let customerName = body.customerName?.trim() || '';
    if (customerId) {
      const [customer] = await this.db
        .select()
        .from(customers)
        .where(eq(customers.id, customerId))
        .limit(1);
      if (customer) customerName = customerName || customer.fullName;
    }
    if (!customerName) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, 'Enter your name.');
    }
    const purchase = await this.findDeliveredPurchase({
      productId,
      customerId,
      phone: phone ?? (customerId ? await this.customerPhone(customerId) : null),
    });
    if (!purchase) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You can review a product after it has been delivered.',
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
            customerName,
            phone: purchase.phone,
            rating: body.rating,
            title: body.title ?? null,
            comment: body.comment,
            verifiedPurchase: true,
            status: 'published',
          })
          .returning();
        await this.rebuildStats(tx, productId);
        return created!;
      });
      return { review: mapPublic(row) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          ErrorCode.CONFLICT,
          HttpStatus.CONFLICT,
          'You already reviewed this product.',
        );
      }
      throw error;
    }
  }

  async patch(id: string, body: PatchReviewBody, meta: StaffWriteMeta) {
    const [existing] = await this.db.select().from(reviews).where(eq(reviews.id, id)).limit(1);
    if (!existing) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That review was not found.');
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
    return { review: { id, status: body.status } };
  }

  private async productBySlug(slug: string) {
    const [product] = await this.db
      .select()
      .from(products)
      .where(eq(products.slug, slug))
      .limit(1);
    if (!product) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That product was not found.');
    }
    return product;
  }

  private async customerPhone(customerId: string) {
    const [row] = await this.db
      .select({ phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    return row?.phone ?? null;
  }

  private async findDeliveredPurchase(input: {
    productId: string;
    customerId: string | null;
    phone: string | null;
  }) {
    const conditions = [
      eq(orderItems.productId, input.productId),
      eq(orders.stage, 'delivered'),
      eq(orders.paymentStatus, 'success'),
    ];
    if (input.customerId) {
      const [row] = await this.db
        .select({
          orderId: orders.id,
          orderItemId: orderItems.id,
          phone: orders.phone,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(and(...conditions, eq(orders.customerId, input.customerId)))
        .limit(1);
      if (row) return row;
    }
    if (input.phone) {
      const [row] = await this.db
        .select({
          orderId: orders.id,
          orderItemId: orderItems.id,
          phone: orders.phone,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(and(...conditions, eq(orders.phone, input.phone)))
        .limit(1);
      return row ?? null;
    }
    return null;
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
      .where(and(eq(reviews.productId, productId), eq(reviews.status, 'published')));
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
