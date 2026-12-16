import { describe, expect, it } from 'vitest';
import { airAbsorptionDbPerM, speedOfSound } from './air';
import { MATERIALS } from './materials';
import { synthesize } from './synth';
import { biquadForward, lowpass } from './dsp';
import { computeEchoes, mergeFields } from './echo';
import { Mat } from './materials';
import { stairScene, wallScene } from './testscenes';

const base = {
  listenerHeight: 1.7,
  minRange: 15,
  rays: 4096,
  heading: 0,
  tempC: 20,
  humidity: 50,
  pressureKpa: 101.325,
};

describe('air absorption (ISO 9613-1)', () => {
  // ISO 9613-1 Table 1 at 20 C / 50 % RH, and ISO 9613-2 Table 2 rows (dB/km).
  const rows: { t: number; rh: number; v: [number, number][] }[] = [
    { t: 20, rh: 50, v: [[125, 0.44], [250, 1.31], [500, 2.73], [1000, 4.66], [2000, 9.86]] },
    { t: 20, rh: 70, v: [[125, 0.3], [250, 1.1], [500, 2.8], [1000, 5.0], [2000, 9.0], [4000, 22.9], [8000, 76.6]] },
    { t: 10, rh: 70, v: [[125, 0.4], [250, 1.0], [500, 1.9], [1000, 3.7], [2000, 9.7], [4000, 32.8], [8000, 117]] },
    { t: 15, rh: 80, v: [[125, 0.3], [250, 1.1], [500, 2.4], [1000, 4.1], [2000, 8.3], [4000, 23.7], [8000, 82.8]] },
  ];
  for (const row of rows) {
    for (const [f, dbkm] of row.v) {
      it(`${f} Hz at ${row.t} C ${row.rh}% is ${dbkm} dB/km`, () => {
        const got = airAbsorptionDbPerM(f, row.t, row.rh) * 1000;
        // tables are rounded to one decimal; allow that plus 4 %
        expect(Math.abs(got - dbkm)).toBeLessThan(0.06 + 0.04 * dbkm);
      });
    }
  }
  it('speed of sound is 343.2 m/s at 20 C', () => {
    expect(speedOfSound(20)).toBeCloseTo(343.2, 0);
  });
});

describe('a wall answers like a mirror', () => {
  const d = 171.6;
  // half-metre grid so the wall really is vertical (a coarse grid would lean it back,
  // and a leaning wall sends its mirror echo over your head, as a real one would)
  const hf = wallScene({ d, height: 120, cell: 0.5, half: 300 });
  // ears 30 m up (a balcony, a boat on a cliff-lake): the wall's whole Fresnel zone is clear of the ground
  const field = computeEchoes({
    ...base,
    listenerHeight: 30,
    levels: [{ hf, maxRange: 290, step: 0.5 }],
    maxRange: 290,
    forceMaterial: Mat.Water, // nearly a perfect mirror
  });
  const t0 = (2 * d) / field.c;
  const mirrorEnergy = (f: typeof field) => {
    const b = 3;
    const dt = f.specDt[b];
    let e = 0;
    for (let i = Math.floor((t0 - 0.02) / dt); i < Math.ceil((t0 + 0.05) / dt); i++) e += 0.5 * (f.specL[b][i] + f.specR[b][i]);
    return e;
  };
  const expected = ((1 - 0.02) * (1 - 0.08) * Math.pow(10, (-airAbsorptionDbPerM(1000) * 2 * d) / 10)) / (4 * d * d);
  it('returns one dominant echo at 2d/c, from the north', () => {
    const loud = [...field.events].sort((a, b) => b.levelDb - a.levelDb)[0];
    expect(loud).toBeTruthy();
    expect(Math.abs(loud.t - t0)).toBeLessThan(0.006);
    expect(Math.abs(((loud.bearing + 180) % 360) - 180)).toBeLessThan(10);
  });
  it('the mirror energy equals the image source within 0.5 dB', () => {
    expect(Math.abs(10 * Math.log10(mirrorEnergy(field) / expected))).toBeLessThan(0.5);
  });
  it('nothing comes back from behind the wall', () => {
    const behind = field.events.filter((ev) => ev.t > (2 * (d + 30)) / field.c);
    for (const ev of behind) expect(ev.levelDb).toBeLessThan(-80);
  });
  it('with ears near the ground, half the Fresnel zone is lost below it (one bounce: about -2 dB)', () => {
    // the ground-wall corner would give it back by a second bounce, which is not modelled
    const low = computeEchoes({ ...base, levels: [{ hf, maxRange: 290, step: 0.5 }], maxRange: 290, forceMaterial: Mat.Water });
    const err = 10 * Math.log10(mirrorEnergy(low) / expected);
    expect(err).toBeLessThan(-0.5);
    expect(err).toBeGreaterThan(-4);
  });
});

