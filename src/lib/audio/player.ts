/**
 * Sound out: one AudioContext for the page, offline rendering of a call through the echo
 * impulse response, and playback with a clock the picture can follow.
 */

let ctx: AudioContext | null = null;

export function audioContext(): AudioContext {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
  }
  return ctx;
}

/** Must be called from a user gesture on iOS before anything can sound. */
export async function unlockAudio(): Promise<AudioContext> {
  const c = audioContext();
  if (c.state !== 'running') {
    try {
      await c.resume();
    } catch {
      /* resumed later */
    }
  }
  // iOS: play one silent frame inside the gesture so the output is truly open
  const b = c.createBuffer(1, 1, c.sampleRate);
  const s = c.createBufferSource();
  s.buffer = b;
  s.connect(c.destination);
  s.start();
  return c;
}

export interface ImpulseData {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
  length: number;
}

export interface Rendered {
  buffer: AudioBuffer;
  /** Gain that was applied to the echoes relative to your call (dB). */
  boostDb: number;
}

/**
 * Your call, plus everything the land sends back.
 * echoBoostDb: how much to raise the echoes over their true level relative to the call.
 */
export async function renderPerformance(call: Float32Array, ir: ImpulseData, echoBoostDb: number, dryDb = -6, echoStart = 0.12): Promise<Rendered> {
  const sr = ir.sampleRate;
  const len = call.length + ir.length + Math.ceil(0.2 * sr);
  const OAC = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const oac = new OAC(2, len, sr);
  const callBuf = oac.createBuffer(1, call.length, sr);
  callBuf.copyToChannel(call as Float32Array<ArrayBuffer>, 0);
  // Raise only the echoes: returns inside the first 120 ms fuse with your own call and stay
  // at their true level, or the ground at your feet would drown everything.
  const boost = Math.pow(10, echoBoostDb / 20);
  const edge = Math.round(echoStart * sr);
  const fade = Math.round(0.015 * sr);
  const shaped = [new Float32Array(ir.length), new Float32Array(ir.length)];
  for (const [k, src] of [ir.left, ir.right].entries()) {
    const out = shaped[k];
    for (let i = 0; i < ir.length; i++) {
      const g = i < edge ? 1 : i < edge + fade ? 1 + (boost - 1) * ((i - edge) / fade) : boost;
      out[i] = src[i] * g;
    }
  }
  const irBuf = oac.createBuffer(2, Math.max(1, ir.length), sr);
  irBuf.copyToChannel(shaped[0] as Float32Array<ArrayBuffer>, 0);
  irBuf.copyToChannel(shaped[1] as Float32Array<ArrayBuffer>, 1);
  const src = oac.createBufferSource();
  src.buffer = callBuf;
  const conv = oac.createConvolver();
  conv.normalize = false; // the impulse response carries true levels; keep them
  conv.buffer = irBuf;
  const wet = oac.createGain();
  wet.gain.value = Math.pow(10, dryDb / 20);
  const dry = oac.createGain();
  dry.gain.value = Math.pow(10, dryDb / 20);
  src.connect(conv).connect(wet).connect(oac.destination);
  src.connect(dry).connect(oac.destination);
  src.start(0);
  const out = await oac.startRendering();
  // keep clear of clipping, never louder than the call itself
  let peak = 0;
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const d = out.getChannelData(ch);
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  }
  if (peak > 0.95) {
    const k = 0.95 / peak;
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const d = out.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] *= k;
    }
  }
  return { buffer: out, boostDb: echoBoostDb };
}

export interface Playback {
  /** AudioContext time at which the call starts. */
  startedAt: number;
  duration: number;
  /** Seconds since the call began, as heard (output latency included). */
  elapsed(): number;
  stop(): void;
  ended: Promise<void>;
}

export function play(buffer: AudioBuffer, onEnded?: () => void): Playback {
  const c = audioContext();
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.connect(c.destination);
  const startedAt = c.currentTime + 0.06;
  src.start(startedAt);
  let resolveEnded: () => void = () => {};
  const ended = new Promise<void>((r) => (resolveEnded = r));
  let stopped = false;
  src.onended = () => {
    stopped = true;
    resolveEnded();
    onEnded?.();
  };
  const latency = () => (c as AudioContext & { outputLatency?: number }).outputLatency || c.baseLatency || 0;
  return {
    startedAt,
    duration: buffer.duration,
    elapsed: () => c.currentTime - startedAt - latency(),
    stop: () => {
      if (stopped) return;
      stopped = true;
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
      resolveEnded();
    },
    ended,
  };
}
