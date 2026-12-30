import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { desc, eq, lt, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { placeSearchMisses, places } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { ListMissesQuery } from './dto/list-places.query.js';
import { placeKey } from './place-text.js';
import { PlacesService } from './places.service.js';

const MIN_LETTERS = 3;
const KEEP_DAYS = 90;

/** Searches that found nothing, so staff know which places to add. */
@Injectable()
export class MissedSearchesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly places: PlacesService,
  ) {}

  async record(query: string): Promise<void> {
    const key = placeKey(query);
    // A phone number is personal, and no place is called that.
    if (key.length < MIN_LETTERS || key.replace(/\D/g, '').length > 5) return;
    const { items } = await this.places.search(query, 1);
    if (items.length > 0) return;
    await this.db
      .insert(placeSearchMisses)
      .values({ searchKey: key, query })
      .onConflictDoUpdate({
        target: placeSearchMisses.searchKey,
        set: {
          query,
          times: sql`${placeSearchMisses.times} + 1`,
          lastAt: new Date(),
        },
      });
  }

  async list({ q, page, pageSize }: ListMissesQuery) {
    const key = placeKey(q ?? '');
    const where = key
      ? sql`${placeSearchMisses.searchKey} like ${`%${key}%`}`
      : undefined;
    const [items, total] = await Promise.all([
      this.db
        .select({
          id: placeSearchMisses.id,
          query: placeSearchMisses.query,
          times: placeSearchMisses.times,
          lastAt: placeSearchMisses.lastAt,
        })
        .from(placeSearchMisses)
        .where(where)
        .orderBy(
          desc(placeSearchMisses.times),
          desc(placeSearchMisses.lastAt),
          placeSearchMisses.id,
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.$count(placeSearchMisses, where),
    ]);
    return { items, page, pageSize, total };
  }

  /** Teaches a place this name too. */
  async link(id: string, placeId: string, meta: StaffWriteMeta) {
    const [miss] = await this.db
      .select()
      .from(placeSearchMisses)
      .where(eq(placeSearchMisses.id, id));
    if (!miss) throw notFound();
    const [place] = await this.db
      .select({ aliases: places.aliases })
      .from(places)
      .where(eq(places.id, placeId));
    if (!place) throw notFound();
    const result = await this.places.patch(
      placeId,
      { aliases: [...new Set([...place.aliases, miss.query])] },
      meta,
    );
    await this.dismiss(id);
    return result;
  }

  async dismiss(id: string): Promise<void> {
    await this.db.delete(placeSearchMisses).where(eq(placeSearchMisses.id, id));
  }

  /** Run by the worker. */
  async clean(now = new Date()): Promise<void> {
    await this.db
      .delete(placeSearchMisses)
      .where(
        lt(
          placeSearchMisses.lastAt,
          new Date(now.getTime() - KEEP_DAYS * 86_400_000),
        ),
      );
  }
}

function notFound() {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That search or place was not found.',
  );
}
