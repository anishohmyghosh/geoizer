# Geoizer

**Every place on Earth is an instrument.** Drop a pin anywhere and Geoizer builds a synthesizer from what's really there. That means eight years of satellite imagery, the shape of the land, the air, the water, the wildlife and the city around it.

**Live:** https://anishohmyghosh.github.io/geoizer/

It runs entirely in the browser with free, keyless public data. Headphones recommended.

## How to use it
1. **Globe:** click anywhere to play that place, or start from one of the suggestions.
2. **Terrain Wavetable:**
   - The local view (the pinned square from above) sits next to the land drawn as 64 stacked waveforms. Drag on the local view to choose which west→east slice plays.
   - **Terrain** tab: position, scan, speed, warp, smooth, detune, octave, contour, sensitivity.
   - **History** tab: play the years 2016–2024 and switch satellite detection (ground classes) on or off.
   - The Place ↔ Terrain slider blends what the satellite sees with the shape of the land.
3. **Context Texture:**
   - Land / Life / Air / Water tabs, each with a macro.
   - Every connection is listed with its live activity, value, destination, depth and mute. Hold a coloured dot to hear that layer alone.
4. **Performance:**
   - Play with the mouse, the letters printed on the keys, or a MIDI controller. ◀ ▶ or Z / X changes octave.
   - The scale menu follows the place (Auto) or can be set yourself.
   - Click the breath | BPM readout to change tempo and breath.

**REC** captures what you play. **PRODUCE** arranges and records a 2½-minute piece from the place. Either way, you review the take before downloading it as a WAV. Hover any control and the header explains it.

## One data type, one synth parameter
Every data source drives exactly one parameter, chosen for a real-world parallel. The full list, with live values and depth sliders, is in the app's **Context Texture** panel (All 32 connections).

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
- `js/terrain.js`: elevation tiles → height grid → band-limited wavetable (7 mip levels) and transient detection, plus the inline AudioWorklets (wavetable oscillator with warp/smooth, bit-crusher)
- `js/earth.js`: air quality, marine, flood, USGS, iNaturalist, OpenStreetMap, Black Marble
- `js/synth.js`: Web Audio engine, the 1:1 connection map (`GZ.CONN`), macros, keys
- `js/app.js`: the UI: globe, local view and wavetable drawing, terrain/history tabs, context-texture table, knobs, keyboard/MIDI, recording and the produce arrangement
- `styles.css`: one stylesheet, sectioned to match the layout

## Data credits
Sentinel-2 cloudless © EOX IT Services GmbH (contains modified Copernicus Sentinel data) · AWS Terrain Tiles (Mapzen/Tilezen) · NASA MODIS MOD13Q1 via ORNL DAAC · Open-Meteo (archive, CAMS air quality, marine, GloFAS flood) · USGS Earthquake Hazards · iNaturalist · © OpenStreetMap contributors (Overpass) · NASA Black Marble via GIBS · BigDataCloud · Esri reference labels.

Ground types are estimated from visible colour, so clouds can read as ice and shadows as water.

Built with Claude Code.
