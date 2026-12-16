/**
 * Turn the engine's binned energies into a stereo impulse response.
 *
 * Mirror-like energy becomes one impulse per bin (bins are a quarter period of each band, so
 * one echo's mirror energy adds up coherently, as it does in the air) and each band is confined
 * to its octave with zero-phase Butterworth filters, run only over the short spans that hold
 * echoes. Zero phase matters: an echo must arrive when the geometry says, in every band.
 *
 * Diffuse energy becomes noise shaped in time and frequency, synthesised frame by frame in the
 * frequency domain (random phase, smooth spectral envelope across the bands, Hann overlap-add),
 * calibrated so that each band carries exactly the energy the engine computed.
 */
import { BANDS, NB } from './materials';
import type { EchoField } from './echo';
import { fft, filtfilt, highpass, lowpass, mulberry32 } from './dsp';

export interface ImpulseResponse {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
  /** Samples worth playing (the tail beyond is below the audible floor). */
  usefulLength: number;
}

/** Crossover frequencies between neighbouring octave bands. */
export const CROSSOVERS = BANDS.slice(0, -1).map((f) => f * Math.SQRT2);

/** Echoes are what arrives after this (s); earlier returns fuse with your own call. */
export const ECHO_THRESHOLD_S = 0.12;

/** Time after which nothing within `floorDb` of the strongest echo arrives. */
export function lastUsefulTime(f: EchoField, floorDb = -65, echoStart = ECHO_THRESHOLD_S): number {
  let peak = 0;
  const minI = (dt: number) => Math.floor(echoStart / dt);
  for (let b = 0; b < NB; b++) {
    for (const arr of [f.specL[b], f.specR[b]]) for (let i = minI(f.specDt[b]); i < arr.length; i++) if (arr[i] > peak) peak = arr[i];
    // diffuse bins are 2 ms wide; compare like with like per 2 ms
    for (const arr of [f.diffL[b], f.diffR[b]]) for (let i = minI(f.diffDt); i < arr.length; i++) if (arr[i] > peak) peak = arr[i];
  }
  if (peak === 0) return 0.5;
  const thr = peak * Math.pow(10, floorDb / 10);
  let last = 0;
  for (let b = 0; b < NB; b++) {
    for (const [arrs, dt] of [
      [[f.specL[b], f.specR[b]], f.specDt[b]],
      [[f.diffL[b], f.diffR[b]], f.diffDt],
    ] as const) {
      for (const arr of arrs) {
        for (let i = arr.length - 1; i >= 0; i--) {
          if (arr[i] > thr) {
            last = Math.max(last, (i + 1) * dt);
            break;
          }
        }
      }
    }
  }
  return Math.max(0.5, last);
}

function place(buf: Float64Array, pos: number, a: number): void {
  const p = Math.floor(pos);
  if (p < 0 || p + 1 >= buf.length) return;
  const fr = pos - p;
  buf[p] += a * (1 - fr);
  buf[p + 1] += a * fr;
}

const FRAME = 1024;
const HOP = 256;

