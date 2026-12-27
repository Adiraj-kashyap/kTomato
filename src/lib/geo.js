const EARTH_RADIUS_M = 6371008.8;
const radians = degrees => degrees * Math.PI / 180;

export function distanceM(a, b) {
  const h = Math.sin(radians(b.lat - a.lat) / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  // Rounding can push h just above 1 for opposite points, and asin would give NaN.
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}