describe('a narrow tall wall is quieter than an endless one at low frequency', () => {
  it('Fresnel sizing reduces the 125 Hz return of a 6 m wide pillar', () => {
    const wide = wallScene({ d: 150, height: 60, cell: 1, half: 300 });
    const narrow = wallScene({ d: 150, height: 60, cell: 1, half: 300, wallWidth: 6 });
    const run = (hf: ReturnType<typeof wallScene>) =>
      computeEchoes({ ...base, levels: [{ hf, maxRange: 290, step: 0.5 }], maxRange: 290, forceMaterial: Mat.Rock });
    const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
    const w = run(wide);
    const nr = run(narrow);
    expect(sum(nr.specL[0])).toBeLessThan(sum(w.specL[0]) * 0.5);
  });
});

describe('El Castillo-style stairs chirp downward', () => {
  // 91 steps, 0.262 m rise and tread: each riser answers a little later than the last. The
  // spacing between answers is the period of the chirp, and it grows as the steps climb.
  const d = 10;
  const ear = 1.6;
  const rise = 0.262;
  const tread = 0.262;
  const hf = stairScene({ d, steps: 91, rise, tread, width: 8.5, cell: 0.05, half: 50 });
  const field = computeEchoes({
    ...base,
    listenerHeight: ear,
    levels: [{ hf, maxRange: 48, step: 0.025 }],
    maxRange: 48,
    minRange: 5,
    rays: 8192,
    forceMaterial: Mat.Rock,
  });
  // geometry: distance to the middle of riser k
  const rk = (k: number) => Math.hypot(d + (k - 1) * tread, (k - 0.5) * rise - ear);
  const meanPeriodIn = (t0: number, t1: number) => {
    let sum = 0;
    let cnt = 0;
    for (let k = 1; k < 91; k++) {
      const tk = (2 * rk(k)) / field.c;
      if (tk >= t0 && tk < t1) {
        sum += (2 * (rk(k + 1) - rk(k))) / field.c;
        cnt++;
      }
    }
    return sum / cnt;
  };
  it('each riser answers when its distance says, and the answers spread out (the pitch falls)', () => {
    // mirror-like returns in the 1 kHz band, both ears
    const b = 3;
    const dt = field.specDt[b];
    const E = field.specL[b].map((v, i) => v + field.specR[b][i]);
    const T = field.specTL[b].map((v, i) => v + field.specTR[b][i]);
    const peaks: number[] = [];
    const tFirst = (2 * rk(1)) / field.c;
    for (let i = 1; i < E.length - 1; i++) {
      const t = (i + 0.5) * dt;
      if (t < tFirst - 0.001 || t > tFirst + 0.2) continue;
      if (E[i] > 0 && E[i] >= E[i - 1] && E[i] > E[i + 1]) peaks.push(T[i] / E[i]);
    }
    // every predicted riser arrival in the first 40 ms has a peak within 0.3 ms
    let matched = 0;
    let predicted = 0;
    for (let k = 1; k <= 91; k++) {
      const tk = (2 * rk(k)) / field.c;
      if (tk > tFirst + 0.04) break;
      predicted++;
      if (peaks.some((p) => Math.abs(p - tk) < 0.0003)) matched++;
    }
    expect(predicted).toBeGreaterThan(10);
    expect(matched / predicted).toBeGreaterThan(0.8);
    // the spacing between answers grows: early pitch above late pitch, as the geometry predicts
    const spacing = (t0: number, t1: number) => {
      const ps = peaks.filter((p) => p >= t0 && p < t1);
      const d = ps.slice(1).map((p, i) => p - ps[i]).sort((x, y) => x - y);
      return d[Math.floor(d.length / 2)];
    };
    const early = spacing(tFirst, tFirst + 0.02);
    const late = spacing(tFirst + 0.05, tFirst + 0.1);
    expect(1 / early).toBeGreaterThan((1 / late) * 1.15);
    expect(Math.abs(early / meanPeriodIn(tFirst, tFirst + 0.02) - 1)).toBeLessThan(0.15);
    expect(Math.abs(late / meanPeriodIn(tFirst + 0.05, tFirst + 0.1) - 1)).toBeLessThan(0.15);
  });
});

