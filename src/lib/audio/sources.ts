/**
 * Built-in calls, synthesised on the device (no recordings to download). Sharp calls (a clap,
 * a starter pistol) show echoes most clearly; tuned calls (a whistle, an alphorn) show how the
 * land colours them.
 */
import { gaussian, highpass, lowpass, mulberry32, biquadForward } from '../engine/dsp';

export type SourceId = 'clap' | 'crack' | 'whistle' | 'alphorn' | 'bell' | 'hoo';

export interface SourceInfo {
  id: SourceId;
  label: string;
  hint: string;
}

export const SOURCES: SourceInfo[] = [
  { id: 'clap', label: 'Clap', hint: 'Sharp and short: every echo stands apart.' },
  { id: 'hoo', label: 'Halloo', hint: 'A long call, the way people shout to the hills.' },
  { id: 'whistle', label: 'Whistle', hint: 'Two-finger whistle: high, piercing, dulled by distance.' },
  { id: 'alphorn', label: 'Alphorn', hint: 'Three notes, low and round, made for valleys.' },
  { id: 'crack', label: 'Starter pistol', hint: 'The cleanest possible bang.' },
  { id: 'bell', label: 'Bell', hint: 'A struck bell, ringing on.' },
];

function env(t: number, attack: number, decay: number): number {
  return t < attack ? t / attack : Math.exp(-(t - attack) / decay);
}

