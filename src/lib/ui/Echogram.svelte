<script lang="ts">
  /**
   * The answer on paper: how loud the returning sound is over time, like the strip an echo
   * sounder draws, with the distinct echoes marked and a playhead while it plays.
   */
  import type { EchoEvent } from '../engine/echo';

  interface Props {
    envelope: Float32Array | null; // dB re loudest echo, per bin
    binSeconds: number;
    span: number; // seconds shown
    events: EchoEvent[];
    elapsed: number;
    selected: number | null;
    onselect?: (i: number) => void;
  }
  let { envelope, binSeconds, span, events, elapsed, selected, onselect }: Props = $props();

  let canvas: HTMLCanvasElement;
  let w = $state(0);
  let h = $state(0);
  const RANGE = 60;

  function css(name: string) {
    return getComputedStyle(canvas).getPropertyValue(name).trim();
  }

  function draw() {
    if (!canvas || !w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const ink = css('--ink');
    const rule = css('--rule');
    const red = css('--red');
    const blue = css('--blue');
    const base = h - 16;
    const x = (t: number) => (t / span) * w;
    // seconds
    g.strokeStyle = rule;
    g.fillStyle = css('--ink-2');
    g.font = '11px "Alegreya Sans", sans-serif';
    g.lineWidth = 1;
    const stepS = span > 40 ? 10 : span > 16 ? 5 : span > 6 ? 2 : span > 1.5 ? 1 : span > 0.6 ? 0.2 : 0.1;
    for (let k = 0; k * stepS <= span + 1e-9; k++) {
      const s = k * stepS;
      const xx = Math.round(x(s)) + 0.5;
      g.beginPath();
      g.moveTo(xx, 0);
      g.lineTo(xx, base);
      g.stroke();
      const label = stepS < 1 ? `${s.toFixed(1)} s` : `${s} s`;
      g.fillText(label, Math.min(xx + 3, w - 30), h - 3);
    }
    // envelope
    if (envelope) {
      g.fillStyle = ink;
      g.globalAlpha = 0.72;
      g.beginPath();
      g.moveTo(0, base);
      for (let i = 0; i < envelope.length; i++) {
        const t = i * binSeconds;
        if (t > span) break;
        const v = Math.max(0, (envelope[i] + RANGE) / RANGE);
        g.lineTo(x(t), base - v * (base - 4));
      }
      g.lineTo(x(Math.min(span, envelope.length * binSeconds)), base);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    }
    // echoes
    events.forEach((e, i) => {
      const xx = x(e.t);
      g.fillStyle = red;
      g.globalAlpha = selected === null || selected === i ? 1 : 0.55;
      g.beginPath();
      g.moveTo(xx, base + 1);
      g.lineTo(xx - 4.5, base + 9);
      g.lineTo(xx + 4.5, base + 9);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    });
    // playhead
    if (elapsed >= 0 && elapsed <= span) {
      g.strokeStyle = blue;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x(elapsed), 0);
      g.lineTo(x(elapsed), base);
      g.stroke();
    }
  }

  $effect(() => {
    void envelope;
    void events;
    void elapsed;
    void span;
    void selected;
    void w;
    void h;
    draw();
  });

  function pick(ev: PointerEvent) {
    if (!events.length || !onselect) return;
    const rect = canvas.getBoundingClientRect();
    const t = ((ev.clientX - rect.left) / rect.width) * span;
    let best = 0;
    for (let i = 1; i < events.length; i++) if (Math.abs(events[i].t - t) < Math.abs(events[best].t - t)) best = i;
    onselect(best);
  }
</script>

<div class="strip" bind:clientWidth={w} bind:clientHeight={h}>
  <canvas bind:this={canvas} onpointerup={pick} aria-hidden="true"></canvas>
</div>

<style>
  .strip {
    position: relative;
    width: 100%;
    height: 64px;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
