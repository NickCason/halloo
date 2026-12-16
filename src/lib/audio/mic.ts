/**
 * Your own voice: record a call from the microphone, entirely on the device.
 * The microphone is released the moment you let go, so phones switch headphones back to
 * full-quality playback before the echoes play.
 */
import { audioContext } from './player';
import { biquadForward, highpass } from '../engine/dsp';

const WORKLET = `
class HallooCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('halloo-capture', HallooCapture);
`;

let workletReady: Promise<void> | null = null;

export type MicError = 'denied' | 'unavailable' | 'insecure';

export class Recorder {
  private stream: MediaStream | null = null;
  private node: AudioNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private total = 0;
  private maxSamples = 0;
  /** Recent input level 0..1 (for the button's meter). */
  level = 0;

  async start(maxSeconds = 5): Promise<void> {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('insecure'), { code: 'insecure' as MicError });
    const c = audioContext();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
    } catch (e) {
      const name = (e as DOMException).name;
      throw Object.assign(new Error(name), { code: (name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable') as MicError });
    }
    if (c.state !== 'running') await c.resume();
    this.chunks = [];
    this.total = 0;
    this.maxSamples = Math.round(maxSeconds * c.sampleRate);
    this.source = c.createMediaStreamSource(this.stream);
    this.sink = c.createGain();
    this.sink.gain.value = 0;
    const onChunk = (d: Float32Array) => {
      if (this.total >= this.maxSamples) return;
      this.chunks.push(d);
      this.total += d.length;
      let p = 0;
      for (let i = 0; i < d.length; i++) p = Math.max(p, Math.abs(d[i]));
      this.level = Math.max(p, this.level * 0.9);
    };
    if (c.audioWorklet) {
      workletReady ??= c.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
      await workletReady;
      const n = new AudioWorkletNode(c, 'halloo-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      n.port.onmessage = (ev: MessageEvent<Float32Array>) => onChunk(ev.data);
      this.node = n;
    } else {
      const sp = c.createScriptProcessor(2048, 1, 1);
      sp.onaudioprocess = (ev) => onChunk(new Float32Array(ev.inputBuffer.getChannelData(0)));
      this.node = sp;
    }
    this.source.connect(this.node).connect(this.sink).connect(c.destination);
  }

  get seconds(): number {
    return this.total / audioContext().sampleRate;
  }

  /** Stop, release the microphone, and return the trimmed call (mono, context rate). */
  stop(): Float32Array {
    try {
      this.source?.disconnect();
      this.node?.disconnect();
      this.sink?.disconnect();
    } catch {
      /* already disconnected */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    const all = new Float32Array(this.total);
    let o = 0;
    for (const c of this.chunks) {
      all.set(c.subarray(0, Math.min(c.length, all.length - o)), o);
      o += c.length;
      if (o >= all.length) break;
    }
    this.chunks = [];
    return trimCall(all, audioContext().sampleRate);
  }

  cancel(): void {
    this.stop();
  }
}

/** Start the call where the voice starts, drop rumble, fade the edges, level it. */
export function trimCall(x: Float32Array, fs: number): Float32Array {
  if (x.length === 0) return x;
  const y = new Float32Array(x);
  biquadForward(y, highpass(90, fs, 0.7));
  let peak = 0;
  for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
  if (peak < 1e-4) return new Float32Array(0);
  const thr = peak * 0.06;
  let a = 0;
  while (a < y.length && Math.abs(y[a]) < thr) a++;
  let b = y.length - 1;
  while (b > a && Math.abs(y[b]) < thr) b--;
  a = Math.max(0, a - Math.round(0.03 * fs));
  b = Math.min(y.length, b + Math.round(0.12 * fs));
  const out = y.slice(a, b);
  const fade = Math.min(Math.round(0.006 * fs), out.length >> 2);
  for (let i = 0; i < fade; i++) {
    out[i] *= i / fade;
    out[out.length - 1 - i] *= i / fade;
  }
  const k = 0.9 / peak;
  for (let i = 0; i < out.length; i++) out[i] *= k;
  return out;
}
