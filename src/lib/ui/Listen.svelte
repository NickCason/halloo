<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { EnginePool, type Progress } from '../worker/client';
  import type { PlaceData, ResultData } from '../worker/protocol';
  import { TerrainScene, type Palette } from '../scene/terrainScene';
  import { audioContext, play, renderPerformance, unlockAudio, type Playback, type Rendered } from '../audio/player';
  import { Recorder } from '../audio/mic';
  import { LiveEcho } from '../audio/live';
  import { SOURCES, synthSource, type SourceId } from '../audio/sources';
  import { encodeWav } from '../engine/wav';
  import { compassPoint } from '../engine/geo';
  import { ECHO_THRESHOLD_S } from '../engine/synth';
  import type { EchoEvent } from '../engine/echo';
  import { PLACES } from '../places';
  import { router } from '../router.svelte';
  import CallButton from './CallButton.svelte';
  import Echogram from './Echogram.svelte';
  import { cssVar } from '../map/style';

  interface Props {
    lat: number;
    lon: number;
    heading: number | null;
    sound: string | null;
    placeId: string | null;
    name: string | null;
  }
  let { lat, lon, heading: headingParam, sound, placeId, name }: Props = $props();

  type Phase = 'loading' | 'ready' | 'recording' | 'rendering' | 'playing' | 'live' | 'error';
  type Choice = SourceId | 'voice';

  const pool = new EnginePool();
  let canvas: HTMLCanvasElement;
  let scene: TerrainScene | null = null;
  let place: PlaceData | null = null;
  let result = $state.raw<ResultData | null>(null);
  let phase = $state<Phase>('loading');
  let progress = $state<Progress>({ stage: 'map', frac: 0 });
  let errorMsg = $state('');
  let choice = $state<Choice>(
    untrack(() => {
      const wanted = sound ?? PLACES.find((p) => p.id === placeId)?.call ?? 'hoo';
      return SOURCES.some((s) => s.id === wanted) || wanted === 'voice' ? (wanted as Choice) : 'hoo';
    }),
  );
  let boost = $state(true);
  let elapsed = $state(-1);
  let selected = $state<number | null>(null);
  let panelOpen = $state(false);
  let micNote = $state<string | null>(null);
  let movedNote = $state<string | null>(null);
  // where you actually stand (nudged out of a building if the spot was inside one)
  let here = $state(untrack(() => ({ lat, lon })));
  let recLevel = $state(0);
  let recSeconds = $state(0);
  let facing = $state(0);
  let labels = $state<{ x: number; y: number; on: boolean }[]>([]);
  let envelope = $state.raw<Float32Array | null>(null);
  let lastRendered = $state.raw<Rendered | null>(null);
  let playback: Playback | null = null;
  let recorder: Recorder | null = null;
  let live: LiveEcho | null = null;
  let liveMode = $state(false);
  let rafId = 0;
  const cache = new Map<string, Promise<Rendered>>();

  const placeInfo = $derived(PLACES.find((p) => p.id === placeId) ?? null);
  // at a built wonder you stand right beside what answers; elsewhere the first 120 ms fuse with your call
  const echoStart = $derived(placeInfo?.structure ? 0.035 : ECHO_THRESHOLD_S);
  let foundName = $state<string | null>(null);
  const title = $derived(placeInfo?.name ?? name ?? foundName ?? 'This spot');
  let dockH = $state(0);
  let barH = $state(0);
  let sceneH = $state(0);

  async function lookUpName() {
    if (placeInfo || name) return;
    try {
      const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&lang=en&limit=1`);
      if (!r.ok) return;
      const p = (await r.json()).features?.[0]?.properties;
      if (p) foundName = p.name ?? p.city ?? p.county ?? p.state ?? null;
    } catch {
      /* stays "This spot" */
    }
  }
  let ENV_BIN = $derived(placeInfo?.structure ? 0.002 : 0.02);

  // the echoes worth naming: distinct, after the call itself, loudest first (at most 8)
  const named = $derived.by(() => {
    if (!result) return [] as EchoEvent[];
    return result.events.filter((e) => e.t >= Math.max(echoStart, placeInfo?.structure ? 0.035 : 0.15)).sort((a, b) => b.levelDb - a.levelDb).slice(0, 8).sort((a, b) => a.t - b.t);
  });
  const span = $derived.by(() => {
    if (!result) return 4;
    const last = named.length ? named[named.length - 1].t : 0;
    const irT = result.ir.length / result.ir.sampleRate;
    // a wonder's answer lasts a fraction of a second: show it at that scale
    if (placeInfo?.structure) return Math.max(0.4, Math.min(irT, last + 0.25));
    return Math.max(3, Math.min(irT, Math.max(last + 1.5, 3)));
  });
  const boostDb = $derived(result && named.length ? Math.max(0, Math.min(75, -12 - result.peakDb)) : 40);

  function palette(): Palette {
    return {
      paper: cssVar('--ground-high'),
      valley: cssVar('--ground-low'),
      shadow: cssVar('--ground-shadow'),
      light: cssVar('--ground-light'),
      water: cssVar('--ground-water'),
      ink: cssVar('--ink'),
      blue: cssVar('--blue'),
      red: cssVar('--red'),
      sky: cssVar('--sky'),
    };
  }

  /** Distance from a point to a polyline (local metres). */
  function distToLine(px: number, py: number, line: number[][]): number {
    let best = Infinity;
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = line[i];
      const [bx, by] = line[i + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
      best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
    return best;
  }

  function nameFor(e: EchoEvent): string {
    if (!place) return 'Ground';
    const dist = Math.hypot(e.east, e.north);
    if (place.urban && dist < 1200) {
      let street: string | null = null;
      let sd = 45;
      for (const st of place.streets) {
        const d = distToLine(e.east, e.north, st.line);
        if (d < sd) {
          sd = d;
          street = st.name;
        }
      }
      return street ? `Facades along ${street}` : 'Facades';
    }
    if (dist < 200) return e.specularShare > 0.5 ? 'Rocks close by' : 'Ground close by';
    let best: string | null = null;
    let bestD = Infinity;
    for (const p of place.peaks) {
      // a peak you are standing on does not name what answers you
      if (Math.hypot(p.east, p.north) < 400) continue;
      const d = Math.hypot(p.east - e.east, p.north - e.north);
      if (d < Math.max(250, dist * 0.18) && d < bestD) {
        bestD = d;
        best = p.name;
      }
    }
    if (best) return `Toward ${best}`;
    return e.specularShare > 0.6 ? 'A rock face' : 'Slopes';
  }

  function fmtDist(m: number) {
    return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
  }

  function stageText(p: Progress): string {
    if (p.stage === 'map') return 'Reading the map';
    if (p.stage === 'terrain') return 'Raising the ground';
    if (p.stage === 'rays') return 'Sending the call across the land';
    return 'Shaping the echoes';
  }

  async function run() {
    stopLive();
    cancelPlayback();
    pool.cancel();
    cache.clear();
    result = null;
    envelope = null;
    phase = 'loading';
    progress = { stage: 'map', frac: 0 };
    errorMsg = '';
    selected = null;
    try {
      const p = await pool.build(lat, lon, (pr) => (progress = pr), placeInfo?.structure ?? null);
      place = p;
      if (p.moved) {
        movedNote = `This spot was inside a building, so you stand on the street ${Math.round(p.moved.metres)} m away.`;
        here = { lat: p.lat, lon: p.lon };
        router.quietly({ view: 'listen', lat: p.lat, lon: p.lon, heading: headingParam, sound: choice, place: placeId, name });
      }
      scene?.setPlace(p);
      scene?.setResult(null, 1.7);
      scene?.frame(headingParam ?? placeInfo?.facing ?? 0, placeInfo?.structure ? 150 : 2600, true);
      const sr = audioContext().sampleRate;
      const base = {
        listenerHeight: placeInfo?.height ?? 1.7,
        listenerZ: placeInfo?.onWater ? p.groundZ + (placeInfo.height ?? 1.5) : null,
        tempC: 15,
        humidity: 60,
        pressureKpa: 101.325,
        rays: 4096,
        maxRange: 6000,
        minRange: placeInfo?.minRange ?? 15,
        echoStart,
      };
      let h = headingParam ?? placeInfo?.facing ?? null;
      if (h === null) {
        // a quick scouting pass decides which way you face: toward the strongest answer
        const scout = await pool.listen(p, { ...base, rays: 512, heading: 0 }, sr, (pr) => (progress = { stage: 'rays', frac: 0.3 + pr.frac * 0.08 }));
        h = bestBearing(scout.vista);
      }
      facing = h;
      const r = await pool.listen(p, { ...base, heading: (h * Math.PI) / 180 }, sr, (pr) => (progress = { stage: pr.stage, frac: pr.stage === 'rays' ? 0.38 + (pr.frac - 0.3) * (0.52 / 0.6) : pr.frac }));
      result = r;
      envelope = makeEnvelope(r, r.events.filter((e) => e.t >= echoStart).sort((a, b) => b.levelDb - a.levelDb).slice(0, 8));
      scene?.setResult(r, r.listenerZ - p.groundZ);
      scene?.showEchoes(named.map((e) => ({ t: e.t, east: e.east, north: e.north, up: e.up })));
      // frame the ground that answers: the spread of the louder echoes' distances
      const dists = [...named].sort((a, b) => b.levelDb - a.levelDb).slice(0, 5).map((e) => e.distance).sort((a, b) => a - b);
      const typical = dists.length ? dists[Math.floor(dists.length / 2)] : 0;
      const frameD = placeInfo?.structure ? 150 : p.urban ? Math.max(380, Math.min(900, typical * 2.2)) : Math.max(600, Math.min(2600, typical * 0.7 + 400));
      // terrain: look down over your shoulder into what answers; cities and wonders: a lower angle
      scene?.frame(h, frameD, false, placeInfo?.structure || p.urban ? 21 : 32);
      phase = 'ready';
      warm(choice);
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return;
      phase = 'error';
      const m = e instanceof Error ? e.message : String(e);
      errorMsg = /terrain/i.test(m) ? 'The ground here could not be loaded. Check your connection, or try another spot.' : `Something went wrong while listening here (${m}).`;
    }
  }

  /** Face where the view opens: the sector with the most ground in sight, smoothed over 30 degrees. */
  function bestBearing(az: Float32Array): number {
    const n = az.length;
    let best = 0;
    let bestV = -1;
    for (let i = 0; i < n; i++) {
      const v = az[(i - 1 + n) % n] * 0.5 + az[i] + az[(i + 1) % n] * 0.5;
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    }
    return bestV > 0 ? ((best + 0.5) * 360) / n : 0;
  }

  function makeEnvelope(r: ResultData, evs: EchoEvent[]): Float32Array {
    const sr = r.ir.sampleRate;
    const bin = Math.round(ENV_BIN * sr);
    const n = Math.ceil(r.ir.length / bin);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const a = i * bin;
      const b = Math.min(r.ir.length, a + bin);
      for (let k = a; k < b; k++) s += r.ir.left[k] * r.ir.left[k] + r.ir.right[k] * r.ir.right[k];
      out[i] = s;
    }
    // the scale is set by the echoes themselves, not by the ground at your feet
    let max = 1e-30;
    for (const e of evs) {
      const c = Math.round(e.t / ENV_BIN);
      for (let i = Math.max(0, c - 3); i <= Math.min(n - 1, c + 3); i++) max = Math.max(max, out[i]);
    }
    if (max <= 1e-30) for (let i = Math.ceil(echoStart / ENV_BIN); i < n; i++) max = Math.max(max, out[i]);
    for (let i = 0; i < n; i++) out[i] = 10 * Math.log10(out[i] / max + 1e-12);
    return out;
  }

  function cacheKey(c: Choice) {
    return `${c}|${boost ? boostDb.toFixed(1) : 0}`;
  }

  function warm(c: Choice) {
    if (c === 'voice' || !result) return;
    const key = cacheKey(c);
    if (!cache.has(key)) {
      const r = result;
      cache.set(key, renderPerformance(synthSource(c, r.ir.sampleRate), r.ir, boost ? boostDb : 0, -6, echoStart));
    }
  }

  async function callSample() {
    if (phase !== 'ready' || choice === 'voice' || !result) return;
    await unlockAudio();
    phase = 'rendering';
    warm(choice);
    try {
      const rendered = await cache.get(cacheKey(choice))!;
      startPlayback(rendered);
    } catch {
      phase = 'ready';
    }
  }

  async function startVoice() {
    if (phase !== 'ready' || !result) return;
    micNote = null;
    await unlockAudio();
    recorder = new Recorder();
    phase = 'recording';
    recSeconds = 0;
    try {
      await recorder.start(5);
      const tick = () => {
        if (phase !== 'recording' || !recorder) return;
        recLevel = recorder.level;
        recSeconds = recorder.seconds;
        if (recorder.seconds >= 5) {
          endVoice();
          return;
        }
        requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      const code = (e as { code?: string }).code;
      micNote =
        code === 'denied'
          ? 'Microphone access is off for this site. Allow it in your browser settings, or pick one of the other calls.'
          : code === 'insecure'
            ? 'This page needs a secure (https) address to use the microphone.'
            : 'No microphone was found. Pick one of the other calls.';
      recorder = null;
      phase = 'ready';
    }
  }

  async function endVoice() {
    if (phase !== 'recording' || !recorder || !result) return;
    const call = recorder.stop();
    recorder = null;
    if (call.length < audioContext().sampleRate * 0.08) {
      micNote = 'That was too quiet or too short to send. Hold the button and call out loud.';
      phase = 'ready';
      return;
    }
    phase = 'rendering';
    try {
      const rendered = await renderPerformance(call, result.ir, boost ? boostDb : 0, -6, echoStart);
      startPlayback(rendered);
    } catch {
      phase = 'ready';
    }
  }

  async function startLive() {
    if (phase !== 'ready' || !result) return;
    micNote = null;
    await unlockAudio();
    live = new LiveEcho();
    try {
      await live.start(result.ir, boost ? boostDb : 0, echoStart);
    } catch (e) {
      live = null;
      const name = (e as DOMException)?.name;
      micNote = name === 'NotAllowedError' ? 'Microphone access is off for this site. Allow it in your browser settings to talk live.' : 'No microphone was found, so live mode cannot start.';
      return;
    }
    phase = 'live';
    scene?.setAnimating(true);
    const loop = () => {
      if (phase !== 'live' || !live) return;
      const t = live.poll();
      recLevel = live.level;
      elapsed = t;
      scene?.setTime(t);
      rafId = requestAnimationFrame(loop);
    };
    loop();
  }

  function stopLive() {
    cancelAnimationFrame(rafId);
    live?.stop();
    live = null;
    scene?.setAnimating(false);
    if (phase === 'live') phase = 'ready';
  }

  function startPlayback(r: Rendered) {
    cancelPlayback();
    lastRendered = r;
    playback = play(r.buffer, () => {
      if (phase === 'playing') phase = 'ready';
      scene?.setAnimating(false);
    });
    phase = 'playing';
    scene?.setAnimating(true);
    const loop = () => {
      if (!playback) return;
      const t = playback.elapsed();
      elapsed = t;
      scene?.setTime(Math.max(0, t));
      if (phase === 'playing') rafId = requestAnimationFrame(loop);
    };
    loop();
  }

  function cancelPlayback() {
    cancelAnimationFrame(rafId);
    playback?.stop();
    playback = null;
    scene?.setAnimating(false);
  }

  function stop() {
    cancelPlayback();
    if (phase === 'playing' || phase === 'rendering') phase = 'ready';
  }

  function updateLabels() {
    if (!scene) return;
    scene.setInsets(barH, dockH);
    const limit = sceneH - dockH - 8;
    const pts = named.map((e) => {
      const p = scene!.project(e.east, e.north, e.up);
      return { x: p.x, y: p.y, on: p.onScreen && p.y < limit && p.y > 70 };
    });
    // where two labels collide, keep the louder echo's
    const order = named.map((e, i) => i).sort((a, b) => named[b].levelDb - named[a].levelDb);
    const kept: number[] = [];
    for (const i of order) {
      if (!pts[i].on) continue;
      if (kept.some((k) => Math.abs(pts[k].x - pts[i].x) < 64 && Math.abs(pts[k].y - pts[i].y) < 34)) pts[i].on = false;
      else kept.push(i);
    }
    labels = pts;
  }

  function faceView() {
    if (!scene || phase !== 'ready') return;
    router.go({ view: 'listen', lat: here.lat, lon: here.lon, heading: Math.round(scene.viewBearing), sound: choice, place: placeId, name }, true);
  }

  function moveTo(east: number, north: number) {
    if (phase === 'loading' || phase === 'recording') return;
    const dLat = north / 111320;
    const dLon = east / (111320 * Math.cos((here.lat * Math.PI) / 180));
    router.go({ view: 'listen', lat: here.lat + dLat, lon: here.lon + dLon, heading: null, sound: choice, place: null });
  }

  function saveSound() {
    if (!lastRendered) return;
    const b = lastRendered.buffer;
    const wav = encodeWav([b.getChannelData(0), b.getChannelData(1)], b.sampleRate);
    const url = URL.createObjectURL(new Blob([wav as BlobPart], { type: 'audio/wav' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `halloo-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  let copied = $state(false);
  async function shareLink() {
    const url = location.href;
    try {
      if (navigator.share) await navigator.share({ title: `Halloo: ${title}`, url });
      else {
        await navigator.clipboard.writeText(url);
        copied = true;
        setTimeout(() => (copied = false), 1800);
      }
    } catch {
      /* dismissed */
    }
  }

  let noScene = $state(false);
  onMount(() => {
    try {
      scene = new TerrainScene(canvas, palette());
    } catch {
      // no WebGL: the picture is gone, but every echo can still be heard
      scene = null;
      noScene = true;
    }
    if (scene) scene.onFrame = updateLabels;
    lookUpName();
    // test hook: freeze the picture at a moment after the call
    (window as unknown as { __halloo: unknown }).__halloo = {
      setTime: (t: number) => {
        elapsed = t;
        scene?.setTime(t);
      },
      phase: () => phase,
      result: () => result,
      envelope: () => envelope,
      view: (bearing: number, distance: number, pitchDeg?: number) => {
        scene?.setInsets(0, 0);
        scene?.frame(bearing, distance, true, pitchDeg);
      },
      elapsed: () => elapsed,
      named: () => named.map((e) => ({ t: e.t, distance: e.distance, levelDb: e.levelDb })),
    };
    if (scene) scene.onTap = moveTo;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => scene?.setPalette(palette());
    mq.addEventListener('change', onScheme);
    // Space calls from anywhere on the page (hold it to record your voice)
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.isContentEditable);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing(e)) return;
      e.preventDefault();
      if (e.type === 'keydown') {
        if (e.repeat) return;
        if (phase === 'playing') stop();
        else if (phase === 'live') stopLive();
        else if (choice === 'voice') liveMode ? startLive() : startVoice();
        else callSample();
      } else if (choice === 'voice' && !liveMode && phase === 'recording') endVoice();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    // leaving the page stops the sound and frees the microphone
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      if (phase === 'recording') recorder?.cancel();
      if (phase === 'recording') phase = 'ready';
      stopLive();
      stop();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      mq.removeEventListener('change', onScheme);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      document.removeEventListener('visibilitychange', onHide);
    };
  });

  // (re)listen whenever the spot or facing changes
  $effect(() => {
    void lat;
    void lon;
    void headingParam;
    untrack(() => run());
  });

  $effect(() => {
    void boost;
    void choice;
    untrack(() => {
      if (phase === 'ready') warm(choice);
    });
  });

  onDestroy(() => {
    stopLive();
    cancelPlayback();
    recorder?.cancel();
    pool.cancel();
    scene?.dispose();
    scene = null;
  });

  const heardIndex = $derived.by(() => {
    if (elapsed < 0) return -1;
    let k = -1;
    named.forEach((e, i) => {
      if (e.t <= elapsed) k = i;
    });
    return k;
  });
