/**
 * The echo engine: what comes back to you when you call out at a spot on real terrain.
 *
 * Method (first-order, monostatic: you are both the source and the listener):
 *  1. March 4096 rays out from you across the height grid. Along each ray, keep the steepest
 *     sight-line so far; ground is visible only where it rises above that horizon.
 *  2. Every visible patch of ground facing you gets the sound energy that falls on it
 *     (spherical spreading, air absorption on the way out and back, the surface's absorption).
 *  3. That energy returns two ways:
 *     - diffusely (Lambert's law), giving the rumble of rough slopes;
 *     - mirror-like (geometric optics), estimated with a Gaussian receiver of about one Fresnel
 *       radius: each patch's mirror ray is scored by how close it passes to you. Over a large flat
 *       wall this sums exactly to the image-source echo; curved and broken ground focuses or
 *       scatters it, as it should.
 *  4. Energy is binned by arrival time per octave band and per ear (interaural time and level
 *     differences from a spherical-head model), ready for synthesis (synth.ts).
 *
 * Units: every energy is relative to your own call heard 1 m from your mouth, so a mirror at
 * distance d returns 1/(2d) in amplitude, i.e. 1/(4 d^2) in energy.
 */
import type { Heightfield } from './heightfield';
import { airAbsorptionDbPerM, speedOfSound } from './air';
import { BANDS, Mat, NB, materialTables, materialFromSlope } from './materials';

export interface Level {
  hf: Heightfield;
  /** Patches whose horizontal range is below this use this level (sorted fine to coarse). */
  maxRange: number;
  /** Radial step in metres. */
  step: number;
}

export interface EchoInput {
  levels: Level[];
  /** Ear height above the ground at the spot (metres). */
  listenerHeight: number;
  /** Absolute ear height, overriding the ground (e.g. standing on a boat). */
  listenerZ?: number | null;
  maxRange: number;
  minRange: number;
  rays: number;
  /** Compass bearing you face, radians (0 = north, clockwise). Sets left and right ears. */
  heading: number;
  tempC: number;
  humidity: number;
  pressureKpa: number;
  /** Treat all ground as this material (tests). */
  forceMaterial?: number;
  /** Only march rays [rayStart, rayEnd) (to split the work across threads). */
  rayStart?: number;
  rayEnd?: number;
  /** Called every 128 rays with the fraction of this call's rays done. */
  onProgress?: (frac: number) => void;
  /** Returns earlier than this (s) fuse with the call and are not listed as echoes. */
  echoStart?: number;
  /** Replace every surface's per-band reflection split (tests). */
  testSurface?: { spec: number; diff: number; gloss: number; roughness: number };
}

export interface EchoEvent {
  /** Arrival time after your call (s). */
  t: number;
  /** One-way distance to the answering ground (m). */
  distance: number;
  /** Compass bearing to it (degrees). */
  bearing: number;
  /** Energy level relative to your call at 1 m (dB), mid band (1 kHz). */
  levelDb: number;
  /** Share of the returned energy that is mirror-like (0..1). */
  specularShare: number;
  /** Local position (m) of the strongest answering patch. */
  east: number;
  north: number;
  up: number;
}

export interface EchoField {
  c: number;
  tMax: number;
  listenerZ: number;
  heading: number;
  bands: readonly number[];
  specDt: number[];
  /** Mirror-like energy per band and ear, and energy x arrival time (for the exact mean time). */
  specL: Float32Array[];
  specR: Float32Array[];
  specTL: Float32Array[];
  specTR: Float32Array[];
  diffDt: number;
  diffL: Float32Array[];
  diffR: Float32Array[];
  /**
   * Built surfaces, summed as pressure (time-domain Kirchhoff, physical optics): reflected
   * area per time bin, weighted by cos(incidence)/r^2. Its time derivative / (2 pi c) is the
   * impulse response. Unlike energy, amplitude cancels: off-axis parts of a wall vanish and
   * a row of steps answers as a train of clicks.
   */
  kirDt: number;
  kirL: Float32Array;
  kirR: Float32Array;
  /** Air absorption per band (dB per metre), for the Kirchhoff part's synthesis. */
  airA: number[];
  events: EchoEvent[];
  /** Per level: summed 1 kHz return per grid sample (for drawing). */
  glow: Float32Array[];
  /** Per level: 1 where the ground is in your line of sight. */
  visible: Uint8Array[];
  /** Ground in sight beyond 100 m per 10-degree bearing sector (m^2): where the view opens up. */
  vista: Float32Array;
  /** Raw time x bearing grid behind `events` (kept so partial results can be merged). */
  grid: { evE: Float32Array; evS: Float32Array; evMax: Float32Array; evPos: Float32Array; evLen: number };
  stats: {
    patches: number;
    visiblePatches: number;
    facingPatches: number;
    visibleAreaKm2: number;
    ms: number;
    maxRange: number;
  };
}

