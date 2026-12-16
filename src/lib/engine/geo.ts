/** Web Mercator tile maths (256-pixel tiles), as used by the terrain and map tiles. */

export const TILE = 256;
const EARTH_CIRCUMFERENCE = 40075016.686; // metres at the equator (WGS84 sphere used by Web Mercator)

export function clampLat(lat: number): number {
  return Math.max(-85.0511, Math.min(85.0511, lat));
}

/** Global pixel coordinates of a lon/lat at zoom z. x grows east, y grows south. */
export function lonLatToWorldPx(lon: number, lat: number, z: number): { x: number; y: number } {
  const scale = TILE * 2 ** z;
  const x = ((lon + 180) / 360) * scale;
  const s = Math.sin((clampLat(lat) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldPxToLonLat(x: number, y: number, z: number): { lon: number; lat: number } {
  const scale = TILE * 2 ** z;
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lon, lat };
}

/** Ground metres per pixel at latitude lat, zoom z. Web Mercator is conformal, so this holds in x and y. */
export function metresPerPixel(lat: number, z: number): number {
  return (EARTH_CIRCUMFERENCE * Math.cos((clampLat(lat) * Math.PI) / 180)) / (TILE * 2 ** z);
}

/** Great-circle distance in metres (haversine, mean Earth radius). */
export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Compass bearing (degrees clockwise from north) for a local east/north vector. */
export function bearingDeg(east: number, north: number): number {
  const b = (Math.atan2(east, north) * 180) / Math.PI;
  return (b + 360) % 360;
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compassPoint(bearing: number): string {
  return POINTS[Math.round((((bearing % 360) + 360) % 360) / 22.5) % 16];
}

/** Integer tile coordinates covering a world-pixel rectangle at zoom z. */
export function tilesCovering(x0: number, y0: number, x1: number, y1: number, z: number) {
  const n = 2 ** z;
  const tx0 = Math.floor(x0 / TILE);
  const ty0 = Math.max(0, Math.floor(y0 / TILE));
  const tx1 = Math.floor((x1 - 1e-9) / TILE);
  const ty1 = Math.min(n - 1, Math.floor((y1 - 1e-9) / TILE));
  const tiles: { x: number; y: number; z: number; wx: number; wy: number }[] = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      // wrap x across the antimeridian; keep the unwrapped position for placement
      const wx = ((tx % n) + n) % n;
      tiles.push({ x: tx, y: ty, z, wx, wy: ty });
    }
  }
  return tiles;
}
