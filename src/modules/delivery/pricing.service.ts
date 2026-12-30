import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { deliveryPricing } from '../../database/schema/index.js';
import { OriginService } from '../locations/origin.service.js';
import type { LatLng } from '../locations/geo.js';
import { type FoundPlace, PlacesService } from '../locations/places.service.js';
import { PointsService } from '../locations/points.service.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { type DeliveryPrices, quoteDelivery } from './delivery-fee.js';
import type {
  OriginBody,
  PreviewBody,
  PricingBody,
} from './dto/pricing.body.js';

/** Staff see what these distances cost before they save. */
const EXAMPLE_METERS = [2_000, 5_000, 8_000, 12_000, 20_000, 40_000];

@Injectable()
export class PricingService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly places: PlacesService,
    private readonly points: PointsService,
    private readonly origins: OriginService,
  ) {}

  /** What a customer may choose from, each with its price. */
  async search(query: string, page: number) {
    const [{ items, hasMore }, prices] = await Promise.all([
      this.places.search(query, page),
      this.current(),
    ]);
    return { items: items.map((place) => withQuote(place, prices)), hasMore };
  }

  /** Null: the place is gone, hidden, or not measured yet. */
  async quote(placeId: string) {
    const [place, prices] = await Promise.all([
      this.places.find(placeId),
      this.current(),
    ]);
    return place && withPoint(place, prices);
  }

  /** An exact point, like a phone's location. Null: no starting point yet. */
  async quotePoint(point: LatLng) {
    const [found, prices] = await Promise.all([
      this.points.find(point),
      this.current(),
    ]);
    return found && withPoint(found, prices);
  }

  async priceAt(point: LatLng) {
    const place = await this.quotePoint(point);
    if (!place) {
      throw new AppError(
        ErrorCode.DELIVERY_UNAVAILABLE,
        HttpStatus.CONFLICT,
        'Delivery is not available yet.',
      );
    }
    return { place };
  }

  /**
   * A destination that was used or saved before, at today's price. A place that
   * was removed since still has its point.
   */
  async quoteKept({ placeId, lat, lng }: LatLng & { placeId: string | null }) {
    const place = placeId ? await this.quote(placeId) : null;
    return place ?? this.quotePoint({ lat, lng });
  }

  async get() {
    const prices = await this.current();
    const [origin, examples] = await Promise.all([
      this.origins.status(),
      this.examples(prices),
    ]);
    return { pricing: mapPrices(prices), origin, examples };
  }

  async save(body: PricingBody, meta: StaffWriteMeta) {
    const before = await this.current();
    await this.db.transaction(async (tx) => {
      await tx
        .update(deliveryPricing)
        .set({ ...body, updatedBy: meta.staffUserId })
        .where(eq(deliveryPricing.id, before.id));
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'delivery-pricing.update',
        entity: 'delivery_pricing',
        entityId: before.id,
        before: mapPrices(before),
        after: body,
        ip: meta.ip,
      });
    });
    return this.get();
  }

  async preview({ pricing, placeIds }: PreviewBody) {
    if (placeIds.length === 0) return { items: await this.examples(pricing) };
    const found = await Promise.all(placeIds.map((id) => this.places.find(id)));
    return {
      items: found
        .filter((place) => place !== null)
        .map((place) => withQuote(place, pricing)),
    };
  }

  async changeOrigin(body: OriginBody, meta: StaffWriteMeta) {
    return { origin: await this.origins.change(body, meta) };
  }

  private async examples(prices: DeliveryPrices) {
    const places = await this.places.examples(EXAMPLE_METERS);
    return places.map((place) => withQuote(place, prices));
  }

  /** The row holds the starting prices until staff change them. */
  private async current() {
    const [row] = await this.db.select().from(deliveryPricing).limit(1);
    if (row) return row;
    await this.db.insert(deliveryPricing).values({}).onConflictDoNothing();
    const [created] = await this.db.select().from(deliveryPricing).limit(1);
    return created!;
  }
}

export type DestinationQuote = NonNullable<
  Awaited<ReturnType<PricingService['quoteKept']>>
>;

function withPoint<Id extends string | null>(
  place: Omit<FoundPlace, 'id'> & LatLng & { id: Id },
  prices: DeliveryPrices,
) {
  return {
    ...withQuote(place, prices),
    lat: place.lat,
    lng: place.lng,
    pricePerKmEtb: prices.pricePerKmEtb,
  };
}

function withQuote<Id extends string | null>(
  place: Omit<FoundPlace, 'id'> & { id: Id },
  prices: DeliveryPrices,
) {
  return {
    id: place.id,
    name: place.name,
    nameAm: place.nameAm ?? '',
    kind: place.kind,
    area: place.area ?? '',
    ...quoteDelivery(place, prices),
  };
}

function mapPrices(row: DeliveryPrices): DeliveryPrices {
  return {
    pricePerKmEtb: row.pricePerKmEtb,
    freeKm: row.freeKm,
    startingFeeEtb: row.startingFeeEtb,
    minimumFeeEtb: row.minimumFeeEtb,
    roundToEtb: row.roundToEtb,
    maxKm: row.maxKm,
    codMaxKm: row.codMaxKm,
    sameDayMaxKm: row.sameDayMaxKm,
    laterDays: row.laterDays,
    straightMarginPercent: row.straightMarginPercent,
  };
}