export function synthesize(f: EchoField, sampleRate: number, seed = 1, echoStart = ECHO_THRESHOLD_S): ImpulseResponse {
  const tEnd = Math.min(f.tMax, lastUsefulTime(f, -65, echoStart) + 0.3);
  const n = Math.max(FRAME, Math.ceil(tEnd * sampleRate) + FRAME);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rand = mulberry32(seed);
  const nyquist = sampleRate / 2;

  // ---- mirror-like part: sparse impulses, band-filtered span by span ----------------------
  for (const [spec, specT, out] of [
    [f.specL, f.specTL, left],
    [f.specR, f.specTR, right],
  ] as const) {
    for (let b = 0; b < NB; b++) {
      if (BANDS[b] / Math.SQRT2 >= nyquist) continue;
      const arr = spec[b];
      const arrT = specT[b];
      const dt = f.specDt[b];
      const margin = Math.ceil((8 / BANDS[b]) * sampleRate);
      const gap = Math.ceil(0.05 * sampleRate);
      let i = 0;
      while (i < arr.length) {
        while (i < arr.length && arr[i] <= 0) i++;
        if (i >= arr.length) break;
        // a span: nonzero bins with gaps under 50 ms
        const startBin = i;
        let endBin = i;
        let lastNz = i;
        while (endBin < arr.length) {
          if (arr[endBin] > 0) lastNz = endBin;
          else if ((endBin - lastNz) * dt * sampleRate > gap) break;
          endBin++;
        }
        i = endBin;
        const s0 = Math.max(0, Math.floor(startBin * dt * sampleRate) - margin);
        const s1 = Math.min(n, Math.ceil((lastNz + 1) * dt * sampleRate) + margin + 2);
        if (s1 <= s0) continue;
        const buf = new Float64Array(s1 - s0);
        // Split the span into clusters at valleys. A cluster no wider than one period of the
        // band is one coherent arrival (an echo off a face): one impulse at its mean time.
        // A wider cluster is a smear (an oblique or broken face): its bins add incoherently.
        const period = 1 / BANDS[b];
        let k = startBin;
        while (k <= lastNz) {
          while (k <= lastNz && arr[k] <= 0) k++;
          if (k > lastNz) break;
          const c0 = k;
          let peakE = arr[k];
          k++;
          while (k <= lastNz && arr[k] > 0) {
            const v = arr[k];
            if (v > peakE) peakE = v;
            // a valley: dropped below a quarter of the peak and rising again
            if (arr[k - 1] < 0.25 * peakE && v > arr[k - 1]) break;
            k++;
          }
          const c1 = k - 1;
          let Es = 0;
          let Ts = 0;
          for (let q = c0; q <= c1; q++) {
            Es += arr[q];
            Ts += arrT[q];
          }
          if (Es <= 0) continue;
          const width = (c1 - c0 + 1) * dt;
          if (width <= period) {
            place(buf, (Ts / Es) * sampleRate - s0, Math.sqrt(Es));
          } else {
            for (let q = c0; q <= c1; q++) {
              const E = arr[q];
              if (E <= 0) continue;
              place(buf, (arrT[q] / E) * sampleRate - s0, Math.sqrt(E) * (rand() < 0.5 ? -1 : 1));
            }
          }
        }
        if (b > 0) filtfilt(buf, highpass(CROSSOVERS[b - 1], sampleRate));
        if (b < NB - 1 && CROSSOVERS[b] < nyquist * 0.98) filtfilt(buf, lowpass(CROSSOVERS[b], sampleRate));
        for (let k = 0; k < buf.length; k++) out[s0 + k] += buf[k];
      }
    }
  }

  // ---- built surfaces: the Kirchhoff pressure sum ------------------------------------------
  // h = (1 / 2 pi c) d/dt (reflected area per time); each band then loses what the air takes
  // over its round trip, which grows with arrival time.
  for (const [kir, out] of [
    [f.kirL, left],
    [f.kirR, right],
  ] as const) {
    let first = -1;
    let last = -1;
    for (let i = 0; i < kir.length; i++) {
      if (kir[i] !== 0) {
        if (first < 0) first = i;
        last = i;
      }
    }
    if (first < 0) continue;
    const kdt = f.kirDt;
    const s0 = Math.max(0, Math.floor((first - 2) * kdt * sampleRate) - Math.ceil(0.02 * sampleRate));
    const s1 = Math.min(n, Math.ceil((last + 2) * kdt * sampleRate) + Math.ceil(0.03 * sampleRate));
    if (s1 <= s0) continue;
    const base = new Float64Array(s1 - s0);
    const k = 1 / (2 * Math.PI * f.c * kdt);
    for (let i = Math.max(1, first); i <= last + 1 && i < kir.length; i++) {
      const hval = (kir[i] - kir[i - 1]) * k;
      if (hval !== 0) place(base, i * kdt * sampleRate - s0, hval);
    }
    const tmp = new Float64Array(base.length);
    for (let b = 0; b < NB; b++) {
      if (BANDS[b] / Math.SQRT2 >= nyquist) continue;
      tmp.set(base);
      if (b > 0) filtfilt(tmp, highpass(CROSSOVERS[b - 1], sampleRate));
      if (b < NB - 1 && CROSSOVERS[b] < nyquist * 0.98) filtfilt(tmp, lowpass(CROSSOVERS[b], sampleRate));
      const a = f.airA[b];
      for (let q = 0; q < tmp.length; q++) {
        const tau = (s0 + q) / sampleRate;
        out[s0 + q] += tmp[q] * Math.pow(10, (-a * f.c * tau) / 20);
      }
    }
  }

  // ---- diffuse part: frequency-domain noise with a smooth spectral envelope ----------------
  const win = new Float64Array(FRAME);
  for (let k = 0; k < FRAME; k++) win[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / FRAME);
  // for each FFT bin: which two bands to interpolate between (in log frequency), and how much
  const half = FRAME / 2;
  const b0 = new Int8Array(half);
  const w1 = new Float64Array(half);
  const taper = new Float64Array(half);
  for (let k = 1; k < half; k++) {
    const fk = (k * sampleRate) / FRAME;
    const x = Math.log2(fk / BANDS[0]);
    const lo = Math.max(0, Math.min(NB - 2, Math.floor(x)));
    b0[k] = lo;
    w1[k] = Math.max(0, Math.min(1, x - lo));
    // fade out below 45 Hz and above 14 kHz, where no band reaches
    taper[k] = fk < 45 ? (fk / 45) ** 2 : fk > 14000 ? Math.max(0, 1 - (fk - 14000) / 4000) : 1;
  }
  const calib = (2 * FRAME) / (3 * sampleRate * f.diffDt);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const Db = new Float64Array(NB);
  const nFrames = Math.ceil(n / HOP) + 2;
  for (const [diff, out] of [
    [f.diffL, left],
    [f.diffR, right],
  ] as const) {
    for (let m = 0; m < nFrames; m++) {
      const centre = m * HOP; // sample index of the frame centre
      const pos = centre / sampleRate / f.diffDt - 0.5;
      const pi = Math.floor(pos);
      const pf = pos - pi;
      let any = false;
      for (let b = 0; b < NB; b++) {
        const a = diff[b][pi] ?? 0;
        const c = diff[b][pi + 1] ?? 0;
        Db[b] = a + (c - a) * pf;
        if (Db[b] > 0) any = true;
      }
      if (!any) continue;
      re.fill(0);
      im.fill(0);
      for (let k = 1; k < half; k++) {
        const lo = b0[k];
        const D = (Db[lo] * (1 - w1[k]) + Db[lo + 1] * w1[k]) * taper[k];
        if (D <= 0) continue;
        const A = Math.sqrt(D * calib);
        const ph = 2 * Math.PI * rand();
        const cr = A * Math.cos(ph);
        const ci = A * Math.sin(ph);
        re[k] = cr;
        im[k] = ci;
        re[FRAME - k] = cr;
        im[FRAME - k] = -ci;
      }
      fft(re, im, true);
      const s0 = centre - half;
      for (let k = 0; k < FRAME; k++) {
        const idx = s0 + k;
        if (idx < 0 || idx >= n) continue;
        out[idx] += win[k] * re[k];
      }
    }
  }

  // trim to what is worth playing
  let peak = 0;
  const e0 = Math.floor(echoStart * sampleRate);
  for (let i = e0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const thr = peak * 5.6e-4; // -65 dB of the strongest echo
  let useful = n;
  for (let i = n - 1; i >= 0; i--) {
    if (Math.abs(left[i]) > thr || Math.abs(right[i]) > thr) {
      useful = Math.min(n, i + Math.ceil(0.05 * sampleRate));
      break;
    }
  }
  return { sampleRate, left, right, usefulLength: useful };
}
