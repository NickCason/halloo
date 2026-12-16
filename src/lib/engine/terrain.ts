/**
 * Real ground: AWS Terrain Tiles (Mapzen "terrarium" PNG encoding) assembled into a height grid
 * around the listener. Decoding uses a pure-JS PNG decoder rather than a canvas, because a
 * browser canvas may colour-manage pixels, and a one-unit change in a pixel is a change of
 * 256 m (red) or 1 m (green) of height.
 */
import { decode } from 'fast-png';
import { Heightfield } from './heightfield';
import { TILE, lonLatToWorldPx, metresPerPixel, tilesCovering } from './geo';

export const TERRAIN_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const TERRAIN_MAX_Z = 15;

export type Fetcher = (url: string) => Promise<ArrayBuffer | null>;

export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/** Heights (m) of one 256x256 terrarium tile, row-major. */
export function decodeTerrarium(buf: ArrayBuffer | Uint8Array): Float32Array {
  const img = decode(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
  const { width, height, channels } = img;
  const data = img.data as Uint8Array | Uint16Array;
  const out = new Float32Array(width * height);
  const step = channels;
  if (img.depth !== 8) throw new Error(`unexpected PNG depth ${img.depth}`);
  if (img.palette) {
    const pal = img.palette as number[][];
    for (let i = 0; i < width * height; i++) {
      const p = pal[data[i]];
      out[i] = p[0] * 256 + p[1] + p[2] / 256 - 32768;
    }
    return out;
  }
  for (let i = 0, k = 0; i < width * height; i++, k += step) {
    out[i] = data[k] * 256 + data[k + 1] + data[k + 2] / 256 - 32768;
  }
  return out;
}

export interface GridSpec {
  lat: number;
  lon: number;
  z: number;
  /** Half-width of the square to cover, metres. */
  radius: number;
}

/** Which tiles a grid needs, and where each lands. */
export function planGrid(spec: GridSpec) {
  const mpp = metresPerPixel(spec.lat, spec.z);
  const c = lonLatToWorldPx(spec.lon, spec.lat, spec.z);
  const hp = Math.ceil(spec.radius / mpp) + 3;
  const x0 = Math.floor(c.x - hp);
  const y0 = Math.floor(c.y - hp);
  const x1 = Math.ceil(c.x + hp);
  const y1 = Math.ceil(c.y + hp);
  const tiles = tilesCovering(x0, y0, x1, y1, spec.z);
  return { mpp, cx: c.x, cy: c.y, x0, y0, nx: x1 - x0, ny: y1 - y0, tiles };
}

export async function loadTerrainGrid(spec: GridSpec, fetcher: Fetcher, template = TERRAIN_URL): Promise<Heightfield> {
  const plan = planGrid(spec);
  const hf = new Heightfield(plan.nx, plan.ny, plan.mpp, plan.cx - plan.x0 - 0.5, plan.cy - plan.y0 - 0.5);
  const missing: string[] = [];
  await Promise.all(
    plan.tiles.map(async (t) => {
      const url = tileUrl(template, t.z, t.wx, t.wy);
      const buf = await fetcher(url);
      if (!buf) {
        missing.push(url);
        return;
      }
      const h = decodeTerrarium(buf);
      const ox = t.x * TILE - plan.x0;
      const oy = t.y * TILE - plan.y0;
      for (let py = 0; py < TILE; py++) {
        const gy = oy + py;
        if (gy < 0 || gy >= plan.ny) continue;
        for (let px = 0; px < TILE; px++) {
          const gx = ox + px;
          if (gx < 0 || gx >= plan.nx) continue;
          hf.z[gy * plan.nx + gx] = h[py * TILE + px];
        }
      }
    }),
  );
  if (missing.length === plan.tiles.length) throw new Error('No terrain could be loaded for this place.');
  hf.computeGradient();
  return hf;
}

/** Resample a grid onto a finer one (bilinear), e.g. to carry buildings in a city. */
export function resample(src: Heightfield, cell: number, radius: number): Heightfield {
  const n = 2 * Math.ceil(radius / cell) + 1;
  const c = (n - 1) / 2;
  const hf = new Heightfield(n, n, cell, c, c);
  for (let j = 0; j < n; j++) {
    const north = (c - j) * cell;
    for (let i = 0; i < n; i++) {
      const east = (i - c) * cell;
      hf.z[j * n + i] = src.contains(east, north) ? src.height(east, north) : 0;
    }
  }
  return hf;
}