describe('splitting the work across threads changes nothing', () => {
  it('two halves merged equal the whole', () => {
    const hf = wallScene({ d: 120, height: 60, cell: 1, half: 200 });
    const args = { ...base, rays: 1024, levels: [{ hf, maxRange: 190, step: 1 }], maxRange: 190 };
    const whole = computeEchoes(args);
    const merged = mergeFields([computeEchoes({ ...args, rayStart: 0, rayEnd: 512 }), computeEchoes({ ...args, rayStart: 512, rayEnd: 1024 })]);
    for (let b = 0; b < whole.specL.length; b++) {
      const a = whole.specL[b].reduce((s, v) => s + v, 0);
      const m = merged.specL[b].reduce((s, v) => s + v, 0);
      expect(m).toBeCloseTo(a, 10);
    }
    expect(merged.events.map((e) => e.t)).toEqual(whole.events.map((e) => e.t));
  });
});

describe('scattering conserves energy', () => {
  it('a rough-mirror lobe over a wide wall returns about what a mirror would', () => {
    // a wide wall in front of you, all scattering glossy (rock-like roughness)
    const d = 80;
    const hf = wallScene({ d, height: 200, cell: 0.5, half: 400 });
    const f = computeEchoes({ ...base, listenerHeight: 100, levels: [{ hf, maxRange: 390, step: 0.5 }], maxRange: 390, forceMaterial: Mat.Rock });
    // total returned energy at 1 kHz (diffuse bins, which hold Lambert + glossy) vs. image source
    let e = 0;
    for (let i = 0; i < f.diffL[3].length; i++) e += 0.5 * (f.diffL[3][i] + f.diffR[3][i]);
    let s = 0;
    for (let i = 0; i < f.specL[3].length; i++) s += 0.5 * (f.specL[3][i] + f.specR[3][i]);
    // rock at 1 kHz: absorption 0.04, scattering 0.4 (60% of it glossy); mirror 0.96*0.6
    const mirror = 1 / (4 * d * d);
    expect(10 * Math.log10(s / (mirror * 0.96 * 0.6))).toBeGreaterThan(-2);
    expect(10 * Math.log10(s / (mirror * 0.96 * 0.6))).toBeLessThan(2);
    // scattered energy is of the same order as the mirror energy (Lambert returns more in total)
    expect(e).toBeGreaterThan(mirror * 0.96 * 0.4 * 0.3);
    expect(e).toBeLessThan(mirror * 0.96 * 0.4 * 3);
  });
});

describe('a rough mirror returns what a mirror would', () => {
  // all reflected energy in the rough-mirror lobe; a broad wall square to you: the lobe must
  // return, in total, the image-source energy 1/(4 d^2) (Beckmann facets conserve energy)
  const d = 60;
  const hf = wallScene({ d, height: 400, cell: 0.5, half: 420 });
  for (const roughness of [0.2, 0.45]) {
    it(`facet roughness ${roughness}`, () => {
      const f = computeEchoes({
        ...base,
        listenerHeight: 200,
        rays: 8192,
        levels: [{ hf, maxRange: 410, step: 0.5 }],
        maxRange: 410,
        forceMaterial: 0,
        testSurface: { spec: 0, diff: 0, gloss: 1, roughness },
      });
      let e = 0;
      // 125 Hz band: negligible air absorption over 120 m
      for (let i = 0; i < f.diffL[0].length; i++) e += 0.5 * (f.diffL[0][i] + f.diffR[0][i]);
      const air = Math.pow(10, (-airAbsorptionDbPerM(125) * 2 * d) / 10);
      const errDb = 10 * Math.log10(e / ((1 / (4 * d * d)) * air));
      // a finite wall (400 m tall, 800 m wide at 60 m) catches almost all of the lobe
      expect(errDb).toBeGreaterThan(-1.5);
      expect(errDb).toBeLessThan(0.5);
    });
  }
});

