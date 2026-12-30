import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import { type LatLng, pointsAround } from './geo.js';

/**
 * The calculator moves a point to the nearest road it knows. Farther than
 * this, that road does not lead to the place and the answer would be wrong.
 */
const MAX_TO_ROAD_METERS = 1_000;
/**
 * On a road with a barrier, two sides of the street can be 2 km apart for a
 * car. The nearest way to somewhere around the point is the fair distance.
 */
const AROUND_METERS = 150;
const BATCH = 60;
const TIMEOUT_MS = 10_000;

interface Waypoint {
  /** Metres between the point and the road. */
  distance: number;
}
interface TableAnswer {
  distances: (number | null)[][];
  sources: Waypoint[];
  destinations: Waypoint[];
}

/** Driving distances from OSRM. It throws when the calculator is not running. */
@Injectable()
export class RoadDistanceClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Metres by road to each place. Null: no known road leads there. */
  async distances(
    from: LatLng,
    to: readonly LatLng[],
    timeoutMs = TIMEOUT_MS,
  ): Promise<(number | null)[]> {
    const meters: (number | null)[] = [];
    const starts = pointsAround(from, AROUND_METERS);
    for (let first = 0; first < to.length; first += BATCH) {
      const batch = to.slice(first, first + BATCH);
      const ends = batch.map((place) => pointsAround(place, AROUND_METERS));
      const answer = await this.ask<TableAnswer>(
        `/table/v1/driving/${[...starts, ...ends.flat()].map(point).join(';')}` +
          `?sources=${indexes(0, starts.length)}` +
          `&destinations=${indexes(starts.length, ends.flat().length)}&annotations=distance`,
        timeoutMs,
      );
      const rows = answer.distances.filter((_, index) =>
        onRoad(answer.sources[index]),
      );
      if (rows.length === 0) {
        throw new Error('the starting point is not near a known road');
      }
      ends.forEach((around, index) => {
        const ways = around.flatMap((_, side) => {
          const column = index * starts.length + side;
          if (!onRoad(answer.destinations[column])) return [];
          return rows.map((row) => row[column] ?? Infinity);
        });
        const shortest = Math.min(...ways);
        meters.push(Number.isFinite(shortest) ? Math.round(shortest) : null);
      });
    }
    return meters;
  }

  async isNearRoad(place: LatLng, timeoutMs = TIMEOUT_MS): Promise<boolean> {
    const { waypoints } = await this.ask<{ waypoints: Waypoint[] }>(
      `/nearest/v1/driving/${point(place)}`,
      timeoutMs,
    );
    return onRoad(waypoints[0]);
  }

  private async ask<T>(path: string, timeoutMs: number): Promise<T> {
    const response = await fetch(`${this.env.OSRM_URL}${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`the distance calculator answered ${response.status}`);
    }
    return (await response.json()) as T;
  }
}

function onRoad(waypoint: Waypoint | undefined): boolean {
  return (waypoint?.distance ?? Infinity) <= MAX_TO_ROAD_METERS;
}

function indexes(first: number, count: number): string {
  return Array.from({ length: count }, (_, index) => first + index).join(';');
}

function point({ lat, lng }: LatLng): string {
  return `${lng.toFixed(6)},${lat.toFixed(6)}`;
}
