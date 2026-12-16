/**
 * Built wonders that elevation data cannot see: modelled from published dimensions and set into
 * the ground at full resolution, so that their acoustics emerge from their geometry.
 */
import { Heightfield } from './heightfield';
import { Mat } from './materials';

export interface StepPyramid {
  kind: 'stepPyramid';
  /** Centre of the pyramid relative to the spot you stand on (local metres). */
  east: number;
  north: number;
  /** Side of the square base (m). */
  base: number;
  /** Number of stepped terraces and the height to the top platform (m). */
  terraces: number;
  platformHeight: number;
  /** Side of the top platform (m). */
  top: number;
  /** The four staircases. */
  steps: number;
  rise: number;
  tread: number;
  stairWidth: number;
  /** The temple on the platform. */
  templeSide: number;
  templeHeight: number;
  /** Inclination of each terrace's face from horizontal (degrees); 90 = vertical. */
  terraceFace?: number;
}

export type Structure = StepPyramid;

/** Where each staircase begins: its flight runs from the platform edge outward (it may project
 *  beyond the terraced body, as El Castillo's do). */
function stairBase(p: StepPyramid): number {
  return p.top / 2 + p.steps * p.tread;
}

/** Height of the pyramid above its base at a local point (0 outside). */
export function pyramidHeight(p: StepPyramid, east: number, north: number): number {
  const x = east - p.east;
  const y = north - p.north;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const half = p.base / 2;
  const topHalf = p.top / 2;
  // temple
  if (ax <= p.templeSide / 2 && ay <= p.templeSide / 2) return p.platformHeight + p.templeHeight;
  // staircases, one centred on each side
  const stairHalf = p.stairWidth / 2;
  const sb = stairBase(p);
  const onNS = ax <= stairHalf && ay > topHalf && ay <= sb;
  const onEW = ay <= stairHalf && ax > topHalf && ax <= sb;
  if (onNS || onEW) {
    const fromBase = sb - (onNS ? ay : ax);
    const k = Math.min(p.steps, Math.floor(fromBase / p.tread) + 1);
    return Math.min(p.platformHeight, k * p.rise);
  }
  if (ax > half || ay > half) return 0;
  // stepped terraces: the body narrows from the base to the platform in equal steps; each
  // terrace rises on an inclined face (talud) and then runs flat to the next
  const d = Math.max(ax, ay);
  if (d <= topHalf) return p.platformHeight;
  const band = (half - topHalf) / p.terraces;
  const riseT = p.platformHeight / p.terraces;
  const faceRun = Math.min(band * 0.9, riseT / Math.tan(((p.terraceFace ?? 90) * Math.PI) / 180) + 1e-6);
  const fromEdge = half - d; // metres in from the base edge
  const t = Math.min(p.terraces - 1, Math.floor(fromEdge / band));
  const within = fromEdge - t * band;
  const lift = within >= faceRun ? 1 : within / faceRun;
  return (t + lift) * riseT;
}

/** How far the structure reaches from its centre (m). */
export function structureReach(p: StepPyramid): number {
  return Math.max(p.base / 2, stairBase(p));
}

/**
 * A fine height grid covering the structure and you (a rectangle, not a square around you),
 * with the structure set into the coarse ground, plus the structure's blocks (for drawing).
 */
export function structureLevel(ground: Heightfield, s: Structure, cell: number, margin = 14) {
  const reach = structureReach(s) + margin;
  const minE = Math.min(-margin, s.east - reach);
  const maxE = Math.max(margin, s.east + reach);
  const minN = Math.min(-margin, s.north - reach);
  const maxN = Math.max(margin, s.north + reach);
  const nx = Math.ceil((maxE - minE) / cell) + 1;
  const ny = Math.ceil((maxN - minN) / cell) + 1;
  // sample (i, j): east = (i - ci) * cell, north = (cj - j) * cell
  const ci = -minE / cell;
  const cj = maxN / cell;
  const hf = new Heightfield(nx, ny, cell, ci, cj);
  const groundOnly = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const north = (cj - j) * cell;
    for (let i = 0; i < nx; i++) {
      const east = (i - ci) * cell;
      const g = ground.contains(east, north) ? ground.height(east, north) : 0;
      const k = j * nx + i;
      groundOnly[k] = g;
      const h = pyramidHeight(s, east, north);
      hf.z[k] = g + h;
      if (h > 0) hf.mat[k] = Mat.Masonry;
    }
  }
  hf.computeGradient();
  return { hf, groundOnly, blocks: pyramidBlocks(s, ground.height(s.east, s.north)) };
}

/** The pyramid as stacked blocks: terraces, every step of the four stairs, and the temple. */
export function pyramidBlocks(p: StepPyramid, baseZ: number) {
  const blocks: { ring: Float32Array; base: number; top: number }[] = [];
  const rect = (cx: number, cy: number, hw: number, hh: number) =>
    new Float32Array([cx - hw, cy - hh, cx + hw, cy - hh, cx + hw, cy + hh, cx - hw, cy + hh]);
  const half = p.base / 2;
  const topHalf = p.top / 2;
  for (let t = 0; t < p.terraces; t++) {
    const hw = half - ((half - topHalf) * t) / p.terraces;
    blocks.push({ ring: rect(p.east, p.north, hw, hw), base: baseZ + (t / p.terraces) * p.platformHeight, top: baseZ + ((t + 1) / p.terraces) * p.platformHeight });
  }
  const hs = p.stairWidth / 2;
  const sb = stairBase(p);
  for (let k = 1; k <= p.steps; k++) {
    const z = Math.min(p.platformHeight, k * p.rise);
    const outer = sb - (k - 1) * p.tread;
    const inner = sb - k * p.tread;
    const mid = (inner + outer) / 2;
    const hl = (outer - inner) / 2;
    // north, south, east, west flights (each step a slab down to the ground)
    blocks.push({ ring: rect(p.east, p.north + mid, hs, hl), base: baseZ, top: baseZ + z });
    blocks.push({ ring: rect(p.east, p.north - mid, hs, hl), base: baseZ, top: baseZ + z });
    blocks.push({ ring: rect(p.east + mid, p.north, hl, hs), base: baseZ, top: baseZ + z });
    blocks.push({ ring: rect(p.east - mid, p.north, hl, hs), base: baseZ, top: baseZ + z });
  }
  const ts = p.templeSide / 2;
  blocks.push({ ring: rect(p.east, p.north, ts, ts), base: baseZ + p.platformHeight, top: baseZ + p.platformHeight + p.templeHeight });
  return blocks;
}
