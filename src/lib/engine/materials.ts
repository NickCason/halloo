/**
 * Surface materials. For each octave band (125 Hz .. 8 kHz):
 *  - absorption: fraction of incident sound energy the surface swallows;
 *  - scattering: fraction of the reflected energy thrown out diffusely (Lambert) instead of
 *    mirror-like. Large smooth faces (rock walls, facades, water) are mirror-like at low
 *    frequencies and grow rougher as the wavelength shrinks toward the size of their bumps.
 *
 * These are engineering estimates assembled from room- and outdoor-acoustics practice
 * (typical tables for stone, concrete, glass, ground and vegetation). They set the colour
 * and strength of an echo, not its timing: timing comes from geometry alone.
 */
export const BANDS = [125, 250, 500, 1000, 2000, 4000, 8000] as const;
export const NB = BANDS.length;

export const Mat = {
  Rock: 0,
  Forest: 1,
  Grass: 2,
  Snow: 3,
  Ice: 4,
  Water: 5,
  Building: 6,
  Sand: 7,
  Paved: 8,
  Mixed: 9,
  Masonry: 10,
  Unknown: 255,
} as const;
export type MatId = (typeof Mat)[keyof typeof Mat];

export interface Material {
  name: string;
  absorption: number[];
  scattering: number[];
  /**
   * Of the scattered energy, the share that leaves as a rough-mirror (microfacet) lobe rather
   * than evenly (Lambert): broken rock is made of many small faces, and a cliff that only
   * roughly faces you still throws a strong answer back.
   */
  glossy: number;
  /** RMS slope of those small faces (Beckmann roughness). */
  roughness: number;
  /**
   * Built, regular surfaces (dressed stone, facades) scatter with a definite phase: a row of
   * steps answers as a train of clicks, not as hiss. Natural ground scatters at random.
   */
  coherent?: boolean;
}

export const MATERIALS: Record<number, Material> = {
  [Mat.Rock]: {
    name: 'rock',
    absorption: [0.02, 0.02, 0.03, 0.04, 0.05, 0.05, 0.06],
    scattering: [0.1, 0.15, 0.25, 0.4, 0.55, 0.7, 0.8],
    glossy: 0.6,
    roughness: 0.45,
  },
  [Mat.Forest]: {
    name: 'forest',
    absorption: [0.1, 0.15, 0.25, 0.35, 0.45, 0.5, 0.55],
    scattering: [0.6, 0.7, 0.8, 0.9, 0.95, 0.95, 0.95],
    glossy: 0.0,
    roughness: 0.8,
  },
  [Mat.Grass]: {
    name: 'grass and soil',
    absorption: [0.15, 0.25, 0.4, 0.55, 0.6, 0.65, 0.7],
    scattering: [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85],
    glossy: 0.1,
    roughness: 0.6,
  },
  [Mat.Snow]: {
    name: 'fresh snow',
    absorption: [0.45, 0.6, 0.75, 0.85, 0.9, 0.9, 0.9],
    scattering: [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85],
    glossy: 0.05,
    roughness: 0.6,
  },
  [Mat.Ice]: {
    name: 'glacier ice',
    absorption: [0.02, 0.02, 0.02, 0.03, 0.03, 0.04, 0.05],
    scattering: [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5],
    glossy: 0.4,
    roughness: 0.3,
  },
  [Mat.Water]: {
    name: 'water',
    absorption: [0.01, 0.01, 0.01, 0.02, 0.02, 0.03, 0.03],
    scattering: [0.02, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2],
    glossy: 0.5,
    roughness: 0.2,
  },
  [Mat.Building]: {
    name: 'building facade',
    absorption: [0.03, 0.03, 0.03, 0.04, 0.05, 0.05, 0.06],
    scattering: [0.05, 0.08, 0.12, 0.18, 0.25, 0.35, 0.45],
    glossy: 0.5,
    roughness: 0.25,
    coherent: true,
  },
  [Mat.Sand]: {
    name: 'sand',
    absorption: [0.1, 0.2, 0.3, 0.45, 0.55, 0.6, 0.65],
    scattering: [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85],
    glossy: 0.1,
    roughness: 0.6,
  },
  [Mat.Paved]: {
    name: 'paving',
    absorption: [0.02, 0.03, 0.03, 0.04, 0.05, 0.05, 0.06],
    scattering: [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5],
    glossy: 0.4,
    roughness: 0.3,
  },
  [Mat.Masonry]: {
    name: 'dressed stone',
    absorption: [0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.04],
    scattering: [0.05, 0.07, 0.1, 0.15, 0.2, 0.3, 0.4],
    glossy: 0.8,
    roughness: 0.15,
    coherent: true,
  },
  [Mat.Mixed]: {
    name: 'rock and scrub',
    absorption: [0.06, 0.08, 0.14, 0.2, 0.25, 0.28, 0.3],
    scattering: [0.35, 0.42, 0.52, 0.65, 0.75, 0.82, 0.88],
    glossy: 0.35,
    roughness: 0.55,
  },
};

/** Where no land-cover is known, guess from steepness: cliffs are bare rock, gentle ground is soft. */
export function materialFromSlope(slopeTan: number): MatId {
  // tan(50 deg) = 1.19, tan(32 deg) = 0.62
  if (slopeTan > 1.19) return Mat.Rock;
  if (slopeTan > 0.62) return Mat.Mixed;
  return Mat.Grass;
}

/**
 * Flattened per-band tables for the hot loop, per material id:
 * spec = refl*(1-scat), diff = refl*scat*(1-glossy), gloss = refl*scat*glossy, and rough = m^2.
 */
export function materialTables() {
  const spec = new Float32Array(256 * NB);
  const diff = new Float32Array(256 * NB);
  const gloss = new Float32Array(256 * NB);
  const rough2 = new Float32Array(256).fill(0.25);
  const coherent = new Uint8Array(256);
  for (const [idStr, m] of Object.entries(MATERIALS)) {
    const id = Number(idStr);
    rough2[id] = m.roughness * m.roughness;
    coherent[id] = m.coherent ? 1 : 0;
    for (let b = 0; b < NB; b++) {
      const refl = 1 - m.absorption[b];
      spec[id * NB + b] = refl * (1 - m.scattering[b]);
      diff[id * NB + b] = refl * m.scattering[b] * (1 - m.glossy);
      gloss[id * NB + b] = refl * m.scattering[b] * m.glossy;
    }
  }
  return { spec, diff, gloss, rough2, coherent };
}
