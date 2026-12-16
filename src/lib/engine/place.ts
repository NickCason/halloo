/**
 * Assemble everything the engine needs for one spot on Earth: a fine height grid near you
 * (with buildings, in cities), a coarse one out to the far hills, and their surfaces.
 */
import type { Level } from './echo';
import type { Heightfield } from './heightfield';
import { metresPerPixel } from './geo';
import { loadTerrainGrid, resample, type Fetcher } from './terrain';
import { applyFeatures, loadFeatures, type Features } from './vectors';
import { structureLevel, type Structure } from './structures';

export interface PlaceRequest {
  lat: number;
  lon: number;
  fetcher: Fetcher;
  /** OpenFreeMap tile URL template; null skips buildings and land cover. */
  vectorTemplate: string | null;
  terrainTemplate?: string;
  nearRadius?: number;
  farRadius?: number;
  onProgress?: (stage: string, frac: number) => void;
  /** A built wonder to set into the ground at full resolution. */
  structure?: Structure | null;
}

export interface Block {
  /** Outer ring, local metres [east, north, east, north, ...]. */
  ring: Float32Array;
  /** Ground under the block and its roof, absolute metres. */
  base: number;
  top: number;
}

export interface Place {
  levels: Level[];
  urban: boolean;
  buildingSamples: number;
  peaks: Features['peaks'];
  streets: Features['streets'];
  /** For drawing: the fine grid's heights without buildings, and the buildings as blocks. */
  groundOnly: Float32Array | null;
  blocks: Block[];
  near: Heightfield;
  far: Heightfield;
  groundZ: number;
}

export const URBAN_CELL = 2;
export const URBAN_RADIUS = 1200;

