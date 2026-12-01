# Geoizer

**Every place on Earth is an instrument.** Drop a pin anywhere and Geoizer builds a synthesizer from what's really there. That means eight years of satellite imagery, the shape of the land, the air, the water, the wildlife and the city around it.

**Live:** https://anishohmyghosh.github.io/geoizer/

It runs entirely in the browser with free, keyless public data. Headphones recommended.

## How to use it
1. **Pick a place** on the globe, or start from one of the suggestions.
2. **What it reads.** The satellite view, the year slider, the height map and the land as waveforms. Click Key, Mood, Space, BPM or Breath to see why each was chosen and to set it yourself. Flip the strip to **Wavetable** to shape the terrain oscillator.
3. **How it sounds.** Four macros (Land, Life, Air, Water), a Place ↔ Terrain blend, and ten layers. Hold a layer's dot to hear it alone.

Play the keys with your mouse, your computer keyboard (A W S E D F T G Y H U J K) or a MIDI controller. **Record** captures what you play. **Produce track** arranges and records a 2½-minute piece from the place. Either way, you review the take before downloading it as a WAV.

## One data type, one synth parameter
Every data source drives exactly one parameter, chosen for a real-world parallel. The full list, with live values and depth sliders, is in the app's **Connections** drawer.

| Data | Synth parameter |
|---|---|
| Elevation profile (W→E slice) | Wavetable shape (64 frames, N→S) |
| Cliffs & slopes (onset detection) | Filter envelope ("Contour") |
| Ice · bare rock · ground texture | Glass partials · saturation · chime rate |
| Earthquakes (USGS, past year) | Deep rumble texture |
| Vegetation · plant health (NDVI) | Canopy voices · scale mode and breath |
| Birds · insects · amphibians (iNaturalist) | Chirps · trill rate · croaks |
| Built area · city colour · roads · rail | Pulse level · FM timbre · step pattern · long low tones |
| Night lights (NASA Black Marble) | Glow pad |
| PM2.5 · NO₂ · dust | Noise floor · distortion · bit-crush |
| Methane · CO₂ · ozone · UV | Chorus depth · drift rate · resonance · high shelf |
| Temperature · rainfall | Key and tempo · reverb |
| Wave height · wave period · rivers | Swell depth · swell LFO rate · delay feedback |

## Code
Plain HTML, CSS and classic scripts, so it opens straight from `index.html` with no build step. `#lat,lon` in the URL opens a pin.

- `js/data.js`: satellite imagery (EOX Sentinel-2 cloudless), ground classes, MODIS NDVI, Open-Meteo climate, place names
- `js/terrain.js`: elevation tiles → height grid → band-limited wavetable (7 mip levels) and transient detection. It also holds the inline AudioWorklets (wavetable oscillator with warp/smooth, bit-crusher).
- `js/earth.js`: air quality, marine, flood, USGS, iNaturalist, OpenStreetMap, Black Marble
- `js/synth.js`: Web Audio engine, the 1:1 connection map (`GZ.CONN`), macros, keys
- `js/app.js`: globe, panels, knobs, keyboard/MIDI, recording and the produce arrangement

## Data credits
Sentinel-2 cloudless © EOX IT Services GmbH (contains modified Copernicus Sentinel data) · AWS Terrain Tiles (Mapzen/Tilezen) · NASA MODIS MOD13Q1 via ORNL DAAC · Open-Meteo (archive, CAMS air quality, marine, GloFAS flood) · USGS Earthquake Hazards · iNaturalist · © OpenStreetMap contributors (Overpass) · NASA Black Marble via GIBS · BigDataCloud · Esri reference labels.

Ground types are estimated from visible colour, so clouds can read as ice and shadows as water.

Built with Claude Code.
