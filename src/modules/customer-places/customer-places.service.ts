import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Transaction } from '../../database/database.client.js';
import {
  type DestinationQuote,
  PricingService,
} from '../delivery/pricing.service.js';
import {
  CustomerPlacesRepository,
  type RecentPlaceRow,
  type SavedPlaceRow,
} from './customer-places.repository.js';
import type { SavedPlaceBody } from './dto/saved-place.body.js';

const MAX_SAVED = 10;
const MAX_RECENT = 5;

/** Saved and recent delivery places, always at today's distance and price. */
@Injectable()
export class CustomerPlacesService {
  constructor(
    private readonly places: CustomerPlacesRepository,
    private readonly pricing: PricingService,
  ) {}

  async list(customerId: string) {
    const [saved, recent] = await Promise.all([
      this.places.list(customerId),
      // Some may be saved already, and those are not shown twice.
      this.places.recent(customerId, MAX_RECENT + MAX_SAVED),
    ]);
    const known = new Set(saved.map(destinationKey));
    const fresh = recent
      .filter((row) => !known.has(destinationKey(row)))
      .slice(0, MAX_RECENT);
    const [savedQuotes, recentQuotes] = await Promise.all([
      Promise.all(saved.map((row) => this.pricing.quoteKept(row))),
      Promise.all(fresh.map((row) => this.pricing.quoteKept(row))),
    ]);
    return {
      saved: saved.map((row, index) => ({
        id: row.id,
        label: row.label,
        address: row.address,
        recipientName: row.recipientName,
        phone: row.phone,
        isDefault: row.isDefault,
        place: savedQuotes[index] ?? unpriced(row),
      })),
      recent: fresh.map((row, index) => ({
        address: row.address,
        place: recentQuotes[index] ?? unpriced(row),
      })),
      limit: MAX_SAVED,
    };
  }

  async create(customerId: string, body: SavedPlaceBody) {
    const values = await this.values(body);
    await this.places.transaction(async (tx) => {
      await this.places.lockCustomer(tx, customerId);
      const saved = await this.places.list(customerId, tx);
      if (saved.length >= MAX_SAVED) {
        throw new AppError(
          ErrorCode.CONFLICT,
          HttpStatus.CONFLICT,
          `You can save up to ${MAX_SAVED} places. Remove one first.`,
        );
      }
      const isDefault = body.isDefault || saved.length === 0;
      if (isDefault) await this.places.clearDefault(tx, customerId);
      await this.places.insert(tx, customerId, { ...values, isDefault });
    });
    return this.list(customerId);
  }

  async update(customerId: string, id: string, body: SavedPlaceBody) {
    const values = await this.values(body);
    await this.places.transaction(async (tx) => {
      const { row } = await this.lock(tx, customerId, id);
      // Another place has to be chosen to replace the default.
      const isDefault = body.isDefault || row.isDefault;
      if (isDefault) await this.places.clearDefault(tx, customerId);
      await this.places.update(tx, id, { ...values, isDefault });
    });
    return this.list(customerId);
  }

  async remove(customerId: string, id: string) {
    await this.places.transaction(async (tx) => {
      const { row, others } = await this.lock(tx, customerId, id);
      await this.places.remove(tx, id);
      const next = others[0];
      if (row.isDefault && next) {
        await this.places.update(tx, next.id, { isDefault: true });
      }
    });
    return this.list(customerId);
  }

  /** Another customer's place looks like one that does not exist. */
  private async lock(tx: Transaction, customerId: string, id: string) {
    await this.places.lockCustomer(tx, customerId);
    const saved = await this.places.list(customerId, tx);
    const row = saved.find((item) => item.id === id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That saved place was not found.',
      );
    }
    return { row, others: saved.filter((item) => item.id !== id) };
  }

  /** The name and the point come from here, never from the browser. */
  private async values(body: SavedPlaceBody) {
    const place = body.placeId
      ? await this.pricing.quote(body.placeId)
      : await this.pricing.quotePoint(body.point!);
    if (!place) {
      throw new AppError(
        ErrorCode.DELIVERY_UNAVAILABLE,
        HttpStatus.CONFLICT,
        'That place is no longer available. Choose another.',
      );
    }
    return {
      label: body.label,
      address: body.address,
      recipientName: body.recipientName,
      phone: body.phone,
      placeId: place.id,
      placeName: place.name,
      lat: place.lat,
      lng: place.lng,
    };
  }
}

type Destination = Pick<
  SavedPlaceRow & RecentPlaceRow,
  'placeId' | 'placeName' | 'lat' | 'lng' | 'address'
>;

function destinationKey(row: Destination): string {
  const where = row.placeId ?? `${row.lat},${row.lng}`;
  return `${where}|${row.address.trim().toLowerCase()}`;
}

/** Shown, but it cannot be chosen: there is no starting point to measure from. */
function unpriced(row: Destination): DestinationQuote {
  return {
    id: row.placeId,
    name: row.placeName,
    nameAm: '',
    kind: 'other',
    area: '',
    km: 0,
    estimated: true,
    deliverable: false,
    feeEtb: '0.00',
    codAllowed: false,
    estimatedDays: 0,
    lat: row.lat,
    lng: row.lng,
    pricePerKmEtb: '0.00',
  };
}
