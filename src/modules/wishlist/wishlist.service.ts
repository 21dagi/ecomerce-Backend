import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { products, wishlists } from '../../database/schema/index.js';
import { ProductsRepository } from '../catalog/products.repository.js';

@Injectable()
export class WishlistService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly products: ProductsRepository,
  ) {}

  async list(customerId: string) {
    const rows = await this.db
      .select({ productId: wishlists.productId })
      .from(wishlists)
      .where(eq(wishlists.customerId, customerId))
      .orderBy(desc(wishlists.createdAt));
    const ids = rows.map((row) => row.productId);
    if (ids.length === 0) return { items: [], productIds: [] };
    const listed = await this.products.listPublic({
      ids,
      sort: 'recommended',
      page: 1,
      limit: ids.length,
    });
    return { items: listed.items, productIds: ids };
  }

  async add(customerId: string, productId: string) {
    const [product] = await this.db
      .select({ id: products.id, status: products.status })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!product || product.status !== 'active') {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That product was not found.');
    }
    try {
      await this.db.insert(wishlists).values({ customerId, productId });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    return this.list(customerId);
  }

  async remove(customerId: string, productId: string) {
    await this.db
      .delete(wishlists)
      .where(
        and(eq(wishlists.customerId, customerId), eq(wishlists.productId, productId)),
      );
    return this.list(customerId);
  }
}
