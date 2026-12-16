<script lang="ts">
  interface Props {
    mode: 'hold' | 'tap';
    state: 'idle' | 'recording' | 'busy' | 'playing' | 'disabled';
    label: string;
    level?: number;
    seconds?: number;
    maxSeconds?: number;
    onstart?: () => void;
    onend?: () => void;
    ontap?: () => void;
    onstop?: () => void;
  }
  let { mode, state, label, level = 0, seconds = 0, maxSeconds = 5, onstart, onend, ontap, onstop }: Props = $props();

  let holding = false;
  // a press that stopped the sound must not also start a new call when its click arrives
  let swallowClick = false;

  function down(e: PointerEvent) {
    swallowClick = false;
    if (state === 'disabled' || state === 'busy') return;
    if (state === 'playing') {
      swallowClick = true;
      onstop?.();
      return;
    }
    if (mode === 'hold') {
      holding = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      onstart?.();
    }
  }
  function up() {
    if (mode === 'hold' && holding) {
      holding = false;
      onend?.();
    }
  }
  function click() {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (mode === 'tap' && state === 'idle') ontap?.();
  }
  function key(e: KeyboardEvent) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (e.type === 'keydown') {
      e.preventDefault();
      if (e.repeat) return;
      if (state === 'playing') return onstop?.();
      if (mode === 'hold') {
        holding = true;
        onstart?.();
      } else if (state === 'idle') ontap?.();
    } else if (e.type === 'keyup' && mode === 'hold' && holding) {
      e.preventDefault();
      holding = false;
      onend?.();
    }
  }
  const ring = $derived(state === 'recording' ? Math.min(1, seconds / maxSeconds) : 0);
</script>

<button
  class="call {state}"
  onpointerdown={down}
  onpointerup={up}
  onpointercancel={up}
  onclick={click}
  onkeydown={key}
  onkeyup={key}
  oncontextmenu={(e) => e.preventDefault()}
  aria-label={state === 'playing' ? 'Stop' : label}
  aria-disabled={state === 'disabled' || state === 'busy'}
>
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <circle class="track" cx="50" cy="50" r="46" />
    {#if state === 'recording'}
      <circle class="level" cx="50" cy="50" r={30 + 14 * Math.min(1, level * 1.4)} />
      <circle class="progress" cx="50" cy="50" r="46" style="stroke-dashoffset: {289 * (1 - ring)}" />
    {/if}
  </svg>
  <span class="text">
    {#if state === 'playing'}Stop{:else if state === 'recording'}Let go to send{:else if state === 'busy'}Wait{:else}{label}{/if}
  </span>
</button>

<style>
  .call {
    position: relative;
    width: 7.25rem;
    height: 7.25rem;
    border-radius: 50%;
    border: 0;
    padding: 0;
    background: var(--ink);
    color: var(--paper);
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    box-shadow: 0 6px 22px rgba(29, 40, 51, 0.25);
    transition: transform 0.12s ease, background-color 0.2s;
  }
  .call:active,
  .call.recording {
    transform: scale(0.96);
  }
  .call.recording {
    background: var(--red);
  }
  .call.playing {
    background: var(--blue);
  }
  .call.busy,
  .call.disabled {
    opacity: 0.55;
    cursor: default;
  }
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    transform: rotate(-90deg);
  }
  .track {
    fill: none;
    stroke: currentColor;
    stroke-opacity: 0.22;
    stroke-width: 2;
  }
  .progress {
    fill: none;
    stroke: currentColor;
    stroke-width: 4;
    stroke-dasharray: 289;
    stroke-linecap: round;
  }
  .level {
    fill: currentColor;
    opacity: 0.16;
    transition: r 0.06s linear;
  }
  .text {
    position: relative;
    display: block;
    padding: 0 0.6rem;
    font-family: var(--serif);
    font-size: 1.3rem;
    line-height: 1.05;
  }
  .recording .text {
    font-family: var(--sans);
    font-size: 0.95rem;
  }
</style>
