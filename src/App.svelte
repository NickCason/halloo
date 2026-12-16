<script lang="ts">
  import { router } from './lib/router.svelte';

  // Each screen brings its own heavy library (the map, the 3D scene), loaded only when needed.
  const loadAtlas = () => import('./lib/ui/Atlas.svelte');
  const loadListen = () => import('./lib/ui/Listen.svelte');
  const loadAbout = () => import('./lib/ui/About.svelte');

  const r = $derived(router.route);
  // keep the map alive underneath once it has been shown, so going back is instant
  let atlasSeen = $state(false);
  $effect(() => {
    if (r.view === 'atlas') atlasSeen = true;
  });
</script>

{#if atlasSeen || r.view === 'atlas'}
  <div class="layer" class:hidden={r.view !== 'atlas'} aria-hidden={r.view !== 'atlas'}>
    {#await loadAtlas() then m}
      <m.default />
    {:catch}
      <p class="fail">The map could not load. Check your connection and reload.</p>
    {/await}
  </div>
{/if}
{#if r.view === 'listen'}
  <div class="layer">
    {#await loadListen() then m}
      {#key `${r.lat},${r.lon}`}
        <m.default lat={r.lat} lon={r.lon} heading={r.heading} sound={r.sound} placeId={r.place} name={r.name ?? null} />
      {/key}
    {:catch}
      <p class="fail">Halloo could not load. Check your connection and reload.</p>
    {/await}
  </div>
{:else if r.view === 'about'}
  <div class="layer">
    {#await loadAbout() then m}
      <m.default />
    {/await}
  </div>
{/if}

<style>
  .layer {
    position: absolute;
    inset: 0;
  }
  .hidden,
  .hidden :global(*) {
    visibility: hidden !important;
    pointer-events: none !important;
  }
  .fail {
    position: absolute;
    top: 40%;
    left: 1rem;
    right: 1rem;
    text-align: center;
  }
</style>
