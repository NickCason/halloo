/**
 * Live: your microphone straight through the place's echoes, in real time. Outdoor echoes come
 * back hundreds of milliseconds late anyway, so even Bluetooth earphones' delay does not spoil
 * it. Wear headphones: through a loudspeaker the echoes would feed back into the microphone.
 */
import { audioContext } from './player';
import type { ImpulseData } from './player';

export class LiveEcho {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private conv: ConvolverNode | null = null;
  private out: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  private quietSince = 0;
  private lastOnset = -1;

  async start(ir: ImpulseData, echoBoostDb: number, echoStart = 0.12): Promise<void> {
    const c = audioContext();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    if (c.state !== 'running') await c.resume();
    this.source = c.createMediaStreamSource(this.stream);
    // the same shaping as a recorded call: only the echoes are raised
    const boost = Math.pow(10, echoBoostDb / 20);
    const edge = Math.round(echoStart * ir.sampleRate);
    const fade = Math.round(0.015 * ir.sampleRate);
    const b = c.createBuffer(2, Math.max(1, ir.length), ir.sampleRate);
    for (const [k, src] of [ir.left, ir.right].entries()) {
      const out = new Float32Array(ir.length);
      for (let i = 0; i < ir.length; i++) {
        const g = i < edge ? 0 : i < edge + fade ? (boost * (i - edge)) / fade : boost; // you hear your own voice already
        out[i] = src[i] * g;
      }
      b.copyToChannel(out as Float32Array<ArrayBuffer>, k);
    }
    this.conv = c.createConvolver();
    this.conv.normalize = false;
    this.conv.buffer = b;
    this.out = c.createGain();
    this.out.gain.value = 0.5;
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 1024;
    this.source.connect(this.conv).connect(this.out).connect(c.destination);
    this.source.connect(this.analyser);
    this.quietSince = c.currentTime;
  }

  /** Seconds since your latest call began (a rise out of quiet), or -1 before the first. */
  poll(): number {
    const c = audioContext();
    if (!this.analyser) return -1;
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(s / this.buf.length);
    const now = c.currentTime;
    if (rms > 0.04) {
      if (now - this.quietSince > 0.35) this.lastOnset = now; // a new call after a pause
      this.quietSince = now;
    }
    return this.lastOnset < 0 ? -1 : now - this.lastOnset;
  }

  get level(): number {
    if (!this.analyser) return 0;
    let p = 0;
    for (let i = 0; i < this.buf.length; i++) p = Math.max(p, Math.abs(this.buf[i]));
    return p;
  }

  stop(): void {
    try {
      this.source?.disconnect();
      this.conv?.disconnect();
      this.out?.disconnect();
      this.analyser?.disconnect();
    } catch {
      /* already disconnected */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source = this.conv = this.out = this.analyser = null;
    this.lastOnset = -1;
  }
}
