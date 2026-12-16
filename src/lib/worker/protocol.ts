/** Messages between the page and the engine workers. Arrays travel as transferable buffers. */
import type { EchoEvent } from '../engine/echo';

export interface GridData {
  nx: number;
  ny: number;
  cell: number;
  ci: number;
  cj: number;
  z: Float32Array;
  mat: Uint8Array;
}

export interface LevelData {
  grid: GridData;
  maxRange: number;
  step: number;
}

export interface PlaceData {
  lat: number;
  lon: number;
  urban: boolean;
  groundZ: number;
  levels: LevelData[];
  peaks: { east: number; north: number; name: string; ele: number | null }[];
  streets: { name: string; line: number[][] }[];
  /** Fine grid heights without buildings (cities only), for drawing the ground. */
  groundOnly: Float32Array | null;
  blocks: { ring: Float32Array; base: number; top: number }[];
  /** Set when the spot was inside a building and you were moved to the nearest open ground. */
  moved: { metres: number } | null;
}

export interface ListenParams {
  listenerHeight: number;
  listenerZ: number | null;
  heading: number; // radians, compass
  tempC: number;
  humidity: number;
  pressureKpa: number;
  rays: number;
  maxRange: number;
  minRange: number;
  /** Returns earlier than this (s) fuse with the call itself. */
  echoStart: number;
}

export interface FieldData {
  // everything in EchoField, flattened for transfer
  c: number;
  tMax: number;
  listenerZ: number;
  heading: number;
  specDt: number[];
  specL: Float32Array[];
  specR: Float32Array[];
  specTL: Float32Array[];
  specTR: Float32Array[];
  diffDt: number;
  diffL: Float32Array[];
  diffR: Float32Array[];
  kirDt: number;
  kirL: Float32Array;
  kirR: Float32Array;
  airA: number[];
  events: EchoEvent[];
  glow: Float32Array[];
  visible: Uint8Array[];
  grid: { evE: Float32Array; evS: Float32Array; evMax: Float32Array; evPos: Float32Array; evLen: number };
  vista: Float32Array;
  stats: { patches: number; visiblePatches: number; facingPatches: number; visibleAreaKm2: number; ms: number; maxRange: number };
}

export interface ResultData {
  c: number;
  tMax: number;
  listenerZ: number;
  heading: number;
  events: EchoEvent[];
  /** Per level, 0..255 log loudness of the answer from each grid sample; 0 = no answer. */
  glow: Uint8Array[];
  visible: Uint8Array[];
  /** Loudest echo in dB (re your call at 1 m), for normalisation and the level readout. */
  peakDb: number;
  /** Returned loudness per 10-degree bearing sector, from returns later than 0.35 s. */
  azimuth: Float32Array;
  /** Ground in sight beyond 100 m per 10-degree sector: where the view opens. */
  vista: Float32Array;
  stats: FieldData['stats'] & { synthMs: number };
  ir: { sampleRate: number; left: Float32Array; right: Float32Array; length: number };
}

export type ToWorker =
  | { type: 'build'; id: number; lat: number; lon: number; structure: import('../engine/structures').Structure | null }
  | { type: 'accumulate'; id: number; place: PlaceData; params: ListenParams; rayStart: number; rayEnd: number }
  | { type: 'finish'; id: number; parts: FieldData[]; sampleRate: number; seed: number; echoStart: number; dims: { nx: number; ny: number; ci: number; cj: number; cell: number }[] };

export type FromWorker =
  | { type: 'progress'; id: number; stage: 'map' | 'terrain' | 'rays' | 'sound'; frac: number }
  | { type: 'built'; id: number; place: PlaceData }
  | { type: 'partial'; id: number; field: FieldData }
  | { type: 'done'; id: number; result: ResultData }
  | { type: 'error'; id: number; message: string };
