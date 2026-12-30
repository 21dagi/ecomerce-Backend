export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_METERS = 6_371_000;
const RADIANS = Math.PI / 180;

/** The point itself and one in each direction, `meters` away. */
export function pointsAround(center: LatLng, meters: number): LatLng[] {
  const lat = meters / EARTH_METERS / RADIANS;
  const lng = lat / Math.cos(center.lat * RADIANS);
  return [
    center,
    { lat: center.lat + lat, lng: center.lng },
    { lat: center.lat - lat, lng: center.lng },
    { lat: center.lat, lng: center.lng + lng },
    { lat: center.lat, lng: center.lng - lng },
  ];
}

/** The line on the map, in metres. Roads are longer. */
export function straightMeters(from: LatLng, to: LatLng): number {
  const dLat = (to.lat - from.lat) * RADIANS;
  const dLng = (to.lng - from.lng) * RADIANS;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(from.lat * RADIANS) *
      Math.cos(to.lat * RADIANS) *
      Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_METERS * Math.asin(Math.sqrt(h)));
}
