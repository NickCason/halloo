/**
 * A square grid of ground heights (metres) in a local east/north frame centred near the listener.
 * Sample (i, j): i grows east, j grows south (like image rows). Local metres: east = (i - ci) * cell,
 * north = (cj - j) * cell, where (ci, cj) is the grid position of the local origin.
 */
export class Heightfield {
  readonly nx: number;
  readonly ny: number;
  readonly cell: number;
  readonly ci: number;
  readonly cj: number;
  readonly z: Float32Array;
  /** Height gradient dz/d(east), dz/d(north), filled by computeGradient(). */
  gx: Float32Array;
  gy: Float32Array;
  /** Optional surface material class per sample (see materials.ts). 255 = unknown. */
  mat: Uint8Array;

  constructor(nx: number, ny: number, cell: number, ci: number, cj: number, z?: Float32Array) {
    this.nx = nx;
    this.ny = ny;
    this.cell = cell;
    this.ci = ci;
    this.cj = cj;
    this.z = z ?? new Float32Array(nx * ny);
    this.gx = new Float32Array(nx * ny);
    this.gy = new Float32Array(nx * ny);
    this.mat = new Uint8Array(nx * ny).fill(255);
  }

  /** Half-width of the area this grid can answer for, measured from the origin (metres). */
  get reach(): number {
    const e = Math.min(this.ci, this.nx - 1 - this.ci, this.cj, this.ny - 1 - this.cj);
    return (e - 1) * this.cell;
  }

  contains(east: number, north: number): boolean {
    const fi = this.ci + east / this.cell;
    const fj = this.cj - north / this.cell;
    return fi >= 1 && fj >= 1 && fi <= this.nx - 2 && fj <= this.ny - 2;
  }

  computeGradient(): void {
    const { nx, ny, z, gx, gy } = this;
    for (let j = 0; j < ny; j++) {
      const jm = Math.max(0, j - 1);
      const jp = Math.min(ny - 1, j + 1);
      const sj = (jp - jm) * this.cell;
      for (let i = 0; i < nx; i++) {
        const im = Math.max(0, i - 1);
        const ip = Math.min(nx - 1, i + 1);
        const k = j * nx + i;
        gx[k] = ((z[j * nx + ip] - z[j * nx + im]) / ((ip - im) * this.cell)) || 0;
        // j grows south, so north-gradient is minus the row gradient
        gy[k] = -((z[jp * nx + i] - z[jm * nx + i]) / sj) || 0;
      }
    }
  }

  /** Bilinear sample of an array at local (east, north). Caller ensures contains(). */
  sample(arr: Float32Array, east: number, north: number): number {
    const fi = this.ci + east / this.cell;
    const fj = this.cj - north / this.cell;
    const i0 = fi | 0;
    const j0 = fj | 0;
    const tx = fi - i0;
    const ty = fj - j0;
    const nx = this.nx;
    const k = j0 * nx + i0;
    const a = arr[k];
    const b = arr[k + 1];
    const c = arr[k + nx];
    const d = arr[k + nx + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  }

  height(east: number, north: number): number {
    return this.sample(this.z, east, north);
  }

  /**
   * Exact gradient (d/d east, d/d north) of the bilinear surface at a point: the tilt of the
   * very surface the heights come from. Sharp features (facades, cliffs) need this; the
   * smoothed central-difference arrays gx/gy are better on gentle ground.
   */
  gradExact(east: number, north: number, out: Float64Array): void {
    const fi = this.ci + east / this.cell;
    const fj = this.cj - north / this.cell;
    const i0 = Math.min(this.nx - 2, Math.max(0, fi | 0));
    const j0 = Math.min(this.ny - 2, Math.max(0, fj | 0));
    const tx = fi - i0;
    const ty = fj - j0;
    const nx = this.nx;
    const k = j0 * nx + i0;
    const a = this.z[k];
    const b = this.z[k + 1];
    const c = this.z[k + nx];
    const d = this.z[k + nx + 1];
    out[0] = ((b - a) * (1 - ty) + (d - c) * ty) / this.cell;
    out[1] = -((c - a) * (1 - tx) + (d - b) * tx) / this.cell; // rows grow south
  }

  /** Nearest-sample index for local (east, north), or -1 outside. */
  index(east: number, north: number): number {
    const i = Math.round(this.ci + east / this.cell);
    const j = Math.round(this.cj - north / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return -1;
    return j * this.nx + i;
  }

  material(east: number, north: number): number {
    const k = this.index(east, north);
    return k < 0 ? 255 : this.mat[k];
  }
}
