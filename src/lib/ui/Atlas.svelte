<script lang="ts">
  import * as maplibregl from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

  maplibregl.setWorkerUrl(mapWorkerUrl);
  import { onMount } from 'svelte';
  import { mapStyle } from '../map/style';
  import { PLACES, type Place } from '../places';
  import { router } from '../router.svelte';

  interface Pin {
    lat: number;
    lon: number;
    name: string | null;
    detail: string | null;
    place: Place | null;
  }

  let mapEl: HTMLDivElement;
  let map: maplibregl.Map | null = null;
  let marker: maplibregl.Marker | null = null;
  let pin = $state<Pin | null>(null);
  let query = $state('');
  let results = $state<{ name: string; detail: string; lat: number; lon: number }[]>([]);
  let searching = $state(false);
  let searchError = $state<string | null>(null);
  let locating = $state(false);
  let sheetOpen = $state(true);
  let mapFailed = $state(false);
  const GROUPS = [
    { id: 'known', title: 'Known for their echo' },
    { id: 'wonder', title: 'A wonder that sings' },
    { id: 'try', title: 'Places to try' },
  ] as const;

  function stakeElement(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'stake';
    el.innerHTML =
      '<svg width="28" height="44" viewBox="0 0 28 44" aria-hidden="true"><path d="M7 4 L7 40" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M7 5 L24 10 L7 16 Z" fill="var(--red)"/><ellipse cx="7" cy="41" rx="5" ry="1.8" fill="currentColor" opacity=".35"/></svg>';
    return el;
  }

  function setPin(lat: number, lon: number, place: Place | null = null) {
    pin = { lat, lon, name: place?.name ?? null, detail: place ? place.country : null, place };
    sheetOpen = true;
    if (!map) return;
    marker ??= new maplibregl.Marker({ element: stakeElement(), anchor: 'bottom-left', offset: [-7, 2] });
    marker.setLngLat([lon, lat]).addTo(map);
    if (!place) reverseName(lat, lon);
  }

  let reverseSeq = 0;
  async function reverseName(lat: number, lon: number) {
    const seq = ++reverseSeq;
    try {
      const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&lang=en&limit=1`);
      if (!r.ok) return;
      const j = await r.json();
      const p = j.features?.[0]?.properties;
      if (seq !== reverseSeq || !pin || !p) return;
      const name = p.name ?? p.city ?? p.county ?? p.state ?? null;
      const detail = [p.city !== name ? p.city : null, p.state, p.country].filter(Boolean).join(', ') || null;
      pin = { ...pin, name, detail };
    } catch {
      /* the spot keeps its coordinates as its name */
    }
  }

  function standHere() {
    if (!pin) return;
    router.go({
      view: 'listen',
      lat: pin.lat,
      lon: pin.lon,
      heading: pin.place?.facing ?? null,
      sound: null,
      place: pin.place?.id ?? null,
      name: pin.place ? null : pin.name,
    });
  }

  function choosePlace(p: Place) {
    setPin(p.lat, p.lon, p);
    map?.flyTo({ center: [p.lon, p.lat], zoom: 13.2, pitch: 0, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 2600, essential: true });
  }

  let searchTimer = 0;
  function onSearchInput() {
    clearTimeout(searchTimer);
    searchError = null;
    if (query.trim().length < 2) {
      results = [];
      return;
    }
    searchTimer = window.setTimeout(search, 320);
  }

  let searchSeq = 0;
  async function search() {
    const q = query.trim();
    if (q.length < 2) return;
    const seq = ++searchSeq;
    searching = true;
    try {
      const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en`);
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (seq !== searchSeq) return;
      results = (j.features ?? []).map((f: { properties: Record<string, string>; geometry: { coordinates: [number, number] } }) => {
        const p = f.properties;
        return {
          name: p.name ?? p.city ?? q,
          detail: [p.city !== p.name ? p.city : null, p.state, p.country].filter(Boolean).join(', '),
          lon: f.geometry.coordinates[0],
          lat: f.geometry.coordinates[1],
        };
      });
      if (!results.length) searchError = 'No place by that name. Try a nearby town, or tap the map.';
    } catch {
      if (seq === searchSeq) searchError = 'Search is unreachable right now. You can still tap anywhere on the map.';
    } finally {
      if (seq === searchSeq) searching = false;
    }
  }

  function goResult(r: { name: string; detail: string; lat: number; lon: number }) {
    results = [];
    query = r.name;
    map?.flyTo({ center: [r.lon, r.lat], zoom: 12.5, duration: 2200, essential: true });
    setPin(r.lat, r.lon);
    pin = { lat: r.lat, lon: r.lon, name: r.name, detail: r.detail, place: null };
  }

  function nearMe() {
    if (!navigator.geolocation) return;
    locating = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locating = false;
        const { latitude: lat, longitude: lon } = pos.coords;
        map?.flyTo({ center: [lon, lat], zoom: 13, duration: 2200, essential: true });
        setPin(lat, lon);
      },
      () => {
        locating = false;
        searchError = 'Your location is not available. Search for a place or tap the map instead.';
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }

  onMount(() => {
    try {
      map = new maplibregl.Map({
        container: mapEl,
        style: mapStyle(),
        center: [8, 32],
        zoom: 1.4,
        attributionControl: false,
        maxPitch: 60,
      });
    } catch {
      mapFailed = true;
      return;
    }
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showZoom: false }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
    map.on('load', () => {
      if (!map) return;
      mapEl.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      map.addSource('answering', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: PLACES.map((p) => ({ type: 'Feature', properties: { id: p.id, name: p.name }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
        },
      });
      map.addLayer({
        id: 'answering-dot',
        type: 'circle',
        source: 'answering',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 3.5, 8, 6],
          'circle-color': getComputedStyle(document.documentElement).getPropertyValue('--red').trim(),
          'circle-stroke-color': getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: 'answering-name',
        type: 'symbol',
        source: 'answering',
        minzoom: 3,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Italic'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top' },
        paint: {
          'text-color': getComputedStyle(document.documentElement).getPropertyValue('--red').trim(),
          'text-halo-color': getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
          'text-halo-width': 1.4,
        },
      });
    });
    map.on('click', (e: maplibregl.MapMouseEvent) => {
      const hit = map?.queryRenderedFeatures(e.point, { layers: ['answering-dot'] }) ?? [];
      const id = hit[0]?.properties?.id;
      const p = id ? PLACES.find((x) => x.id === id) : null;
      if (p) choosePlace(p);
      else setPin(e.lngLat.lat, e.lngLat.lng);
    });
    map.on('error', () => {
      /* tiles that fail just stay blank */
    });
    return () => {
      map?.remove();
      map = null;
    };
  });