</script>

<div class="listen">
  <canvas bind:this={canvas} bind:clientHeight={sceneH} class="scene" aria-label="Three-dimensional map of the ground around you. Drag to look around; tap the ground to stand somewhere else."></canvas>

  {#each named as e, i (i)}
    {@const l = labels[i]}
    {#if l?.on && result}
      <div class="tag" class:heard={heardIndex >= i && phase === 'playing'} class:sel={selected === i} style="transform: translate({l.x}px, {l.y}px)">
        <span class="tdot"></span>
        <span class="ttext"><span class="num">{e.t.toFixed(1)} s</span><span class="tsub">{fmtDist(e.distance)}</span></span>
      </div>
    {/if}
  {/each}

  <header class="bar" bind:clientHeight={barH}>
    <a class="back" href="#/" onclick={(ev) => { ev.preventDefault(); router.go({ view: 'atlas' }); }}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M11 3 L5 9 L11 15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
      Map
    </a>
    <div class="place">
      <h1 class:long={title.length > 22}>{title}</h1>
      <p class="num">{here.lat.toFixed(4)}°, {here.lon.toFixed(4)}°{#if result}, facing {compassPoint(facing)}{/if}</p>
    </div>
    <button class="more" onclick={() => (panelOpen = !panelOpen)} aria-expanded={panelOpen} disabled={!result}>Details</button>
  </header>

  {#if noScene}
    <p class="noscene">This browser cannot draw the 3D ground (WebGL is off), but you can still call and hear every echo.</p>
  {/if}
  {#if phase === 'loading'}
    <div class="loading" role="status" aria-live="polite">
      <p class="stage">{stageText(progress)}</p>
      <div class="bar-track"><div class="bar-fill" style="width: {Math.round(progress.frac * 100)}%"></div></div>
    </div>
  {:else if phase === 'error'}
    <div class="loading" role="alert">
      <p class="stage">{errorMsg}</p>
      <div class="row"><button class="quiet" onclick={run}>Try again</button><a class="quiet" href="#/">Back to the map</a></div>
    </div>
  {/if}

  <p class="credit"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>, terrain from <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a></p>

  <section class="dock" class:shifted={panelOpen && !!result} aria-label="Call" bind:clientHeight={dockH}>
    {#if result}
      {#if named.length === 0}
        <p class="note">Nothing here faces you closely enough to answer. Try a spot nearer to cliffs or tall buildings: tap the ground to move.</p>
      {/if}
      <div class="gram">
        <Echogram {envelope} binSeconds={ENV_BIN} {span} events={named} {elapsed} {selected} onselect={(i) => (selected = i)} />
      </div>
      {#if selected !== null && named[selected]}
        {@const e = named[selected]}
        <p class="echo-line">
          <strong>{nameFor(e)}</strong>, {fmtDist(e.distance)} {compassPoint(e.bearing)}: answers after <span class="num">{e.t.toFixed(2)} s</span>,
          <span class="num">{Math.round(e.levelDb)} dB</span>{e.specularShare > 0.6 ? ', clear as a mirror' : e.specularShare < 0.2 ? ', a rumble off rough ground' : ''}
        </p>
      {/if}
    {/if}
    {#if micNote}<p class="note" role="alert">{micNote}</p>{/if}
    {#if movedNote}<p class="note">{movedNote}</p>{/if}
    <div class="sources" role="radiogroup" aria-label="What to call">
      <button role="radio" aria-checked={choice === 'voice'} class:on={choice === 'voice'} onclick={() => (choice = 'voice')}>Your voice</button>
      {#each SOURCES as s (s.id)}
        <button role="radio" aria-checked={choice === s.id} class:on={choice === s.id} onclick={() => (choice = s.id)} title={s.hint}>{s.label}</button>
      {/each}
    </div>
    <div class="callrow">
      {#if choice === 'voice'}
        <label class="livetoggle">
          <input type="checkbox" bind:checked={liveMode} disabled={phase === 'live' || phase === 'recording'} />
          <span>Live<span class="sub">, with headphones</span></span>
        </label>
      {/if}
      <CallButton
        mode={choice === 'voice' && !liveMode ? 'hold' : 'tap'}
        state={phase === 'loading' || phase === 'error' ? 'disabled' : phase === 'recording' ? 'recording' : phase === 'rendering' ? 'busy' : phase === 'playing' || phase === 'live' ? 'playing' : 'idle'}
        label={choice === 'voice' ? (liveMode ? 'Talk live' : 'Hold to call') : 'Call'}
        level={recLevel}
        seconds={recSeconds}
        onstart={startVoice}
        onend={endVoice}
        ontap={() => (choice === 'voice' && liveMode ? startLive() : callSample())}
        onstop={() => (phase === 'live' ? stopLive() : stop())}
      />
    </div>
    {#if phase === 'live'}<p class="note" aria-live="polite">Listening. Call out, then pause: the land answers in your headphones.</p>{/if}
  </section>

  {#if panelOpen && result}
    <aside class="panel" aria-label="Details">
      <div class="panel-head">
        <h2>What answered</h2>
        <button class="quiet" onclick={() => (panelOpen = false)}>Close</button>
      </div>
      {#if named.length}
        <ol class="echoes">
          {#each named as e, i (i)}
            <li>
              <button class:sel={selected === i} onclick={() => (selected = i)}>
                <span class="when num">{e.t.toFixed(2)} s</span>
                <span class="what">{nameFor(e)}<br /><span class="sub">{fmtDist(e.distance)} {compassPoint(e.bearing)}, <span class="num">{Math.round(e.levelDb)} dB</span></span></span>
              </button>
            </li>
          {/each}
        </ol>
      {:else}
        <p>No distinct echoes here.</p>
      {/if}
      <label class="toggle">
        <input type="checkbox" bind:checked={boost} />
        <span>Bring up faint echoes <span class="sub">(by <span class="num">{Math.round(boostDb)} dB</span>; real echoes from far cliffs are about as loud as a whisper)</span></span>
      </label>
      <div class="row">
        <button class="quiet" onclick={faceView}>Face the way I'm looking</button>
        <button class="quiet" onclick={shareLink}>{copied ? 'Link copied' : 'Share this spot'}</button>
        <button class="quiet" onclick={saveSound} disabled={!lastRendered}>Save the last call</button>
      </div>
      {#if placeInfo}
        <h2 class="about-place">About {placeInfo.name}</h2>
        <p class="story">{placeInfo.story}</p>
        {#if placeInfo.sources.length}
          <ul class="srcs">
            {#each placeInfo.sources as src, i (i)}<li><a href={src.url} target="_blank" rel="noopener">{src.title}</a></li>{/each}
          </ul>
        {/if}
      {/if}
      <dl class="facts">
        <dt>Speed of sound</dt><dd class="num">{result.c.toFixed(1)} m/s at 15 °C</dd>
        <dt>Ground in sight</dt><dd class="num">{result.stats.visibleAreaKm2.toFixed(2)} km²</dd>
        <dt>Rays sent</dt><dd class="num">4,096, out to 6 km</dd>
        <dt>Worked out in</dt><dd class="num">{((result.stats.ms + result.stats.synthMs) / 1000).toFixed(1)} s on this device</dd>
      </dl>
      <p class="sub">Headphones let you hear which side each echo comes from. <a href="#/about">How this works</a></p>
    </aside>
  {/if}
</div>

<style>
  .listen {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: var(--sky);
  }
  .scene {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
    display: block;
  }
  .bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding: calc(env(safe-area-inset-top, 0px) + 0.6rem) 0.75rem 0.6rem;
    background: linear-gradient(var(--sheet), transparent);
    pointer-events: none;
  }
  .bar > * {
    pointer-events: auto;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.45rem 0.8rem 0.45rem 0.5rem;
    border-radius: var(--radius-control);
    background: var(--sheet);
    color: var(--ink);
    text-decoration: none;
    border: 1px solid var(--rule);
  }
  .place {
    flex: 1;
    min-width: 0;
  }
  .place h1 {
    margin: 0;
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s2);
    line-height: 1.05;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .place h1.long {
    font-size: var(--s1);
  }
  .place p {
    margin: 0.1rem 0 0;
    font-size: var(--s-1);
    color: var(--ink-2);
  }
  .more,
  .quiet {
    border: 1px solid var(--rule);
    border-radius: var(--radius-control);
    padding: 0.45rem 0.9rem;
    background: var(--sheet);
    color: var(--ink);
    text-decoration: none;
    display: inline-block;
  }
  .more:disabled {
    opacity: 0.5;
  }
  .loading {
    position: absolute;
    left: 50%;
    top: 42%;
    transform: translate(-50%, -50%);
    width: min(22rem, calc(100% - 2rem));
    padding: 1.1rem 1.2rem;
    border-radius: 14px;
    background: var(--sheet);
    box-shadow: var(--shadow-sheet);
    text-align: center;
  }
  .stage {
    margin: 0 0 0.75rem;
    font-family: var(--serif);
    font-size: var(--s1);
  }
  .bar-track {
    height: 3px;
    background: var(--rule);
    border-radius: 2px;
    overflow: hidden;
  }
  .bar-fill {
    height: 100%;
    background: var(--blue);
    transition: width 0.25s linear;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: center;
    margin-top: 0.75rem;
  }
  .noscene {
    position: absolute;
    top: 30%;
    left: 1.5rem;
    right: 1.5rem;
    text-align: center;
    color: var(--ink-2);
  }
  .credit {
    position: absolute;
    top: calc(env(safe-area-inset-top, 0px) + 3.6rem);
    right: 0.75rem;
    margin: 0;
    font-size: 0.7rem;
    color: var(--ink-3);
    text-align: right;
    max-width: 12rem;
  }
  .credit a {
    color: inherit;
  }
  .dock {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 0.5rem 0.75rem calc(env(safe-area-inset-bottom, 0px) + 0.75rem);
    background: linear-gradient(transparent, var(--sheet) 22%);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .gram {
    padding: 0 0.15rem;
  }
  .echo-line,
  .note {
    margin: 0;
    font-size: var(--s-1);
    color: var(--ink);
    max-width: 40rem;
  }
  .note {
    color: var(--ink-2);
  }
  .sources {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 0.15rem 0.1rem;
  }
  .sources::-webkit-scrollbar {
    display: none;
  }
  .sources button {
    flex: none;
    border: 1px solid var(--rule);
    background: var(--sheet);
    border-radius: var(--radius-control);
    padding: 0.42rem 0.85rem;
    font-size: 0.95rem;
  }
  .sources button.on {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }
  .callrow {
    position: relative;
    display: flex;
    justify-content: center;
    padding-top: 0.2rem;
  }
  .livetoggle {
    position: absolute;
    left: 0.2rem;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.95rem;
    max-width: calc(50% - 4.5rem);
  }
  .livetoggle input {
    width: 1.15rem;
    height: 1.15rem;
    accent-color: var(--blue);
  }
  .tag {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin: -6px 0 0 -6px;
    color: var(--ink);
    transition: opacity 0.2s;
    opacity: 0.8;
  }
  .tdot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid var(--red);
    background: var(--paper);
  }
  .ttext {
    display: flex;
    flex-direction: column;
    line-height: 1.05;
    font-size: 0.85rem;
    padding: 0.15rem 0.4rem;
    border-radius: 6px;
    background: var(--sheet);
  }
  .tsub {
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .tag.heard,
  .tag.sel {
    opacity: 1;
  }
  .tag.heard .tdot {
    background: var(--red);
  }
  .panel {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: min(24rem, 100%);
    overflow: auto;
    padding: calc(env(safe-area-inset-top, 0px) + 1rem) 1rem calc(env(safe-area-inset-bottom, 0px) + 1rem);
    background: var(--sheet);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    box-shadow: -1px 0 0 var(--rule);
  }
  .panel-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .panel h2 {
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s2);
    margin: 0;
  }
  .echoes {
    list-style: none;
    padding: 0;
    margin: 0.75rem 0;
  }
  .echoes li + li {
    border-top: 1px solid var(--rule);
  }
  .echoes button {
    display: flex;
    gap: 0.9rem;
    width: 100%;
    padding: 0.55rem 0.1rem;
    border: 0;
    background: none;
    text-align: left;
    align-items: baseline;
  }
  .echoes button.sel {
    background: var(--paper-2);
  }
  .when {
    flex: none;
    width: 4.5rem;
    text-align: right;
    color: var(--red);
    font-weight: 500;
  }
  .sub {
    color: var(--ink-2);
    font-size: var(--s-1);
  }
  .toggle {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    margin: 1rem 0;
  }
  .toggle input {
    width: 1.2rem;
    height: 1.2rem;
    margin-top: 0.15rem;
    accent-color: var(--blue);
  }
  .about-place {
    margin-top: 1.4rem !important;
  }
  .story {
    margin: 0.4rem 0;
    font-size: 0.95rem;
  }
  .srcs {
    margin: 0.4rem 0 0;
    padding-left: 1rem;
    font-size: var(--s-1);
  }
  .srcs a {
    color: var(--ink-2);
  }
  .facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 1rem;
    margin: 1rem 0;
    font-size: var(--s-1);
  }
  .facts dt {
    color: var(--ink-2);
  }
  .facts dd {
    margin: 0;
  }
  @media (min-width: 900px) {
    .dock.shifted {
      left: calc((100% - 24rem) / 2);
      width: min(46rem, calc(100% - 26rem));
    }
    .dock {
      left: 50%;
      right: auto;
      transform: translateX(-50%);
      width: min(46rem, 100%);
      border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
      background: var(--sheet);
      box-shadow: var(--shadow-sheet);
    }
  }
</style>
