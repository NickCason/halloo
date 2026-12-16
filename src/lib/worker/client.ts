/**
 * The page's handle on the engine: a small pool of workers. One fetches and assembles the
 * ground; the rays are shared out across all of them; one merges the parts and makes the sound.
 */
import type { FromWorker, ListenParams, PlaceData, ResultData, ToWorker } from './protocol';

export interface Progress {
  stage: 'map' | 'terrain' | 'rays' | 'sound';
  /** Overall fraction 0..1 for one progress bar. */
  frac: number;
}

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

type Pending = {
  resolve: (m: FromWorker) => void;
  reject: (e: Error) => void;
  onProgress?: (stage: Progress['stage'], frac: number) => void;
};

export class EnginePool {
  private workers: Worker[] = [];
  private pending = new Map<number, Pending>();
  private nextId = 1;
  readonly size: number;

  constructor(size?: number) {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    this.size = size ?? Math.max(1, Math.min(4, cores - 1));
  }

  private ensure(): Worker[] {
    if (this.workers.length) return this.workers;
    for (let i = 0; i < this.size; i++) {
      const w = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent<FromWorker>) => this.onMessage(ev.data);
      w.onerror = (ev) => {
        for (const [, p] of this.pending) p.reject(new Error(ev.message || 'The engine stopped unexpectedly.'));
        this.pending.clear();
      };
      this.workers.push(w);
    }
    return this.workers;
  }

  private onMessage(m: FromWorker) {
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') {
      p.onProgress?.(m.stage, m.frac);
      return;
    }
    this.pending.delete(m.id);
    if (m.type === 'error') p.reject(new Error(m.message));
    else p.resolve(m);
  }

  private call(w: Worker, msg: DistOmit<ToWorker, 'id'>, transfer: Transferable[] = [], onProgress?: Pending['onProgress']): Promise<FromWorker> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      w.postMessage({ ...msg, id } as ToWorker, transfer);
    });
  }

  /** Stop everything in flight (a new place was chosen). */
  cancel(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    for (const [, p] of this.pending) p.reject(new DOMException('Cancelled', 'AbortError'));
    this.pending.clear();
  }

  async build(lat: number, lon: number, onProgress?: (p: Progress) => void, structure: import('../engine/structures').Structure | null = null): Promise<PlaceData> {
    const [w] = this.ensure();
    const m = await this.call(w, { type: 'build', lat, lon, structure }, [], (stage, frac) => onProgress?.({ stage, frac: 0.3 * frac }));
    if (m.type !== 'built') throw new Error('unexpected reply');
    return m.place;
  }

  async listen(place: PlaceData, params: ListenParams, sampleRate: number, onProgress?: (p: Progress) => void): Promise<ResultData> {
    const ws = this.ensure();
    const n = ws.length;
    const fracs = new Array(n).fill(0);
    const report = () => onProgress?.({ stage: 'rays', frac: 0.3 + 0.6 * (fracs.reduce((a, b) => a + b, 0) / n) });
    const parts = await Promise.all(
      ws.map((w, i) =>
        this.call(
          w,
          {
            type: 'accumulate',
            place,
            params,
            rayStart: Math.floor((i * params.rays) / n),
            rayEnd: Math.floor(((i + 1) * params.rays) / n),
          },
          [],
          (_s, f) => {
            fracs[i] = f;
            report();
          },
        ),
      ),
    );
    const fields = parts.map((m) => {
      if (m.type !== 'partial') throw new Error('unexpected reply');
      return m.field;
    });
    onProgress?.({ stage: 'sound', frac: 0.92 });
    const transfer: Transferable[] = [];
    for (const f of fields) {
      for (const a of [...f.specL, ...f.specR, ...f.specTL, ...f.specTR, ...f.diffL, ...f.diffR, f.kirL, f.kirR, ...f.glow, ...f.visible]) transfer.push(a.buffer as ArrayBuffer);
      transfer.push(f.grid.evE.buffer as ArrayBuffer, f.grid.evS.buffer as ArrayBuffer, f.grid.evMax.buffer as ArrayBuffer, f.grid.evPos.buffer as ArrayBuffer, f.vista.buffer as ArrayBuffer);
    }
    const dims = place.levels.map((l) => ({ nx: l.grid.nx, ny: l.grid.ny, ci: l.grid.ci, cj: l.grid.cj, cell: l.grid.cell }));
    const m = await this.call(ws[0], { type: 'finish', parts: fields, sampleRate, seed: 1, echoStart: params.echoStart, dims }, transfer);
    if (m.type !== 'done') throw new Error('unexpected reply');
    onProgress?.({ stage: 'sound', frac: 1 });
    return m.result;
  }
}