</script>

<div class="atlas">
  <div class="map" bind:this={mapEl} role="application" aria-label="Map of the world. Tap a spot to stand there."></div>
  {#if mapFailed}
    <p class="nomap">This browser could not draw the map (WebGL is off). Choose one of the places below.</p>
  {/if}

  <header class="title">
    <h1>Halloo</h1>
    <p class="epigraph"><em>“Halloo your name to the reverberate hills.”</em> <span class="who">Viola, in Twelfth Night</span></p>
  </header>

  <section class="sheet" class:open={sheetOpen} aria-label="Choose a spot">
    <button class="handle" onclick={() => (sheetOpen = !sheetOpen)} aria-expanded={sheetOpen} aria-label={sheetOpen ? 'Hide the list' : 'Show the list'}>
      <span></span>
    </button>

    {#if pin}
      <div class="pin">
        <h2>{pin.name ?? 'This spot'}</h2>
        <p class="detail">
          {#if pin.detail}{pin.detail}<br />{/if}
          <span class="num">{pin.lat.toFixed(4)}°, {pin.lon.toFixed(4)}°</span>
        </p>
        {#if pin.place}
          <p class="story">{pin.place.story}</p>
          {#if pin.place.sources.length}
            <p class="sources">
              Sources:
              {#each pin.place.sources as src, i (src.url)}{#if i > 0};{/if} <a href={src.url} target="_blank" rel="noopener">{src.title}</a>{/each}
            </p>
          {/if}
        {/if}
        <div class="actions">
          <button class="primary" onclick={standHere}>Stand here and call</button>
          <button class="quiet" onclick={() => { pin = null; marker?.remove(); marker = null; }}>Choose another spot</button>
        </div>
      </div>
    {:else}
      <div class="search">
        <label class="visually-hidden" for="q">Search any place on Earth</label>
        <input id="q" type="search" placeholder="Search any place on Earth" autocomplete="off" bind:value={query} oninput={onSearchInput} onkeydown={(e) => e.key === 'Enter' && search()} />
        <button class="quiet near" onclick={nearMe} disabled={locating}>{locating ? 'Finding you…' : 'Near me'}</button>
      </div>
      {#if searching}<p class="hint">Searching…</p>{/if}
      {#if searchError}<p class="hint">{searchError}</p>{/if}
      {#if results.length}
        <ul class="results">
          {#each results as r, i (i)}
            <li><button onclick={() => goResult(r)}><span class="rname">{r.name}</span><span class="rdetail">{r.detail}</span></button></li>
          {/each}
        </ul>
      {:else}
        <p class="hint">Tap anywhere with cliffs, canyons or tall buildings, or start with a place known for its echo.</p>
        {#each GROUPS as g (g.id)}
          <h2 class="listhead">{g.title}</h2>
          <ul class="places">
            {#each PLACES.filter((p) => p.group === g.id) as p (p.id)}
              <li>
                <button onclick={() => choosePlace(p)}>
                  <span class="pname">{p.name}</span>
                  <span class="pcountry">{p.country}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/each}
        <p class="about"><a href="#/about">How Halloo works, and what it can and cannot hear</a></p>
      {/if}
    {/if}
  </section>
</div>

<style>
  .atlas {
    position: absolute;
    inset: 0;
  }
  .map {
    position: absolute;
    inset: 0;
  }
  .nomap {
    position: absolute;
    top: 40%;
    left: 1rem;
    right: 1rem;
    text-align: center;
    color: var(--ink-2);
  }
  .title {
    position: absolute;
    top: calc(env(safe-area-inset-top, 0px) + 0.75rem);
    left: 1rem;
    right: 4rem;
    pointer-events: none;
  }
  h1 {
    margin: 0;
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s4);
    line-height: 1;
    letter-spacing: 0.005em;
    color: var(--ink);
    text-shadow: 0 0 12px var(--paper), 0 0 2px var(--paper);
  }
  .epigraph {
    margin: 0.35rem 0 0;
    max-width: 22rem;
    font-family: var(--serif);
    font-size: var(--s1);
    line-height: 1.25;
    color: var(--ink);
    text-shadow: 0 0 10px var(--paper), 0 0 2px var(--paper);
  }
  .who {
    display: block;
    font-family: var(--sans);
    font-size: var(--s-1);
    color: var(--ink-2);
    margin-top: 0.15rem;
  }
  .sheet {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 52vh;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--sheet);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
    box-shadow: var(--shadow-sheet);
    padding: 0 1rem calc(env(safe-area-inset-bottom, 0px) + 1rem);
    transform: translateY(calc(100% - 3.25rem));
    transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .sheet.open {
    transform: none;
  }
  .handle {
    display: block;
    width: 100%;
    height: 2rem;
    margin: 0 0 0.25rem;
    border: 0;
    background: none;
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .handle span {
    display: block;
    width: 2.75rem;
    height: 4px;
    margin: 0.75rem auto 0;
    border-radius: 2px;
    background: var(--ink-3);
    opacity: 0.6;
  }
  .search {
    display: flex;
    gap: 0.5rem;
  }
  input[type='search'] {
    flex: 1;
    min-width: 0;
    font-size: 1rem;
    padding: 0.7rem 0.9rem;
    border-radius: var(--radius-control);
    border: 1px solid var(--rule);
    background: var(--paper);
  }
  .hint {
    color: var(--ink-2);
    font-size: var(--s-1);
    margin: 0.75rem 0;
  }
  .listhead {
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s2);
    margin: 1rem 0 0.25rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .places li + li,
  .results li + li {
    border-top: 1px solid var(--rule);
  }
  .places button,
  .results button {
    display: flex;
    width: 100%;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.7rem 0.1rem;
    border: 0;
    background: none;
    text-align: left;
  }
  .pname {
    font-family: var(--serif);
    font-size: var(--s1);
  }
  .pcountry,
  .rdetail {
    color: var(--ink-2);
    font-size: var(--s-1);
    text-align: right;
  }
  .rname {
    font-weight: 500;
  }
  .pin h2 {
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s3);
    line-height: 1.1;
    margin: 0.2rem 0 0.4rem;
  }
  .detail {
    margin: 0;
    color: var(--ink-2);
  }
  .story {
    margin: 0.75rem 0 0;
    max-width: 38rem;
  }
  .sources {
    margin: 0.6rem 0 0;
    font-size: var(--s-1);
    color: var(--ink-2);
    max-width: 38rem;
  }
  .sources a {
    color: var(--ink-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  .primary {
    border: 0;
    border-radius: var(--radius-control);
    padding: 0.8rem 1.3rem;
    background: var(--ink);
    color: var(--paper);
    font-weight: 500;
    font-size: 1.05rem;
  }
  .quiet {
    border: 1px solid var(--rule);
    border-radius: var(--radius-control);
    padding: 0.7rem 1rem;
    background: transparent;
  }
  .near {
    white-space: nowrap;
  }
  .about {
    margin: 1rem 0 0.25rem;
    font-size: var(--s-1);
  }
  .about a {
    color: var(--ink-2);
  }
  :global(.stake) {
    color: var(--ink);
    cursor: default;
  }
  @media (min-width: 900px) {
    .sheet {
      top: 0;
      bottom: 0;
      right: auto;
      width: 380px;
      max-height: none;
      border-radius: 0;
      transform: none;
      padding-top: 8.5rem;
      box-shadow: 1px 0 0 var(--rule);
    }
    .handle {
      display: none;
    }
    .title {
      z-index: 2;
      right: auto;
      width: 350px;
    }
  }
</style>
