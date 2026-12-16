/// <reference lib="webworker" />
import { computeEchoes, mergeFields, type EchoField } from '../engine/echo';
import { Heightfield } from '../engine/heightfield';
import { buildPlace, openGroundNear } from '../engine/place';
import { synthesize } from '../engine/synth';
import { OFM_TILEJSON } from '../engine/vectors';
import type { FieldData, FromWorker, GridData, PlaceData, ResultData, ToWorker } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

let vectorTemplate: Promise<string | null> | null = null;
function getVectorTemplate(): Promise<string | null> {
  vectorTemplate ??= fetch(OFM_TILEJSON)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && Array.isArray(j.tiles) ? (j.tiles[0] as string) : null))
    .catch(() => null);
  return vectorTemplate;
}

async function fetcher(url: string): Promise<ArrayBuffer | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url);
      if (r.status === 404 || r.status === 204) return null;
      if (r.ok) return await r.arrayBuffer();
    } catch {
      /* retry */
    }
    await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
  }
  return null;
}

function toGrid(hf: Heightfield): GridData {
  return { nx: hf.nx, ny: hf.ny, cell: hf.cell, ci: hf.ci, cj: hf.cj, z: hf.z, mat: hf.mat };
}
function fromGrid(g: GridData): Heightfield {
  const hf = new Heightfield(g.nx, g.ny, g.cell, g.ci, g.cj, g.z);
  hf.mat = g.mat;
  hf.computeGradient();
  return hf;
}

function fieldToData(f: EchoField): FieldData {
  return { ...f, bands: undefined } as unknown as FieldData;
}