const HEAD_RADIUS = 0.0875;
const EV_DT = 0.005;
const EV_AZ = 36;

/** Brown & Duda (1998) spherical-head shadow, energy gain at frequency f for angle thetaEar from the ear axis. */
export function headShadowEnergy(f: number, thetaEar: number, c: number): number {
  const w = 2 * Math.PI * f;
  const w0 = c / HEAD_RADIUS;
  const amin = 0.1;
  const thmin = (150 * Math.PI) / 180;
  const a = 1 + amin / 2 + (1 - amin / 2) * Math.cos((thetaEar / thmin) * Math.PI);
  const x = w / (2 * w0);
  return (1 + a * a * x * x) / (1 + x * x);
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function computeEchoes(inp: EchoInput): EchoField {
  const t0 = now();
  const c = speedOfSound(inp.tempC);
  const levels = inp.levels;
  const L0 = levels[0].hf;
  const groundAtYou = L0.height(0, 0);
  const zL = inp.listenerZ ?? groundAtYou + inp.listenerHeight;
  const coarse = levels[levels.length - 1];
  const maxRange = Math.min(inp.maxRange, coarse.maxRange, coarse.hf.reach);
  // Longest possible path: the farthest ground plus the biggest height difference in view.
  let zmin = Infinity;
  let zmax = -Infinity;
  for (const lv of levels) {
    const z = lv.hf.z;
    for (let i = 0; i < z.length; i++) {
      const v = z[i];
      if (v < zmin) zmin = v;
      if (v > zmax) zmax = v;
    }
  }
  const relief = Math.max(Math.abs(zmax - zL), Math.abs(zL - zmin), 10);
  const rCap = Math.sqrt(maxRange * maxRange + relief * relief);
  const tMax = (2 * rCap) / c + 0.05;

  // ---- time bins --------------------------------------------------------------------
  // High bands die in the air long before low ones: stop each band where the round trip
  // costs 140 dB, which also keeps the finest bins (8 kHz) short.
  const airA = BANDS.map((f) => airAbsorptionDbPerM(f, inp.tempC, inp.humidity, inp.pressureKpa));
  const specDt = BANDS.map((f) => 1 / (4 * f));
  const bandT = airA.map((a) => Math.min(tMax, (2 * Math.min(rCap, 70 / Math.max(a, 1e-6))) / c + 0.05));
  const specLen = specDt.map((dt, b) => Math.ceil(bandT[b] / dt) + 3);
  const specL = specLen.map((n) => new Float32Array(n));
  const specR = specLen.map((n) => new Float32Array(n));
  const specTL = specLen.map((n) => new Float32Array(n));
  const specTR = specLen.map((n) => new Float32Array(n));
  const diffDt = 0.002;
  const diffLen = Math.ceil(tMax / diffDt) + 3;
  const diffL = BANDS.map(() => new Float32Array(diffLen));
  const diffR = BANDS.map(() => new Float32Array(diffLen));
  const kirDt = 1 / 24000;
  const kirLen = Math.ceil(Math.min(tMax, 8) / kirDt) + 4;
  const kirL = new Float32Array(kirLen);
  const kirR = new Float32Array(kirLen);

  // ---- air: round-trip gain per band for each metre of one-way range ------------------
  const airN = Math.ceil(rCap) + 2;
  const airTab = new Float32Array(airN * NB);
  for (let b = 0; b < NB; b++) {
    const a = airA[b];
    for (let i = 0; i < airN; i++) airTab[i * NB + b] = Math.pow(10, (-a * 2 * i) / 10);
  }
  const lambda = BANDS.map((f) => c / f);

  // ---- ears ------------------------------------------------------------------------------
  const gainL = new Float32Array(NB * 181);
  const gainR = new Float32Array(NB * 181);
  for (let b = 0; b < NB; b++) {
    const front = headShadowEnergy(BANDS[b], Math.PI / 2, c);
    for (let d = 0; d <= 180; d++) {
      const th = (d * Math.PI) / 180;
      // d is the angle from the RIGHT ear axis; the left ear sees 180 - d
      gainR[b * 181 + d] = headShadowEnergy(BANDS[b], th, c) / front;
      gainL[b * 181 + d] = headShadowEnergy(BANDS[b], Math.PI - th, c) / front;
    }
  }
  const rightE = Math.cos(inp.heading);
  const rightN = -Math.sin(inp.heading);

  const { spec: specTab, diff: diffTab, gloss: glossTab, rough2: roughTab, coherent: coherentTab } = materialTables();
  if (inp.testSurface) {
    const t = inp.testSurface;
    for (let b = 0; b < NB; b++) {
      specTab[b] = t.spec;
      diffTab[b] = t.diff;
      glossTab[b] = t.gloss;
    }
    roughTab[0] = t.roughness * t.roughness;
  }
  // How much each band matters to the ear for a shouted call (A-weighting x a typical shout).
  const LOUD = BANDS.map((f, b) => {
    const aW = [-16.1, -8.6, -3.2, 0, 1.2, 1.0, -1.1][b];
    const shout = [0.25, 0.6, 1, 1, 0.75, 0.4, 0.15][b];
    return Math.pow(10, aW / 10) * shout;
  });

  // ---- outputs for drawing and for the list of echoes ---------------------------------
  const glow = levels.map((l) => new Float32Array(l.hf.nx * l.hf.ny));
  const visible = levels.map((l) => new Uint8Array(l.hf.nx * l.hf.ny));
  const evLen = Math.ceil(tMax / EV_DT) + 2;
  const vista = new Float32Array(EV_AZ);
  const evE = new Float32Array(evLen * EV_AZ);
  const evS = new Float32Array(evLen * EV_AZ);
  const evMax = new Float32Array(evLen * EV_AZ);
  const evPos = new Float32Array(evLen * EV_AZ * 3);

  const N = inp.rays;
  const dphi = (2 * Math.PI) / N;
  const invPi = 1 / Math.PI;
  const cosLimit = Math.SQRT1_2; // mirror rays beyond 45 deg of incidence cannot come back
  const lambda0 = lambda[0];
  const ed = new Float32Array(NB);
  const es = new Float32Array(NB);
  let patches = 0;
  let visiblePatches = 0;
  let facingPatches = 0;
  let visibleArea = 0;

  // Height and slopes at a horizontal range, blending neighbouring levels across the outer 15%
  // of each fine level so that no false step (and no false echo ring) appears at the seam.
  // out = [z, radial slope, tangential slope]. On steep cells the exact gradient of the bilinear
  // surface is used, so a facade's tilt agrees with where its pieces sit.
  const gTmp = new Float64Array(2);
  const slopes = (hf: Heightfield, e: number, n: number, de: number, dn: number, te: number, tn: number, o: Float64Array, w: number) => {
    let gxv = hf.sample(hf.gx, e, n);
    let gyv = hf.sample(hf.gy, e, n);
    if (gxv * gxv + gyv * gyv > 1) {
      hf.gradExact(e, n, gTmp);
      gxv = gTmp[0];
      gyv = gTmp[1];
    }
    o[1] += w * (gxv * de + gyv * dn);
    o[2] += w * (gxv * te + gyv * tn);
  };
  // The level for a point: the finest whose range covers it and whose grid contains it (a
  // wonder's fine grid may be a rectangle around it, not a square around you).
  const levelAt = (rho: number, e: number, n: number): number => {
    for (let li = 0; li < levels.length; li++) {
      if (rho >= levels[li].maxRange && li < levels.length - 1) continue;
      if (levels[li].hf.contains(e, n)) return li;
    }
    return -1;
  };
  const sampleAt = (rho: number, e: number, n: number, de: number, dn: number, te: number, tn: number, out: Float64Array, withSlopes = true): number => {
    const li = levelAt(rho, e, n);
    if (li < 0) return -1;
    const lv = levels[li];
    out[0] = lv.hf.height(e, n);
    out[1] = 0;
    out[2] = 0;
    if (li < levels.length - 1) {
      const blend0 = lv.maxRange * 0.85;
      const nx = levels[li + 1];
      if (rho > blend0 && nx.hf.contains(e, n)) {
        const w = (rho - blend0) / (lv.maxRange - blend0);
        out[0] = out[0] * (1 - w) + nx.hf.height(e, n) * w;
        if (withSlopes) {
          slopes(lv.hf, e, n, de, dn, te, tn, out, 1 - w);
          slopes(nx.hf, e, n, de, dn, te, tn, out, w);
        }
        return li;
      }
    }
    if (withSlopes) slopes(lv.hf, e, n, de, dn, te, tn, out, 1);
    return li;
  };
  const tmpS = new Float64Array(3);

  const jStart = inp.rayStart ?? 0;
  const jEnd = Math.min(N, inp.rayEnd ?? N);
  for (let j = jStart; j < jEnd; j++) {
    if (inp.onProgress && (j - jStart) % 128 === 127) inp.onProgress((j - jStart + 1) / (jEnd - jStart));
    const beta = (j + 0.5) * dphi;
    const de = Math.sin(beta);
    const dn = Math.cos(beta);
    const te = Math.cos(beta); // clockwise tangent
    const tn = -Math.sin(beta);
    const azBin = Math.min(EV_AZ - 1, Math.floor((beta / (2 * Math.PI)) * EV_AZ));
    // lateral component of this ray relative to the right ear axis (horizontal)
    const latH = de * rightE + dn * rightN;
    // ears: lateral angle of this bearing (elevation ignored: it only softens the effect)
    const psi = Math.asin(Math.max(-1, Math.min(1, latH)));
    const itd = (HEAD_RADIUS / c) * (psi + Math.sin(psi));
    const degR = Math.min(180, Math.max(0, Math.round((Math.acos(Math.max(-1, Math.min(1, latH))) * 180) / Math.PI)));
    const gOff = degR;
    let smax = -Infinity;
    let rhoV = 0;
    let zV = groundAtYou;
    for (;;) {
      let li = levelAt(rhoV + 1e-6, rhoV * de, rhoV * dn);
      if (li < 0) break;
      const g = levels[li].hf;
      // next vertex: one step on, or the next grid line of this level, whichever is nearer,
      // so that no segment straddles two cells of the bilinear surface
      let rhoN = rhoV + levels[li].step;
      const gi = g.ci + (rhoV * de) / g.cell;
      const gj = g.cj - (rhoV * dn) / g.cell;
      if (de > 1e-9) rhoN = Math.min(rhoN, ((Math.floor(gi + 1e-7) + 1 - g.ci) * g.cell) / de);
      else if (de < -1e-9) rhoN = Math.min(rhoN, ((Math.ceil(gi - 1e-7) - 1 - g.ci) * g.cell) / de);
      if (dn > 1e-9) rhoN = Math.min(rhoN, ((g.cj - (Math.ceil(gj - 1e-7) - 1)) * g.cell) / dn);
      else if (dn < -1e-9) rhoN = Math.min(rhoN, ((g.cj - (Math.floor(gj + 1e-7) + 1)) * g.cell) / dn);
      if (li < levels.length - 1) rhoN = Math.min(rhoN, levels[li].maxRange);
      if (rhoN <= rhoV + 1e-6) rhoN = rhoV + 1e-3;
      const step = rhoN - rhoV;
      if (rhoN > maxRange) break;
      const liN = sampleAt(rhoN, rhoN * de, rhoN * dn, de, dn, te, tn, tmpS, false);
      if (liN < 0) break;
      const zN = tmpS[0];
      const dz = zN - zV;
      // Steep segments (cliffs, facades) are split so that no piece is taller than one step:
      // the mirror point of a wall sits at YOUR height, and it must be sampled there.
      const segLen = Math.sqrt(step * step + dz * dz);
      const M = Math.max(1, Math.ceil(segLen / levels[li].step));
      const subStep = step / M;
      let segVisible = false;
      // one segment lies within one grid cell: its tilt, surface and grid sample are shared,
      // worked out once, and only if some of it is in sight
      let segReady = false;
      let li2 = -1;
      let sr = 0;
      let gt = 0;
      let cellIdx = -1;
      let nlen = 1;
      let mo = 0;
      let m2r = 0.25;
      let coh = 0;
      let cohAmp = 0; // pressure reflection of the coherent (unscattered) part, mid band
      for (let m = 0; m < M; m++) {
        const f = (m + 0.5) / M;
        const rho = rhoV + f * step;
        const z = zV + f * dz;
        patches++;
        const s = (z - zL) / rho;
        const vis = s >= smax - 1e-9;
        if (s > smax) smax = s;
        if (!vis) continue;
        visiblePatches++;
        segVisible = true;
        const dAh = rho * subStep * dphi;
        visibleArea += dAh;
        if (rho > 100) vista[azBin] += dAh;
        if (rho < inp.minRange) continue;
        if (!segReady) {
          segReady = true;
          const rhoMid = rhoV + 0.5 * step;
          const eMid = rhoMid * de;
          const nMid = rhoMid * dn;
          li2 = sampleAt(rhoMid, eMid, nMid, de, dn, te, tn, tmpS);
          sr = tmpS[1];
          gt = tmpS[2];
          const hfMid = li2 >= 0 ? levels[li2].hf : null;
          cellIdx = hfMid ? hfMid.index(eMid, nMid) : -1;
          const slopeT = Math.sqrt(sr * sr + gt * gt);
          nlen = Math.sqrt(1 + slopeT * slopeT);
          let mat = inp.forceMaterial ?? (cellIdx >= 0 && hfMid ? hfMid.mat[cellIdx] : 255);
          if (mat === 255) mat = materialFromSlope(slopeT);
          else if (inp.forceMaterial === undefined && (mat === Mat.Forest || mat === Mat.Grass || mat === Mat.Sand)) {
            // land-cover maps paint whole mountainsides; trees and turf do not hold to cliffs
            if (slopeT > 1.43) mat = Mat.Rock;
            else if (slopeT > 1.0) mat = Mat.Mixed;
          }
          mo = mat * NB;
          coh = coherentTab[mat];
          if (coh) {
            cohAmp = Math.sqrt(Math.max(0, specTab[mo + 3]));
          }
          // Elevation data smooths cliffs: a 50-degree slope in the grid is, on the ground, a
          // stack of near-vertical faces and ledges. Steep ground therefore carries rougher facets.
          const steepK = slopeT <= 0.47 ? 0 : slopeT >= 1.43 ? 1 : (slopeT - 0.47) / 0.96;
          const mSteep = 0.35 + 0.45 * steepK * steepK * (3 - 2 * steepK);
          m2r = inp.testSurface ? roughTab[0] : Math.max(roughTab[mat], mSteep * mSteep);
        }
        if (li2 < 0) continue;
        const e = rho * de;
        const n = rho * dn;
        const vz = zL - z;
        const r2 = rho * rho + vz * vz;
        const r = Math.sqrt(r2);
        // n.u * |N|; u has no tangential part because you stand at the ray's origin
        const nu = (sr * rho + vz) / r;
        if (nu <= 0) continue; // the ground faces away from you
        facingPatches++;
        const cosA = nu / nlen;
        const dS = dAh * nlen;
        const ri = Math.min(airN - 1, r | 0);
        const ao = ri * NB;

        const t = (2 * r) / c;
        const tR = t - itd * 0.5;
        const tL = t + itd * 0.5;
        if (coh && t < 8) {
          // Kirchhoff: this piece's reflected area, spread over the delays it spans
          const dr = Math.abs((rho * subStep + (z - zL) * (dz / M)) / r);
          const span = (2 * dr) / c;
          const w = (cohAmp * cosA * dS) / r2;
          const gL = Math.sqrt(gainL[3 * 181 + gOff]);
          const gR = Math.sqrt(gainR[3 * 181 + gOff]);
          addBox(kirL, kirDt, tL - span / 2, tL + span / 2, w * gL);
          addBox(kirR, kirDt, tR - span / 2, tR + span / 2, w * gR);
        }

        // scattered return: an even (Lambert) part, plus a rough-mirror lobe (Beckmann
        // microfacets, Cook-Torrance with the masking term taken as one). Over a large face the
        // lobe returns exactly the mirror's energy, just spread in time and angle.
        // Rough ground lit at a grazing angle throws its sound onward, not back: measured
        // backscatter falls well below Lambert's law there. An extra cos^2 keeps facing slopes
        // as they were and silences the ground at your feet (at 30 m it meets the call at 3 deg).
        const baseD = (cosA * cosA * cosA * cosA * dS * invPi) / (r2 * r2);
        const tan2 = (1 - cosA * cosA) / (cosA * cosA);
        const cos4 = cosA * cosA * cosA * cosA;
        const beck = Math.exp(-tan2 / m2r) / (Math.PI * m2r * cos4);
        const baseG = (beck * dS) / (4 * r2 * r2);
        for (let b = 0; b < NB; b++) ed[b] = (baseD * diffTab[mo + b] + baseG * glossTab[mo + b]) * airTab[ao + b];

        // mirror-like return, Gaussian receiver of about one Fresnel radius: each patch's mirror
        // ray is scored by how close it passes to you. Patches inside the first Fresnel zone of a
        // face arrive within half a period of each other (coherent); synth.ts decides per cluster.
        let anySpec = false;
        if (cosA > cosLimit) {
          const m2 = 4 * r2 * (1 - cosA * cosA) * cosA * cosA; // (r sin 2a)^2
          const patch = Math.max(subStep, rho * dphi);
          const rmin2 = 6.25 * patch * patch;
          if (m2 < 9 * (2 * lambda0 * r + rmin2)) {
            const baseS = (dS * cosA * invPi) / r2;
            for (let b = 0; b < NB; b++) {
              const rs2 = 2 * lambda[b] * r + rmin2;
              es[b] = ((baseS * specTab[mo + b] * Math.exp(-m2 / rs2)) / rs2) * airTab[ao + b];
            }
            anySpec = true;
          }
        }
        if (!anySpec) es.fill(0);

        // accumulate per band and ear
        let loudD = 0;
        let loudS = 0;
        for (let b = 0; b < NB; b++) {
          const vd = ed[b];
          if (vd > 0) {
            // scattered at random: hiss-like, in the energy model (built surfaces too, for their rough share)
            splat(diffL[b], tL / diffDt, vd * gainL[b * 181 + gOff]);
            splat(diffR[b], tR / diffDt, vd * gainR[b * 181 + gOff]);
            loudD += vd * LOUD[b];
          }
          const vs = es[b];
          if (vs > 0 && coh && t < 8) {
            // built surfaces: the mirror part is already in the Kirchhoff sum; count it for the picture only
            loudS += vs * LOUD[b];
          } else if (vs > 0) {
            const dt = specDt[b];
            const gl = vs * gainL[b * 181 + gOff];
            const gr = vs * gainR[b * 181 + gOff];
            const iL = (tL / dt) | 0;
            const iR = (tR / dt) | 0;
            if (iL < specL[b].length) {
              specL[b][iL] += gl;
              specTL[b][iL] += gl * tL;
            }
            if (iR < specR[b].length) {
              specR[b][iR] += gr;
              specTR[b][iR] += gr * tR;
            }
            loudS += vs * LOUD[b];
          }
        }

        const loud = loudD + loudS;
        if (cellIdx >= 0) glow[li2][cellIdx] += loud;
        if (loudD > 0) {
          const evI = Math.min(evLen - 1, Math.floor(t / EV_DT)) * EV_AZ + azBin;
          evE[evI] += loudD;
          if (loudD > evMax[evI]) {
            evMax[evI] = loudD;
            evPos[evI * 3] = e;
            evPos[evI * 3 + 1] = n;
            evPos[evI * 3 + 2] = z;
          }
        }
        if (loudS > 0) {
          const evI = Math.min(evLen - 1, Math.floor(t / EV_DT)) * EV_AZ + azBin;
          evE[evI] += loudS;
          evS[evI] += loudS;
          if (loudS > evMax[evI]) {
            evMax[evI] = loudS;
            evPos[evI * 3] = e;
            evPos[evI * 3 + 1] = n;
            evPos[evI * 3 + 2] = z;
          }
        }
      }
      if (segVisible) {
        const hfN = levels[liN].hf;
        const k = hfN.index(rhoN * de, rhoN * dn);
        if (k >= 0) visible[liN][k] = 1;
      }
      rhoV = rhoN;
      zV = zN;
    }
  }

  const events = pickEvents(evE, evS, evPos, evLen, c, inp.echoStart ?? 0.12);
  return {
    c,
    tMax,
    listenerZ: zL,
    heading: inp.heading,
    bands: BANDS,
    specDt,
    specL,
    specR,
    specTL,
    specTR,
    diffDt,
    diffL,
    diffR,
    kirDt,
    kirL,
    kirR,
    airA,
    events,
    glow,
    visible,
    grid: { evE, evS, evMax, evPos, evLen },
    vista,
    stats: {
      patches,
      visiblePatches,
      facingPatches,
      visibleAreaKm2: visibleArea / 1e6,
      ms: now() - t0,
      maxRange,
    },
  };
}

/** Spread weight w evenly over [ta, tb] (seconds) into bins of width dt. */
function addBox(arr: Float32Array, dt: number, ta: number, tb: number, w: number): void {
  const a = ta / dt;
  const b = tb / dt;
  if (b - a < 1) {
    const mid = (a + b) / 2;
    const i = Math.floor(mid);
    if (i < 0 || i + 1 >= arr.length) return;
    const f = mid - i;
    arr[i] += w * (1 - f);
    arr[i + 1] += w * f;
    return;
  }
  const per = w / (b - a);
  const i0 = Math.max(0, Math.floor(a));
  const i1 = Math.min(arr.length - 1, Math.floor(b));
  for (let i = i0; i <= i1; i++) {
    const lo = Math.max(a, i);
    const hi = Math.min(b, i + 1);
    if (hi > lo) arr[i] += per * (hi - lo);
  }
}

function splat(arr: Float32Array, pos: number, v: number): void {
  const i = pos | 0;
  if (i < 0 || i + 1 >= arr.length) return;
  const f = pos - i;
  arr[i] += v * (1 - f);
  arr[i + 1] += v * f;
}

/**
 * Turn the time x bearing grid into a short list of distinct echoes: peaks in time that stand
 * out from their neighbourhood, each tagged with the bearing and the ground that sent it back.
 */
function pickEvents(evE: Float32Array, evS: Float32Array, evPos: Float32Array, evLen: number, c: number, echoStart = 0.12): EchoEvent[] {
  const tot = new Float64Array(evLen);
  const spec = new Float64Array(evLen);
  for (let i = 0; i < evLen; i++) {
    let s = 0;
    let p = 0;
    for (let a = 0; a < EV_AZ; a++) {
      s += evE[i * EV_AZ + a];
      p += evS[i * EV_AZ + a];
    }
    tot[i] = s;
    spec[i] = p;
  }
  // light smoothing (3 bins = 15 ms) to merge one echo's spread
  const sm = new Float64Array(evLen);
  for (let i = 0; i < evLen; i++) {
    sm[i] = 0.25 * (tot[i - 1] ?? 0) + 0.5 * tot[i] + 0.25 * (tot[i + 1] ?? 0);
  }
  // returns inside the first 120 ms fuse with the call itself: they colour it, but they are not echoes
  const first = Math.ceil(echoStart / EV_DT);
  let peak = 0;
  for (let i = first; i < evLen; i++) if (sm[i] > peak) peak = sm[i];
  if (peak <= 0) return [];
  const floor = peak * 1e-5; // 50 dB below the strongest
  const W = 6; // +-30 ms neighbourhood
  const cands: { i: number; v: number }[] = [];
  const rolling: { i: number; v: number }[] = [];
  for (let i = Math.max(1, first); i < evLen - 1; i++) {
    const v = sm[i];
    if (v < floor) continue;
    let isMax = true;
    for (let k = -W; k <= W && isMax; k++) {
      if (k === 0) continue;
      const w = sm[i + k] ?? 0;
      if (w > v || (w === v && k < 0)) isMax = false;
    }
    if (!isMax) continue;
    // prominence: at least 1.5 dB above the lowest point on either side within 120 ms;
    // without it, a long rolling return would list every wobble as an echo
    let lowL = v;
    let lowR = v;
    for (let k = 1; k <= 24; k++) {
      lowL = Math.min(lowL, sm[i - k] ?? 0);
      lowR = Math.min(lowR, sm[i + k] ?? 0);
    }
    if (v < 1.41 * Math.max(lowL, lowR) && i > 24) {
      rolling.push({ i, v });
      continue;
    }
    cands.push({ i, v });
  }
  // a valley that answers with one long roll still has loudest moments: keep a few, 0.4 s apart
  if (cands.length < 4) {
    rolling.sort((a, b) => b.v - a.v);
    for (const r of rolling) {
      if (cands.length >= 6) break;
      if (cands.every((c) => Math.abs(c.i - r.i) * EV_DT > 0.4)) cands.push(r);
    }
  }
  if (cands.length === 0) {
    // one smooth answer with no distinct peaks (a staircase's chirp, a near wall): name its loudest moment
    let bi = -1;
    let bv = 0;
    for (let i = first; i < evLen; i++) {
      if (sm[i] > bv) {
        bv = sm[i];
        bi = i;
      }
    }
    if (bi >= 0) cands.push({ i: bi, v: bv });
  }
  cands.sort((a, b) => b.v - a.v);
  const out: EchoEvent[] = [];
  for (const { i } of cands.slice(0, 16)) {
    // bearing and position: the strongest cell around this time
    let best = -1;
    let bestV = 0;
    let sx = 0;
    let sy = 0;
    for (let k = -1; k <= 1; k++) {
      const ii = i + k;
      if (ii < 0 || ii >= evLen) continue;
      for (let a = 0; a < EV_AZ; a++) {
        const v = evE[ii * EV_AZ + a];
        const ang = ((a + 0.5) / EV_AZ) * 2 * Math.PI;
        sx += v * Math.sin(ang);
        sy += v * Math.cos(ang);
        if (v > bestV) {
          bestV = v;
          best = ii * EV_AZ + a;
        }
      }
    }
    if (best < 0) continue;
    const e = (tot[i - 1] ?? 0) + tot[i] + (tot[i + 1] ?? 0);
    const sp = (spec[i - 1] ?? 0) + spec[i] + (spec[i + 1] ?? 0);
    const t = (i + 0.5) * EV_DT;
    const bearing = ((Math.atan2(sx, sy) * 180) / Math.PI + 360) % 360;
    out.push({
      t,
      distance: (t * c) / 2,
      bearing,
      levelDb: 10 * Math.log10(e),
      specularShare: e > 0 ? Math.min(1, sp / e) : 0,
      east: evPos[best * 3],
      north: evPos[best * 3 + 1],
      up: evPos[best * 3 + 2],
    });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** Sum partial results (disjoint ray ranges of the same place and settings) into one field. */
export function mergeFields(parts: EchoField[], echoStart = 0.12): EchoField {
  const [first, ...rest] = parts;
  const addInto = (a: Float32Array, b: Float32Array) => {
    for (let i = 0; i < a.length; i++) a[i] += b[i];
  };
  for (const p of rest) {
    for (let b = 0; b < first.specL.length; b++) {
      addInto(first.specL[b], p.specL[b]);
      addInto(first.specR[b], p.specR[b]);
      addInto(first.specTL[b], p.specTL[b]);
      addInto(first.specTR[b], p.specTR[b]);
      addInto(first.diffL[b], p.diffL[b]);
      addInto(first.diffR[b], p.diffR[b]);
    }
    addInto(first.kirL, p.kirL);
    addInto(first.kirR, p.kirR);
    for (let l = 0; l < first.glow.length; l++) {
      addInto(first.glow[l], p.glow[l]);
      const v = first.visible[l];
      const w = p.visible[l];
      for (let i = 0; i < v.length; i++) v[i] |= w[i];
    }
    addInto(first.vista, p.vista);
    const g = first.grid;
    const h = p.grid;
    addInto(g.evE, h.evE);
    addInto(g.evS, h.evS);
    for (let i = 0; i < g.evMax.length; i++) {
      if (h.evMax[i] > g.evMax[i]) {
        g.evMax[i] = h.evMax[i];
        g.evPos[i * 3] = h.evPos[i * 3];
        g.evPos[i * 3 + 1] = h.evPos[i * 3 + 1];
        g.evPos[i * 3 + 2] = h.evPos[i * 3 + 2];
      }
    }
    first.stats.patches += p.stats.patches;
    first.stats.visiblePatches += p.stats.visiblePatches;
    first.stats.facingPatches += p.stats.facingPatches;
    first.stats.visibleAreaKm2 += p.stats.visibleAreaKm2;
    first.stats.ms = Math.max(first.stats.ms, p.stats.ms);
  }
  const g = first.grid;
  first.events = pickEvents(g.evE, g.evS, g.evPos, g.evLen, first.c, echoStart);
  return first;
}
