/** Synthetic terrains with known answers, shared by the physics tests and the lab tools. */
import { Heightfield } from './heightfield';

/** Flat ground with a vertical wall (a steep ramp of the given width) at distance d to the north. */
export function wallScene(opts: { d: number; height: number; cell: number; half: number; rampCells?: number; wallWidth?: number }) {
  const { d, height, cell, half } = opts;
  const n = Math.round((2 * half) / cell) + 1;
  const ci = (n - 1) / 2;
  const hf = new Heightfield(n, n, cell, ci, ci);
  const ramp = (opts.rampCells ?? 1) * cell;
  const width = opts.wallWidth ?? Infinity;
  for (let j = 0; j < n; j++) {
    const north = (ci - j) * cell;
    for (let i = 0; i < n; i++) {
      const east = (i - ci) * cell;
      let z = 0;
      if (Math.abs(east) <= width / 2) {
        if (north >= d + ramp) z = height;
        else if (north > d) z = (height * (north - d)) / ramp;
      }
      hf.z[j * n + i] = z;
    }
  }
  hf.computeGradient();
  return hf;
}

/** A pyramid staircase rising away from you to the north, like the face of El Castillo. */
export function stairScene(opts: { d: number; steps: number; rise: number; tread: number; width: number; cell: number; half: number }) {
  const { d, steps, rise, tread, width, cell, half } = opts;
  const n = Math.round((2 * half) / cell) + 1;
  const ci = (n - 1) / 2;
  const hf = new Heightfield(n, n, cell, ci, ci);
  for (let j = 0; j < n; j++) {
    const north = (ci - j) * cell;
    for (let i = 0; i < n; i++) {
      const east = (i - ci) * cell;
      let z = 0;
      if (Math.abs(east) <= width / 2 && north >= d) {
        const k = Math.min(steps, Math.floor((north - d) / tread) + 1);
        z = k * rise;
      }
      hf.z[j * n + i] = z;
    }
  }
  hf.computeGradient();
  return hf;
}
