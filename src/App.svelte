<script lang="ts">
  import { router } from './lib/router.svelte';
  import Atlas from './lib/ui/Atlas.svelte';
  import Listen from './lib/ui/Listen.svelte';
  import About from './lib/ui/About.svelte';
  const r = $derived(router.route);
</script>

<div class="layer" class:hidden={r.view !== 'atlas'} aria-hidden={r.view !== 'atlas'}>
  <Atlas />
</div>
{#if r.view === 'listen'}
  <div class="layer">
    {#key `${r.lat},${r.lon}`}
      <Listen lat={r.lat} lon={r.lon} heading={r.heading} sound={r.sound} placeId={r.place} name={r.name ?? null} />
    {/key}
  </div>
{:else if r.view === 'about'}
  <div class="layer"><About /></div>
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
</style>