function fieldTransfers(f: FieldData): Transferable[] {
  const t: ArrayBuffer[] = [];
  for (const a of [...f.specL, ...f.specR, ...f.specTL, ...f.specTR, ...f.diffL, ...f.diffR, f.kirL, f.kirR, ...f.glow, ...f.visible]) t.push(a.buffer as ArrayBuffer);
  t.push(f.grid.evE.buffer as ArrayBuffer, f.grid.evS.buffer as ArrayBuffer, f.grid.evMax.buffer as ArrayBuffer, f.grid.evPos.buffer as ArrayBuffer, f.vista.buffer as ArrayBuffer);
  return t;
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'build') {
      const tmpl = await getVectorTemplate();
      let lat = msg.lat;
      let lon = msg.lon;
      const build = () =>
        buildPlace({
          lat,
          lon,
          fetcher,
          vectorTemplate: tmpl,
          structure: msg.structure,
          onProgress: (stage, frac) => post({ type: 'progress', id: msg.id, stage: stage === 'map' ? 'map' : 'terrain', frac }),
        });
      let place = await build();
      let moved: { metres: number } | null = null;
      const open = msg.structure ? null : openGroundNear(place);
      if (open) {
        // step out of the building onto the street (the tiles are cached, so this is quick)
        lat += open.north / 111320;
        lon += open.east / (111320 * Math.cos((msg.lat * Math.PI) / 180));
        moved = { metres: Math.hypot(open.east, open.north) };
        place = await build();
      }
      const data: PlaceData = {
        lat,
        lon,
        moved,
        urban: place.urban,
        groundZ: place.groundZ,
        levels: place.levels.map((l) => ({ grid: toGrid(l.hf), maxRange: l.maxRange, step: l.step })),
        peaks: place.peaks,
        streets: place.streets,
        groundOnly: place.groundOnly,
        blocks: place.blocks,
      };
      post({ type: 'built', id: msg.id, place: data }, data.levels.flatMap((l) => [l.grid.z.buffer as ArrayBuffer, l.grid.mat.buffer as ArrayBuffer]));
    } else if (msg.type === 'accumulate') {
      const levels = msg.place.levels.map((l) => ({ hf: fromGrid(l.grid), maxRange: l.maxRange, step: l.step }));
      const { params } = msg;
      const field = computeEchoes({
        levels,
        listenerHeight: params.listenerHeight,
        listenerZ: params.listenerZ,
        maxRange: params.maxRange,
        minRange: params.minRange,
        rays: params.rays,
        heading: params.heading,
        tempC: params.tempC,
        humidity: params.humidity,
        pressureKpa: params.pressureKpa,
        rayStart: msg.rayStart,
        rayEnd: msg.rayEnd,
        echoStart: params.echoStart,
        onProgress: (frac) => post({ type: 'progress', id: msg.id, stage: 'rays', frac }),
      });
      const data = fieldToData(field);
      post({ type: 'partial', id: msg.id, field: data }, fieldTransfers(data));
    } else if (msg.type === 'finish') {
      const t0 = performance.now();
      const merged = mergeFields(msg.parts as unknown as EchoField[], msg.echoStart);
      post({ type: 'progress', id: msg.id, stage: 'sound', frac: 0.2 });
      const ir = synthesize(merged, msg.sampleRate, msg.seed, msg.echoStart);
      // glow: log loudness to 0..255, 60 dB of range below the loudest answering patch
      const glow = merged.glow.map((g, li) => {
        const dims = msg.dims[li];
        // The ink shows WHICH ground answers, not how loud each answer arrives: weight by distance
        // squared (undoing one leg of spreading), so a great cliff far off reads as strongly as the
        // slope at your feet. Nothing inside the first echo distance is inked.
        const r0 = (merged.c * msg.echoStart) / 2 + 10;
        let mx = 0;
        for (let j = 0; j < dims.ny; j++) {
          const dn = (dims.cj - j) * dims.cell;
          for (let i = 0; i < dims.nx; i++) {
            const de = (i - dims.ci) * dims.cell;
            const d2 = de * de + dn * dn;
            const k = j * dims.nx + i;
            if (d2 < r0 * r0) {
              g[k] = 0;
              continue;
            }
            g[k] *= d2;
            if (g[k] > mx) mx = g[k];
          }
        }
        const out = new Uint8Array(g.length);
        if (mx <= 0) return out;
        const floor = mx * 1e-6;
        for (let j = 0; j < dims.ny; j++) {
          const dn = (dims.cj - j) * dims.cell;
          for (let i = 0; i < dims.nx; i++) {
            const de = (i - dims.ci) * dims.cell;
            if (de * de + dn * dn < r0 * r0) continue; // not an echo: no ink
            const k = j * dims.nx + i;
            const v = Math.min(g[k], mx);
            if (v > floor) out[k] = Math.max(1, Math.min(255, Math.round(((10 * Math.log10(v / floor)) / 60) * 255)));
          }
        }
        return out;
      });
      const AZ = merged.grid.evE.length / merged.grid.evLen;
      const azimuth = new Float32Array(AZ);
      for (let i = Math.ceil(0.35 / 0.005); i < merged.grid.evLen; i++) for (let a = 0; a < AZ; a++) azimuth[a] += merged.grid.evE[i * AZ + a];
      const peakDb = merged.events.filter((e) => e.t >= msg.echoStart).reduce((m, e) => Math.max(m, e.levelDb), -200);
      const result: ResultData = {
        c: merged.c,
        tMax: merged.tMax,
        listenerZ: merged.listenerZ,
        heading: merged.heading,
        events: merged.events,
        glow,
        visible: merged.visible,
        peakDb,
        azimuth,
        vista: merged.vista,
        stats: { ...merged.stats, synthMs: performance.now() - t0 },
        ir: { sampleRate: ir.sampleRate, left: ir.left.slice(0, ir.usefulLength), right: ir.right.slice(0, ir.usefulLength), length: ir.usefulLength },
      };
      post({ type: 'done', id: msg.id, result }, [
        ...result.glow.map((g) => g.buffer as ArrayBuffer),
        ...result.visible.map((v) => v.buffer as ArrayBuffer),
        result.ir.left.buffer as ArrayBuffer,
        result.ir.right.buffer as ArrayBuffer,
      ]);
    }
  } catch (e) {
    post({ type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) });
  }
};
