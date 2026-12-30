import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney, toMoney } from '../../common/money/etb.js';
import type { orders } from '../../database/schema/index.js';
import type { LatLng } from '../locations/geo.js';
import { DeliveryRepository } from './delivery.repository.js';
import { type DestinationQuote, PricingService } from './pricing.service.js';

export interface DestinationInput {
  /** A collection point. */
  zoneId?: string;
  /** Where to deliver. */
  placeId?: string;
  /** Where to deliver, as an exact point. */
  point?: LatLng;
  /** Building, floor or landmark. */
  address?: string;
  /** The fee the customer saw. */
  expectedDeliveryFeeEtb?: string;
}

/** What an order keeps about where it goes. */
type OrderDestination = Pick<
  typeof orders.$inferInsert,
  | 'zoneId'
  | 'placeId'
  | 'placeName'
  | 'placeLat'
  | 'placeLng'
  | 'deliveryKm'
  | 'deliveryKmEstimated'
  | 'pricePerKmEtb'
  | 'deliveryRegion'
> & {
  deliveryZoneName: string;
  deliveryAddress: string;
  deliveryFeeEtb: string;
  fulfillmentType: 'Delivery' | 'In-store pickup';
};

export interface Destination {
  order: OrderDestination;
  codAllowed: boolean;
}

/** Where an order goes and what that costs. The customer never sets the price. */
@Injectable()
export class DestinationService {
  constructor(
    private readonly points: DeliveryRepository,
    private readonly pricing: PricingService,
  ) {}

  async resolve(input: DestinationInput): Promise<Destination> {
    if (input.placeId) {
      return this.delivery(await this.pricing.quote(input.placeId), input);
    }
    if (input.point) {
      return this.delivery(await this.pricing.quotePoint(input.point), input);
    }
    return this.collectionPoint(input.zoneId ?? '', input.address);
  }

  private async collectionPoint(
    id: string,
    address?: string,
  ): Promise<Destination> {
    const point = await this.points.findCollectionPoint(id);
    if (!point) {
      throw unavailable(
        'Collecting in person is not available there. Choose again.',
      );
    }
    return {
      order: {
        zoneId: point.id,
        deliveryZoneName: point.name,
        deliveryRegion: point.region,
        deliveryAddress: address?.trim() || point.name,
        deliveryFeeEtb: '0.00',
        fulfillmentType: 'In-store pickup',
      },
      codAllowed: point.codAllowed,
    };
  }

  private delivery(
    place: DestinationQuote | null,
    { address, expectedDeliveryFeeEtb: expected }: DestinationInput,
  ): Destination {
    const detail = address?.trim();
    if (!detail) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Enter the building, floor or a landmark.',
      );
    }
    if (!place) {
      throw unavailable('That place is no longer available. Choose another.');
    }
    if (!place.deliverable) {
      throw unavailable(
        place.id
          ? `${place.name} is too far for delivery.`
          : 'That location is too far for delivery.',
        place,
      );
    }
    if (
      expected !== undefined &&
      compareMoney(place.feeEtb, toMoney(expected)) !== 0
    ) {
      throw new AppError(
        ErrorCode.DELIVERY_FEE_CHANGED,
        HttpStatus.CONFLICT,
        `Delivery to ${place.name} now costs ${place.feeEtb} ETB. Check the total and confirm again.`,
        { delivery: place },
      );
    }
    return {
      order: {
        placeId: place.id,
        placeName: place.name,
        placeLat: place.lat,
        placeLng: place.lng,
        deliveryKm: place.km,
        deliveryKmEstimated: place.estimated,
        pricePerKmEtb: place.pricePerKmEtb,
        deliveryZoneName: partOfTown(place),
        deliveryAddress: detail,
        deliveryFeeEtb: place.feeEtb,
        fulfillmentType: 'Delivery',
      },
      codAllowed: place.codAllowed,
    };
  }
}

/** Thousands of shops and stops would make lists by place useless. */
function partOfTown(place: { name: string; kind: string; area: string }) {
  const isArea = place.kind === 'area' || place.kind === 'town';
  return isArea ? place.name : place.area || place.name;
}

function unavailable(message: string, delivery?: object) {
  return new AppError(
    ErrorCode.DELIVERY_UNAVAILABLE,
    HttpStatus.CONFLICT,
    message,
    delivery && { delivery },
  );
}
