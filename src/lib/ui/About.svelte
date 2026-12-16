<script lang="ts">
  import { router } from '../router.svelte';
</script>

<article class="about">
  <nav>
    <a href="#/" onclick={(e) => { e.preventDefault(); router.go({ view: 'atlas' }); }}>Back to the map</a>
  </nav>

  <header>
    <h1>How Halloo works</h1>
    <p class="lede">Halloo lets you stand anywhere on Earth, call out, and hear what the land sends back. Every echo is worked out on your device from the real shape of the ground, at the speed of sound.</p>
  </header>

  <section>
    <h2>From a map to an echo</h2>
    <ol class="steps">
      <li>
        <h3>The ground</h3>
        <p>Halloo loads the elevation of a square of land about 12 km across, centred on your spot: fine detail within 1.5 km, coarser out to 6 km. In cities it adds every building from OpenStreetMap at its recorded height, so facades become walls. Lakes, forests, glaciers and bare rock each get their own surface.</p>
      </li>
      <li>
        <h3>The call goes out</h3>
        <p>It sends 4,096 rays out from your ears in every direction and marches them across the ground. Along each ray it keeps the steepest line of sight so far, so a ridge hides everything behind it, just as it blocks sound.</p>
      </li>
      <li>
        <h3>The land answers</h3>
        <p>Every patch of ground in sight that faces you returns some of the sound that reached it. A large, smooth face answers like a mirror: a crisp copy of your call, from the point where its surface squarely faces you. Rough or broken ground answers in a scatter that arrives smeared out, as a rumble. On the way out and back, the air absorbs the high notes. The echo from a cliff 2 km away crosses 4 km of air, which takes about 70 dB off a whistle but under 2 dB off a low hum: that is why distant echoes sound dull.</p>
        <p>Built surfaces (stone stairs, facades) are summed as pressure, the way physical optics does it, so their answers keep their phase: the off-axis parts of a wall cancel out, and a row of steps answers as a train of clicks. Natural ground is summed as energy, because its roughness scrambles the phase.</p>
      </li>
      <li>
        <h3>Two ears</h3>
        <p>Each answer reaches your two ears a fraction of a millisecond apart, and the far ear hears it a little muffled by your head. Halloo models both, so with headphones every echo comes from the right side.</p>
      </li>
      <li>
        <h3>Your call, answered</h3>
        <p>All of this becomes one recording of how the place responds to a single click, called an impulse response. Your call, from the microphone or one of the built-in ones, is played through it.</p>
      </li>
    </ol>
  </section>

  <section>
    <h2>Reading the picture</h2>
    <p>The blue line is your call: every point on it is the same travel time from you. Ground turns red once the sound has reached it and it has sent some back, and it flares when that answer arrives at your ears. The strip under the map shows how loud the returning sound is over time, with each distinct echo marked.</p>
  </section>

  <section>
    <h2>How loud is real?</h2>
    <p>Real echoes are faint. Even a perfect mirror 2 km away returns your shout about 90 dB quieter than your voice a metre from your mouth: on a still day you might just make it out. Halloo raises the echoes until the loudest one is clearly audible, and tells you by how much. Turn <em>Bring up faint echoes</em> off in Details to hear them at their true level, which is usually nothing at all.</p>
  </section>

  <section>
    <h2>What it checks</h2>
    <p>The engine is tested against cases with known answers:</p>
    <ul>
      <li>A wall at distance <i>d</i> must answer after exactly 2<i>d</i>/<i>c</i>, at the level of a mirror image of you, within half a decibel (in practice it agrees to a hundredth), whatever the grid size or number of rays.</li>
      <li>Rough rock, modelled as many small tilted faces, must return over a broad face the same total energy a mirror would.</li>
      <li>Nothing may come back from behind a wall.</li>
      <li>Air absorption must match the published tables of ISO 9613 at four temperatures and humidities.</li>
      <li>A narrow pillar must return less bass than a broad wall, as Fresnel diffraction predicts.</li>
      <li>A pyramid staircase of 91 steps must return a train of answers whose spacing widens as the steps climb, so its pitch falls. This is the bird-like chirp heard at the foot of El Castillo in Chichén Itzá.</li>
      <li>Built from published dimensions and set into the ground at Chichén Itzá, Halloo’s El Castillo answers a clap with a pitch that falls from about 1,080 Hz to about 520 Hz within 0.15 s. Published models of the real staircase give a chirp from 1,310 down to 922 Hz (Lubman) and a perceived pitch falling from 796 to 471 Hz (Bilsen). Nobody told the engine about chirps: it falls out of the steps.</li>
    </ul>
  </section>

  <section>
    <h2>What it cannot hear</h2>
    <ul>
      <li><b>Sheer cliffs are smoothed.</b> Elevation data comes in steps of 5 to 30 m, so a vertical wall appears as a steep slope. Halloo treats steep ground as a stack of small faces to make up for it, but real sheer walls often answer louder and cleaner than it predicts.</li>
      <li><b>One bounce only.</b> Echoes of echoes are not yet included: neither the flutter between two canyon walls nor the extra answer a wall gives where it meets level ground, which can make a street-level echo up to a few decibels louder.</li>
      <li><b>No sound over ridges.</b> Low notes bend over hilltops; Halloo treats every ridge as a hard edge.</li>
      <li><b>Still, even air.</b> Wind and layers of warm and cold air bend sound in reality. Halloo assumes calm air at 15 °C.</li>
      <li><b>Surfaces are estimates.</b> Their absorption and roughness come from typical values for rock, forest, grass, water and buildings, not from measurements of your spot. They set an echo's colour and strength, never its timing.</li>
      <li><b>Buildings are blocks.</b> Their heights come from OpenStreetMap and are sometimes guessed.</li>
      <li><b>Forests can look like hills.</b> In places the elevation data records the tops of trees rather than the ground, and Halloo treats that canopy as solid.</li>
    </ul>
  </section>

  <section>
    <h2>Privacy</h2>
    <p>Your voice never leaves your device. Halloo has no accounts, no cookies and no analytics. To draw and hear a place it fetches map and elevation tiles, and to find a place by name it sends your search to the Photon geocoder. Nothing else is sent anywhere.</p>
  </section>

  <section>
    <h2>Made from</h2>
    <ul class="credits">
      <li>Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, served by <a href="https://openfreemap.org">OpenFreeMap</a> in the <a href="https://openmaptiles.org">OpenMapTiles</a> schema.</li>
      <li>Elevation from <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen), built from SRTM, NED, EU-DEM, ETOPO and other public data.</li>
      <li>Place search by <a href="https://photon.komoot.io">Photon</a> (Komoot).</li>
      <li>Drawn with <a href="https://maplibre.org">MapLibre</a> and <a href="https://threejs.org">three.js</a>.</li>
      <li>Type: IM Fell English by Igino Marini, from the Fell types cut for Oxford in the 1670s; Alegreya Sans by Juan Pablo del Peral. Both under the SIL Open Font License.</li>
      <li>The name comes from Viola in <i>Twelfth Night</i> (I.v): “Halloo your name to the reverberate hills, / And make the babbling gossip of the air / Cry out”.</li>
    </ul>
    <p>Halloo is free and open source. <a href="https://github.com/NickCason/halloo">Read the code</a>.</p>
  </section>
