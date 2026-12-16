/**
 * OpenStreetMap features from OpenFreeMap vector tiles (OpenMapTiles schema): building
 * footprints with heights, water, and land cover. Rasterised onto a height grid so that
 * facades become walls and lakes, forests and glaciers get their own acoustic surfaces.
 */
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { Heightfield } from './heightfield';
import { TILE, lonLatToWorldPx, metresPerPixel, tilesCovering } from './geo';
import { Mat } from './materials';
import { tileUrl, type Fetcher } from './terrain';

export const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
export const OFM_MAX_Z = 14;

export interface Features {
  buildings: { rings: number[][][]; height: number; minHeight: number }[];
  water: number[][][][];
  cover: { rings: number[][][]; mat: number }[];
  peaks: { east: number; north: number; name: string; ele: number | null }[];
  /** Named streets (polylines in local metres), to say whose facades answered. */
  streets: { name: string; line: number[][] }[];
  /** rings are in local metres: [east, north] */
}

const COVER: Record<string, number> = {
  wood: Mat.Forest,
  forest: Mat.Forest,
  rock: Mat.Rock,
  bare_rock: Mat.Rock,
  scree: Mat.Rock,
  cliff: Mat.Rock,
  ice: Mat.Ice,
  glacier: Mat.Ice,
  grass: Mat.Grass,
  farmland: Mat.Grass,
  meadow: Mat.Grass,
  wetland: Mat.Grass,
  sand: Mat.Sand,
  beach: Mat.Sand,
};

export interface FeatureSpec {
  lat: number;
  lon: number;
  z: number;
  radius: number;
  template: string;
}

/** Fetch and decode the vector tiles around a point; geometry is returned in local metres. */
export async function loadFeatures(spec: FeatureSpec, fetcher: Fetcher): Promise<Features> {
  const { lat, lon, z, radius, template } = spec;
  const mpp = metresPerPixel(lat, z);
  const c = lonLatToWorldPx(lon, lat, z);
  const hp = radius / mpp;
  const tiles = tilesCovering(c.x - hp, c.y - hp, c.x + hp, c.y + hp, z);
  const out: Features = { buildings: [], water: [], cover: [], peaks: [], streets: [] };
  await Promise.all(
    tiles.map(async (t) => {
      const buf = await fetcher(tileUrl(template, t.z, t.wx, t.wy));
      if (!buf) return;
      const vt = new VectorTile(new PbfReader(new Uint8Array(buf)));
      const toLocal = (extent: number) => (p: { x: number; y: number }) => {
        const wx = (t.x + p.x / extent) * TILE;
        const wy = (t.y + p.y / extent) * TILE;
        return [(wx - c.x) * mpp, -(wy - c.y) * mpp];
      };
      const b = vt.layers['building'];
      if (b) {
        const conv = toLocal(b.extent);
        for (let i = 0; i < b.length; i++) {
          const f = b.feature(i);
          if (f.type !== 3) continue;
          const props = f.properties as Record<string, unknown>;
          if (props.hide_3d === true) continue;
          const h = Number(props.render_height ?? 10);
          const mh = Number(props.render_min_height ?? 0);
          out.buildings.push({
            rings: f.loadGeometry().map((ring) => ring.map(conv)),
            height: Number.isFinite(h) ? Math.min(h, 830) : 10,
            minHeight: Number.isFinite(mh) ? mh : 0,
          });
        }
      }
      const w = vt.layers['water'];
      if (w) {
        const conv = toLocal(w.extent);
        for (let i = 0; i < w.length; i++) {
          const f = w.feature(i);
          if (f.type !== 3) continue;
          out.water.push(f.loadGeometry().map((ring) => ring.map(conv)));
        }
      }
      const lc = vt.layers['landcover'];
      if (lc) {
        const conv = toLocal(lc.extent);
        for (let i = 0; i < lc.length; i++) {
          const f = lc.feature(i);
          if (f.type !== 3) continue;
          const props = f.properties as Record<string, unknown>;
          const mat = COVER[String(props.subclass ?? '')] ?? COVER[String(props.class ?? '')];
          if (mat === undefined) continue;
          out.cover.push({ rings: f.loadGeometry().map((ring) => ring.map(conv)), mat });
        }
      }
      const tn = vt.layers['transportation_name'];
      if (tn && spec.z >= 14) {
        const conv = toLocal(tn.extent);
        for (let i = 0; i < tn.length; i++) {
          const f = tn.feature(i);
          if (f.type !== 2) continue;
          const props = f.properties as Record<string, unknown>;
          const name = String(props['name:en'] ?? props.name_en ?? props.name ?? '');
          if (!name) continue;
          for (const line of f.loadGeometry()) out.streets.push({ name, line: line.map(conv) });
        }
      }
      const pk = vt.layers['mountain_peak'];
      if (pk) {
        const conv = toLocal(pk.extent);
        for (let i = 0; i < pk.length; i++) {
          const f = pk.feature(i);
          const props = f.properties as Record<string, unknown>;
          const name = String(props['name:en'] ?? props.name_en ?? props.name ?? '');
          if (!name) continue;
          const g = f.loadGeometry()[0]?.[0];
          if (!g) continue;
          const [east, north] = conv(g);
          const ele = props.ele !== undefined ? Number(props.ele) : null;
          out.peaks.push({ east, north, name, ele: Number.isFinite(ele as number) ? (ele as number) : null });
        }
      }
    }),
  );
  return out;
}

