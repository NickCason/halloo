# Halloo

**Call out anywhere on Earth and hear the land answer.**

> Halloo your name to the reverberate hills,
> And make the babbling gossip of the air
> Cry out
>
> Viola, *Twelfth Night* I.v

Halloo is a free web app. Pick any spot on the planet (a canyon rim, a fjord, a city street), call out with your own voice or a built-in call, and hear the echoes that place would send back. Every echo is worked out on your device from the real shape of the ground and the real buildings, at the speed of sound.

**Open it: https://nickcason.github.io/halloo/**

![The relief of Yosemite Valley seen from behind Glacier Point, with a blue line of sound sweeping out across it](public/og.png)

## What you see and hear

- **The blue line** is your call: every point on it is the same travel time from you.
- **Red ground** is ground that answers. It is inked once the sound reaches it and flares when its answer reaches your ears.
- **The strip** under the map is the answer on paper: how loud the returning sound is over time, with each distinct echo marked.
- **With headphones**, each echo comes from its own side.
- **Live**: with headphones on, talk and hear the place answer in real time.

## How it works

1. **The ground.** Elevation from [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) for a square about 12 km across. The fine detail covers 1.5 km around you; in cities, every building from OpenStreetMap is added at its recorded height. Lakes, forests, glaciers and bare rock each get their own surface.
2. **Line of sight.** 4,096 rays march out across the height grid. Along each ray the steepest sight-line so far hides whatever lies behind it.
3. **Reflection.** Every visible patch facing you returns sound in three ways:
   - mirror-like, estimated with a Gaussian receiver about one Fresnel zone wide, which sums to exactly the image-source echo over a large flat face;
   - as a rough-mirror lobe (Beckmann microfacets), for broken rock;
   - diffusely (Lambert's law), suppressed at grazing angles where rough ground throws sound onward, not back.
4. **Air and ears.** Air absorption per octave band follows ISO 9613-1. Each ear gets its own arrival time and head shadow, from the Woodworth and Brown–Duda spherical-head models.
5. **Sound.** Mirror-like energy becomes coherent impulses, band by band, with zero-phase filters. Diffuse energy becomes noise shaped in time and frequency. Your call is played through the resulting impulse response.

The work is shared across a pool of Web Workers. A typical spot (about 30 km² of land in sight, 8 million surface samples) is ready in a few seconds.

## Checked against physics

`npx vitest run` runs the engine against cases with known answers:

- A wall at distance *d* answers after exactly 2*d*/*c*, at the image-source level, within 0.5 dB (it agrees to 0.01 dB at grid steps from 0.25 to 1 m). Nothing comes back from behind it.
- Air absorption matches the ISO 9613 tables at four temperatures and humidities.
- A narrow pillar returns less bass than a broad wall, as Fresnel diffraction predicts.
- Rough rock (Beckmann facets) returns over a broad face the same total energy a mirror would, within 1.5 dB.
- A 91-step pyramid staircase answers riser by riser at the times its geometry predicts, and the spacing widens as the steps climb. That widening spacing is the falling chirp heard at El Castillo, Chichén Itzá.
- Splitting the rays across threads changes nothing.

## Limits

Elevation data smooths sheer cliffs into steep slopes, so real vertical walls often answer louder than Halloo predicts. Only first reflections are modelled: echoes of echoes are not yet, including the extra answer from the corner where a wall meets level ground (up to a few dB at street level). Sound does not bend over ridges here, and the air is taken as still, at 15 °C. Surface properties are typical values, not measurements of your spot. The in-app *How it works* page says more.

## Privacy

Your voice never leaves your device. There are no accounts, cookies or analytics. The only network requests are for map and elevation tiles, and, when you search, to the [Photon](https://photon.komoot.io) geocoder.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173/halloo/
npx vitest run     # physics tests
npm run build
```

End-to-end checks drive the real app in Chromium and WebKit (an iPhone 13 profile) with a fake microphone. They serve every tile from recorded fixtures (`RECORD=1` captures them once):

```sh
npx vite preview --port 4287 &
node tools/e2e.mjs                 # Chromium: atlas, calls, your voice, live, details, about, axe
BROWSER=webkit node tools/e2e.mjs  # WebKit, including an iPhone 13 profile
```

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), served by [OpenFreeMap](https://openfreemap.org) in the [OpenMapTiles](https://openmaptiles.org) schema. Elevation from AWS Terrain Tiles (Mapzen), built from SRTM, NED, EU-DEM, ETOPO and other public data. Place search by Photon (Komoot). Drawn with [MapLibre](https://maplibre.org) and [three.js](https://threejs.org). Type: IM Fell English (Igino Marini) and Alegreya Sans (Juan Pablo del Peral), SIL Open Font License.

MIT licensed.