</article>

<style>
  .about {
    position: absolute;
    inset: 0;
    overflow: auto;
    padding: calc(env(safe-area-inset-top, 0px) + 1rem) 1.25rem calc(env(safe-area-inset-bottom, 0px) + 3rem);
    background: var(--paper);
    color: var(--ink);
  }
  .about > * {
    max-width: 40rem;
    margin-left: auto;
    margin-right: auto;
  }
  nav a {
    color: var(--ink-2);
  }
  h1 {
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s4);
    line-height: 1.05;
    margin: 1.5rem 0 0.75rem;
  }
  .lede {
    font-size: var(--s1);
    line-height: 1.4;
    margin: 0 0 2rem;
  }
  h2 {
    font-family: var(--serif);
    font-weight: 400;
    font-size: var(--s2);
    margin: 2.25rem 0 0.5rem;
  }
  h3 {
    font-size: 1.05rem;
    margin: 0 0 0.2rem;
  }
  p,
  li {
    line-height: 1.55;
  }
  .steps {
    padding-left: 1.4rem;
  }
  .steps li {
    margin-bottom: 1rem;
  }
  .steps li::marker {
    font-family: var(--serif);
    color: var(--blue);
  }
  ul {
    padding-left: 1.2rem;
  }
  ul li {
    margin-bottom: 0.5rem;
  }
  a {
    color: var(--blue);
  }
  .credits {
    font-size: var(--s-1);
    color: var(--ink-2);
  }
</style>