describe('built surfaces sum as pressure (Kirchhoff)', () => {
  // the derivative of the reflected-area-per-time, over 2 pi c, is the impulse response
  const h = (f: ReturnType<typeof computeEchoes>) => {
    const out = new Float64Array(f.kirL.length);
    for (let i = 1; i < out.length; i++) out[i] = (0.5 * (f.kirL[i] + f.kirR[i]) - 0.5 * (f.kirL[i - 1] + f.kirR[i - 1])) / (2 * Math.PI * f.c * f.kirDt);
    return out;
  };
  it('a facade answers with the image-source amplitude (within 0.5 dB)', () => {
    const d = 120;
    const hf = wallScene({ d, height: 120, cell: 0.5, half: 250 });
    const f = computeEchoes({ ...base, listenerHeight: 30, levels: [{ hf, maxRange: 240, step: 0.5 }], maxRange: 240, forceMaterial: Mat.Building });
    const hh = h(f);
    const t0 = (2 * d) / f.c;
    let area = 0;
    for (let i = Math.floor((t0 - 0.003) / f.kirDt); i < Math.ceil((t0 + 0.003) / f.kirDt); i++) area += hh[i];
    const m = MATERIALS[Mat.Building];
    const expected = Math.sqrt((1 - m.absorption[3]) * (1 - m.scattering[3])) / (2 * d);
    expect(Math.abs(20 * Math.log10(area / expected))).toBeLessThan(0.5);
  });
  it('a narrow pillar loses its bass, as Fresnel says (physical optics)', () => {
    const wide = wallScene({ d: 150, height: 60, cell: 0.5, half: 260 });
    const narrow = wallScene({ d: 150, height: 60, cell: 0.5, half: 260, wallWidth: 4 });
    const lowEnergy = (hf: ReturnType<typeof wallScene>) => {
      const f = computeEchoes({ ...base, listenerHeight: 30, levels: [{ hf, maxRange: 250, step: 0.5 }], maxRange: 250, forceMaterial: Mat.Building });
      // only the wall's answer: 15 ms either side of 2d/c (the ground has its own echoes)
      const t0 = (2 * Math.hypot(150, 0)) / f.c;
      const all = h(f);
      const a = Math.floor((t0 - 0.015) / f.kirDt);
      const x = Float32Array.from(all.subarray(a, Math.floor((t0 + 0.015) / f.kirDt)));
      biquadForward(x, lowpass(150, 24000));
      biquadForward(x, lowpass(150, 24000));
      return x.reduce((s, v) => s + v * v, 0);
    };
    expect(lowEnergy(narrow)).toBeLessThan(lowEnergy(wide) * 0.25);
  });
  it('El Castillo-style stairs in dressed stone answer as a click train whose pitch falls', () => {
    const d = 10;
    const ear = 1.6;
    const rise = 0.262;
    const tread = 0.262;
    const hf = stairScene({ d, steps: 91, rise, tread, width: 8.5, cell: 0.05, half: 50 });
    const f = computeEchoes({ ...base, listenerHeight: ear, levels: [{ hf, maxRange: 48, step: 0.05 }], maxRange: 48, minRange: 4, rays: 8192, forceMaterial: Mat.Masonry });
    const fs = 48000;
    const ir = synthesize(f, fs, 7, 0.03);
    const x = new Float32Array(ir.left.length);
    for (let i = 0; i < x.length; i++) x[i] = ir.left[i] + ir.right[i];
    const rk = (k: number) => Math.hypot(d + (k - 1) * tread, (k - 0.5) * rise - ear);
    const expPeriod = (t0: number, t1: number) => {
      const ps: number[] = [];
      for (let k = 1; k < 91; k++) {
        const tk = (2 * rk(k)) / f.c;
        if (tk >= t0 && tk < t1) ps.push((2 * (rk(k + 1) - rk(k))) / f.c);
      }
      return ps.reduce((a, b) => a + b, 0) / ps.length;
    };
    const period = (t0: number, t1: number) => {
      const a = Math.floor(t0 * fs);
      const b = Math.floor(t1 * fs);
      let best = -Infinity;
      let bestLag = 0;
      for (let lag = Math.floor(fs / 1100); lag < Math.floor(fs / 330); lag++) {
        let s = 0;
        for (let i = a; i < b - lag; i++) s += x[i] * x[i + lag];
        if (s > best) {
          best = s;
          bestLag = lag;
        }
      }
      return bestLag / fs;
    };
    const tStart = (2 * rk(1)) / f.c;
    // each riser answers first from its nearest edge, so allow a few percent against mid-riser geometry
    const early = period(tStart + 0.012, tStart + 0.037);
    const late = period(tStart + 0.09, tStart + 0.14);
    expect(Math.abs(early / expPeriod(tStart + 0.012, tStart + 0.037) - 1)).toBeLessThan(0.1);
    expect(Math.abs(late / expPeriod(tStart + 0.09, tStart + 0.14) - 1)).toBeLessThan(0.08);
    expect(late).toBeGreaterThan(early * 1.08);
  });
});