export function synthSource(id: SourceId, fs: number): Float32Array {
  const rand = gaussian(mulberry32(42));
  switch (id) {
    case 'clap': {
      // a hand clap: a few micro-impacts a few ms apart, then a short bright tail
      const n = Math.round(fs * 0.25);
      const x = new Float32Array(n);
      const hits = [0, 0.0045, 0.0092, 0.0124];
      const amps = [0.55, 0.8, 1, 0.7];
      for (let h = 0; h < hits.length; h++) {
        const k0 = Math.round(hits[h] * fs);
        for (let k = k0; k < n; k++) {
          const t = (k - k0) / fs;
          x[k] += amps[h] * rand() * env(t, 0.0004, h === hits.length - 1 ? 0.03 : 0.0025);
        }
      }
      biquadForward(x, highpass(500, fs, 0.7));
      biquadForward(x, lowpass(5200, fs, 0.7));
      return normalize(x, 0.9);
    }
    case 'crack': {
      const n = Math.round(fs * 0.18);
      const x = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const t = k / fs;
        x[k] = (k === 0 ? 4 : 0) + rand() * env(t, 0.0001, 0.012);
      }
      biquadForward(x, highpass(150, fs, 0.7));
      return normalize(x, 0.95);
    }
    case 'whistle': {
      const dur = 0.95;
      const n = Math.round(fs * dur);
      const x = new Float32Array(n);
      let ph = 0;
      for (let k = 0; k < n; k++) {
        const t = k / fs;
        // up-glide, hold, falling tail: the classic "fweeeet-wheeoo"
        const f0 = t < 0.08 ? 1900 + (t / 0.08) * 1100 : t < 0.55 ? 3000 + 40 * Math.sin(2 * Math.PI * 6 * t) : 3000 - ((t - 0.55) / 0.4) * 1300;
        ph += (2 * Math.PI * f0) / fs;
        const a = t < 0.03 ? t / 0.03 : t > dur - 0.08 ? Math.max(0, (dur - t) / 0.08) : 1;
        x[k] = a * (Math.sin(ph) + 0.06 * Math.sin(2 * ph)) + 0.03 * a * rand();
      }
      return normalize(x, 0.7);
    }
    case 'alphorn': {
      // natural harmonics of an alphorn in F# (fundamental about 92.5 Hz): 6th, 8th, 10th, 8th
      const f1 = 92.5;
      const notes = [
        { h: 6, t0: 0, dur: 0.75 },
        { h: 8, t0: 0.75, dur: 0.75 },
        { h: 10, t0: 1.5, dur: 0.6 },
        { h: 8, t0: 2.1, dur: 1.3 },
      ];
      const n = Math.round(fs * 3.5);
      const x = new Float32Array(n);
      for (const note of notes) {
        const f = f1 * note.h;
        const k0 = Math.round(note.t0 * fs);
        const k1 = Math.min(n, Math.round((note.t0 + note.dur + 0.15) * fs));
        let ph = 0;
        for (let k = k0; k < k1; k++) {
          const t = (k - k0) / fs;
          const a = Math.min(1, t / 0.07) * (t > note.dur ? Math.max(0, 1 - (t - note.dur) / 0.15) : 1);
          const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5 * t) * Math.min(1, t / 0.4);
          ph += (2 * Math.PI * f * vib) / fs;
          // brass: brightness grows with loudness
          let s = 0;
          for (let m = 1; m <= 9; m++) s += (Math.pow(0.55 + 0.25 * a, m - 1) / m) * Math.sin(m * ph);
          x[k] += a * s;
        }
      }
      return normalize(x, 0.75);
    }
    case 'bell': {
      const n = Math.round(fs * 3);
      const x = new Float32Array(n);
      const partials = [
        [0.5, 0.35, 2.6],
        [1, 1, 1.6],
        [1.19, 0.55, 1.2],
        [1.5, 0.45, 0.9],
        [2, 0.4, 0.7],
        [2.51, 0.25, 0.45],
        [3.01, 0.18, 0.3],
      ];
      const f0 = 523;
      for (const [r, a, d] of partials) {
        for (let k = 0; k < n; k++) {
          const t = k / fs;
          x[k] += a * Math.exp(-t / d) * Math.sin(2 * Math.PI * f0 * r * t) * Math.min(1, t / 0.002);
        }
      }
      return normalize(x, 0.7);
    }
    case 'hoo': {
      // a long human-like "hal-LOO" call: vowel formants (a then u) on a rising-falling pitch
      const dur = 1.25;
      const n = Math.round(fs * dur);
      const x = new Float32Array(n);
      let ph = 0;
      const formA = [
        [730, 80, 1],
        [1090, 90, 0.5],
        [2440, 120, 0.25],
      ];
      const formU = [
        [300, 60, 1],
        [870, 80, 0.35],
        [2240, 120, 0.12],
      ];
      for (let k = 0; k < n; k++) {
        const t = k / fs;
        const seg = t < 0.28 ? 0 : 1; // "hal" then "loo"
        const f0 = seg === 0 ? 230 + 30 * (t / 0.28) : 300 + 25 * Math.sin(Math.min(1, (t - 0.28) / 0.9) * Math.PI) - 60 * Math.max(0, (t - 0.95) / 0.3);
        const vib = 1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, Math.max(0, t - 0.35) / 0.3);
        ph += (2 * Math.PI * f0 * vib) / fs;
        const mix = Math.min(1, Math.max(0, (t - 0.24) / 0.1));
        let s = 0;
        // additive harmonics shaped by formant envelopes (cheap formant synthesis)
        const fh = f0 * vib;
        for (let m = 1; m * fh < 5000; m++) {
          const fm = m * fh;
          let g = 0;
          for (let q = 0; q < 3; q++) {
            const fa = formA[q][0] + (formU[q][0] - formA[q][0]) * mix;
            const bw = formA[q][1] + (formU[q][1] - formA[q][1]) * mix;
            const amp = formA[q][2] + (formU[q][2] - formA[q][2]) * mix;
            g += amp / (1 + ((fm - fa) / bw) ** 2);
          }
          s += (g / m ** 0.3) * Math.sin(m * ph);
        }
        const a = (t < 0.04 ? t / 0.04 : 1) * (t > dur - 0.18 ? Math.max(0, (dur - t) / 0.18) : 1) * (seg === 0 ? 0.75 : 1);
        x[k] = a * s + 0.01 * a * rand();
      }
      return normalize(x, 0.8);
    }
  }
}

function normalize(x: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}