export async function buildPlace(req: PlaceRequest): Promise<Place> {
  const nearRadius = req.nearRadius ?? 1500;
  const farRadius = req.farRadius ?? 6000;
  const { lat, lon, fetcher } = req;
  let done = 0;
  const tick = (stage: string) => req.onProgress?.(stage, ++done / 4);
  const empty: Features = { buildings: [], water: [], cover: [], peaks: [], streets: [] };
  const [nearT, farT, nearF, farF] = await Promise.all([
    loadTerrainGrid({ lat, lon, z: 14, radius: nearRadius + 200 }, fetcher, req.terrainTemplate).then((v) => (tick('terrain'), v)),
    loadTerrainGrid({ lat, lon, z: 13, radius: farRadius + 300 }, fetcher, req.terrainTemplate).then((v) => (tick('terrain'), v)),
    req.vectorTemplate
      ? loadFeatures({ lat, lon, z: 14, radius: nearRadius, template: req.vectorTemplate }, fetcher)
          .catch(() => empty)
          .then((v) => (tick('map'), v))
      : Promise.resolve(empty),
    req.vectorTemplate
      ? loadFeatures({ lat, lon, z: 12, radius: farRadius, template: req.vectorTemplate }, fetcher)
          .catch(() => empty)
          .then((v) => (tick('map'), v))
      : Promise.resolve(empty),
  ]);

  // A city if there are many buildings close by.
  let nearBuildings = 0;
  for (const b of nearF.buildings) {
    const p = b.rings[0]?.[0];
    if (p && Math.hypot(p[0], p[1]) < 600 && b.height >= 6) nearBuildings++;
  }
  const urban = nearBuildings >= 25;

  applyFeatures(farT, farF, false);
  const mpp14 = metresPerPixel(lat, 14);
  const mpp13 = metresPerPixel(lat, 13);
  let levels: Level[];
  let buildingSamples = 0;
  let near = nearT;
  let groundOnly: Float32Array | null = null;
  const blocks: Block[] = [];
  if (urban) {
    const city = resample(nearT, URBAN_CELL, URBAN_RADIUS + 60);
    // fade buildings out toward the edge of the fine grid so they do not end in a false wall
    const faded = {
      ...nearF,
      buildings: nearF.buildings
        .map((b) => {
          const p = b.rings[0]?.[0] ?? [0, 0];
          const d = Math.hypot(p[0], p[1]);
          const k = d < URBAN_RADIUS * 0.8 ? 1 : d > URBAN_RADIUS * 0.84 ? 0 : (URBAN_RADIUS * 0.84 - d) / (URBAN_RADIUS * 0.04);
          return { ...b, height: b.height * k };
        })
        .filter((b) => b.height > 0),
    };
    groundOnly = new Float32Array(city.z);
    buildingSamples = applyFeatures(city, faded, true);
    near = city;
    for (const b of faded.buildings) {
      const outer = b.rings[0];
      if (!outer || outer.length < 3 || b.height - b.minHeight < 2) continue;
      let base = Infinity;
      const ring = new Float32Array(outer.length * 2);
      outer.forEach((p, k) => {
        ring[k * 2] = p[0];
        ring[k * 2 + 1] = p[1];
        if (nearT.contains(p[0], p[1])) base = Math.min(base, nearT.height(p[0], p[1]));
      });
      if (!Number.isFinite(base)) continue;
      blocks.push({ ring, base: base + b.minHeight, top: base + b.height });
    }
    levels = [
      { hf: city, maxRange: URBAN_RADIUS, step: 1 },
      { hf: farT, maxRange: farRadius, step: mpp13 / 2 },
    ];
  } else {
    applyFeatures(nearT, nearF, false);
    levels = [
      { hf: nearT, maxRange: nearRadius, step: mpp14 / 2 },
      { hf: farT, maxRange: farRadius, step: mpp13 / 2 },
    ];
  }
  if (req.structure) {
    // the wonder sits in a fine grid of its own; the ordinary ground carries on beyond it
    const fine = structureLevel(nearT, req.structure, 0.07);
    applyFeatures(nearT, nearF, false);
    levels = [
      { hf: fine.hf, maxRange: 400, step: 0.07 },
      { hf: nearT, maxRange: nearRadius, step: mpp14 / 2 },
      { hf: farT, maxRange: farRadius, step: mpp13 / 2 },
    ];
    near = fine.hf;
    groundOnly = fine.groundOnly;
    blocks.length = 0;
    blocks.push(...fine.blocks);
  }
  const peaks = [...nearF.peaks];
  for (const p of farF.peaks) if (!peaks.some((q) => q.name === p.name)) peaks.push(p);
  const streets = urban && !req.structure ? nearF.streets.filter((st) => st.line.some((p) => Math.hypot(p[0], p[1]) < URBAN_RADIUS)) : [];
  // you stand on the street, never on a roof
  const groundZ = groundOnly ? nearT.height(0, 0) : near.height(0, 0);
  return { levels, urban, buildingSamples, peaks, streets, groundOnly, blocks, near, far: farT, groundZ };
}

/** If the spot is inside a building, the nearest open ground within 80 m (local metres), else null. */
export function openGroundNear(place: Place): { east: number; north: number } | null {
  if (!place.urban) return null;
  const hf = place.near;
  const k0 = hf.index(0, 0);
  if (k0 < 0 || hf.mat[k0] !== 6) return null; // 6 = Mat.Building
  const maxR = Math.ceil(80 / hf.cell);
  for (let r = 1; r <= maxR; r++) {
    let best: { east: number; north: number; d: number } | null = null;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const east = di * hf.cell;
        const north = -dj * hf.cell;
        const k = hf.index(east, north);
        if (k < 0 || hf.mat[k] === 6) continue;
        // keep clear of walls: all four neighbours open too
        const ok = [hf.index(east + hf.cell, north), hf.index(east - hf.cell, north), hf.index(east, north + hf.cell), hf.index(east, north - hf.cell)].every((q) => q >= 0 && hf.mat[q] !== 6);
        if (!ok) continue;
        const d = Math.hypot(east, north);
        if (!best || d < best.d) best = { east, north, d };
      }
    }
    if (best) return { east: best.east, north: best.north };
  }
  return null;
}