/**
 * Even-odd scanline fill of polygons (rings in local metres) onto a grid, calling set(index)
 * for every sample whose centre is inside.
 */
export function fillRings(hf: Heightfield, rings: number[][][], set: (k: number) => void): void {
  let minN = Infinity;
  let maxN = -Infinity;
  for (const ring of rings) for (const p of ring) {
    if (p[1] < minN) minN = p[1];
    if (p[1] > maxN) maxN = p[1];
  }
  const j0 = Math.max(0, Math.ceil(hf.cj - maxN / hf.cell));
  const j1 = Math.min(hf.ny - 1, Math.floor(hf.cj - minN / hf.cell));
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    const north = (hf.cj - j) * hf.cell;
    xs.length = 0;
    for (const ring of rings) {
      for (let k = 0, m = ring.length - 1; k < ring.length; m = k++) {
        const a = ring[m];
        const b = ring[k];
        if (a[1] > north !== b[1] > north) {
          xs.push(a[0] + ((north - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil(hf.ci + xs[k] / hf.cell));
      const i1 = Math.min(hf.nx - 1, Math.floor(hf.ci + xs[k + 1] / hf.cell));
      for (let i = i0; i <= i1; i++) set(j * hf.nx + i);
    }
  }
}

/**
 * Paint materials (and, for the fine grid, building volumes) onto a height grid.
 * Returns the number of grid samples covered by buildings.
 */
export function applyFeatures(hf: Heightfield, f: Features, withBuildings: boolean): number {
  for (const c of f.cover) fillRings(hf, c.rings, (k) => (hf.mat[k] = c.mat));
  for (const w of f.water) fillRings(hf, w, (k) => (hf.mat[k] = Mat.Water));
  let covered = 0;
  if (withBuildings) {
    const bh = new Float32Array(hf.nx * hf.ny);
    for (const b of f.buildings) {
      if (b.height - b.minHeight < 2) continue;
      fillRings(hf, b.rings, (k) => {
        if (b.height > bh[k]) bh[k] = b.height;
      });
    }
    for (let k = 0; k < bh.length; k++) {
      if (bh[k] > 0) {
        hf.z[k] += bh[k];
        hf.mat[k] = Mat.Building;
        covered++;
      }
    }
    // the walls themselves sit on the boundary samples just outside the footprints
    const { nx, ny } = hf;
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        if (bh[k] > 0) continue;
        if (bh[k - 1] > 0 || bh[k + 1] > 0 || bh[k - nx] > 0 || bh[k + nx] > 0) hf.mat[k] = Mat.Building;
      }
    }
  }
  hf.computeGradient();
  return covered;
}
