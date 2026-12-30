import { Injectable } from '@nestjs/common';
import { DistanceCalculatorService } from './distance-calculator.service.js';
import type { LatLng } from './geo.js';
import { PlacesCache } from './places.cache.js';
import { PlacesRepository } from './places.repository.js';
import type { FoundPlace } from './places.service.js';

/** The name of a point that has no known place around it. */
const NOWHERE = 'Pinned location';

export type FoundPoint = Omit<FoundPlace, 'id'> & LatLng & { id: null };

/**
 * Any point on the map, for example where a customer's phone is. The distance
 * is to the point itself. The nearest place only gives it a name.
 */
@Injectable()
export class PointsService {
  constructor(
    private readonly places: PlacesRepository,
    private readonly calculator: DistanceCalculatorService,
    private readonly cache: PlacesCache,
  ) {}

  /** Null: staff have not set where deliveries start. */
  async find({ lat, lng }: LatLng): Promise<FoundPoint | null> {
    const [distance, near] = await Promise.all([
      // Kept for an hour, so checkout charges the price that was shown. A
      // guess, made while the calculator is down, is never kept.
      this.cache.remember(
        `point:${lat},${lng}`,
        () => this.calculator.measurePoint({ lat, lng }),
        (found) => found !== null && !found.guessed,
      ),
      this.places.nearest({ lat, lng }),
    ]);
    if (!distance) return null;
    const isArea = near?.kind === 'area' || near?.kind === 'town';
    return {
      id: null,
      name: near ? `Near ${near.name}` : NOWHERE,
      nameAm: null,
      kind: 'other',
      area: (isArea ? near.name : near?.area) ?? null,
      meters: distance.meters,
      source: distance.source,
      lat,
      lng,
    };
  }
}
