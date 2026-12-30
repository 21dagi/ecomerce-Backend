import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { describeError } from '../../common/errors/describe-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { DistanceCalculatorService } from './distance-calculator.service.js';
import type { ListPlacesQuery } from './dto/list-places.query.js';
import type { CreatePlaceBody, PatchPlaceBody } from './dto/place.body.js';
import { placeKey, placeSearchText } from './place-text.js';
import { PlacesCache } from './places.cache.js';
import { type PlaceRow, PlacesRepository } from './places.repository.js';

const PAGE_SIZE = 10;
/** One letter matches thousands of places, which helps nobody. */
const MIN_LETTERS = 2;

export type FoundPlace = Awaited<
  ReturnType<PlacesRepository['search']>
>[number];

@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);

  constructor(
    private readonly places: PlacesRepository,
    private readonly cache: PlacesCache,
    private readonly calculator: DistanceCalculatorService,
  ) {}

  /** What a customer sees while typing, the best match first. */
  async search(
    query: string,
    page: number,
  ): Promise<{ items: FoundPlace[]; hasMore: boolean }> {
    const key = placeKey(query);
    if (key.length < MIN_LETTERS) return { items: [], hasMore: false };
    return this.cache.remember(`${page}:${key}`, async () => {
      const found = await this.places.search(
        key,
        PAGE_SIZE + 1,
        (page - 1) * PAGE_SIZE,
      );
      return {
        items: found.slice(0, PAGE_SIZE),
        hasMore: found.length > PAGE_SIZE,
      };
    });
  }

  /** Null: hidden, removed, or its distance is not known yet. */
  find(id: string): Promise<FoundPlace | null> {
    return this.places.findDistance(id);
  }

  examples(meters: readonly number[]): Promise<FoundPlace[]> {
    return this.places.examples(meters);
  }

  async list(query: ListPlacesQuery) {
    const { items, total } = await this.places.list(
      query,
      placeKey(query.q ?? ''),
    );
    return {
      items: items.map(mapPlace),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async create(body: CreatePlaceBody, meta: StaffWriteMeta) {
    const { id } = await this.places.transaction(async (tx) => {
      const row = await this.places.insert(tx, {
        ...body,
        nameAm: body.nameAm || null,
        area: body.area || null,
        // Staff add what customers miss, so it should be easy to find.
        importance: 70,
        searchText: searchText(body),
        edited: true,
      });
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'place.create',
        entity: 'place',
        entityId: row.id,
        after: snapshot(row),
        ip: meta.ip,
      });
      return row;
    });
    await this.changed();
    return this.require(id);
  }

  async patch(id: string, body: PatchPlaceBody, meta: StaffWriteMeta) {
    await this.places.transaction(async (tx) => {
      const before = await this.places.lock(tx, id);
      if (!before) throw notFound();
      const next = {
        ...before,
        ...body,
        nameAm: body.nameAm === undefined ? before.nameAm : body.nameAm || null,
        area: body.area === undefined ? before.area : body.area || null,
      };
      if (next.lat !== before.lat || next.lng !== before.lng) {
        await this.places.forgetDistances(tx, id);
      }
      const after = await this.places.update(tx, id, {
        name: next.name,
        nameAm: next.nameAm,
        aliases: next.aliases,
        kind: next.kind,
        area: next.area,
        lat: next.lat,
        lng: next.lng,
        hidden: next.hidden,
        searchText: searchText(next),
        edited: true,
      });
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'place.update',
        entity: 'place',
        entityId: id,
        before: snapshot(before),
        after: snapshot(after),
        ip: meta.ip,
      });
    });
    await this.changed();
    return this.require(id);
  }

  /** Places from the map can only be hidden: loading it would bring them back. */
  async remove(id: string, meta: StaffWriteMeta): Promise<void> {
    await this.places.transaction(async (tx) => {
      const row = await this.places.lock(tx, id);
      if (!row) throw notFound();
      if (row.sourceKey) {
        throw new AppError(
          ErrorCode.CONFLICT,
          HttpStatus.CONFLICT,
          'This place comes from the map. Hide it instead.',
        );
      }
      await this.places.remove(tx, id);
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'place.delete',
        entity: 'place',
        entityId: id,
        before: snapshot(row),
        ip: meta.ip,
      });
    });
    await this.cache.invalidate();
  }

  private async require(id: string) {
    const row = await this.places.get(id);
    if (!row) throw notFound();
    return { place: mapPlace(row) };
  }

  /** Measures a new or moved place now. If that fails, the worker does it. */
  private async changed(): Promise<void> {
    try {
      await this.calculator.fillActive();
    } catch (error) {
      this.logger.warn(`Distance not measured yet: ${describeError(error)}`);
    }
    await this.cache.invalidate();
  }
}

function searchText(place: {
  name: string;
  nameAm?: string | null;
  aliases?: string[];
}): string {
  return placeSearchText([
    place.name,
    place.nameAm ?? '',
    ...(place.aliases ?? []),
  ]);
}

function notFound() {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That place was not found.',
  );
}

function snapshot(row: PlaceRow) {
  const { name, nameAm, aliases, kind, area, lat, lng, hidden } = row;
  return { name, nameAm, aliases, kind, area, lat, lng, hidden };
}

function mapPlace({
  place,
  meters,
  source,
}: NonNullable<Awaited<ReturnType<PlacesRepository['get']>>>) {
  return {
    id: place.id,
    name: place.name,
    nameAm: place.nameAm ?? '',
    aliases: place.aliases,
    kind: place.kind,
    area: place.area ?? '',
    lat: place.lat,
    lng: place.lng,
    hidden: place.hidden,
    edited: place.edited,
    fromMap: place.sourceKey !== null,
    /** Null while it is being measured. */
    meters,
    byRoad: source === null ? null : source === 'road',
  };
}
