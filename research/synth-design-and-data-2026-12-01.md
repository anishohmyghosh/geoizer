# Synth design + free Earth data: research brief (2026-12-01)

## What makes Serum / Vital feel intuitive
Most of this comes from user forums and reviews. None of it is from controlled studies.
- **You can see what's modulating what.**
  - A KVR user: Serum's "presentation is elegant and I can tell at a glance what is modulating what". Shaping curves, then dragging them onto a knob, was "instantly intuitive".
  - Serum shows modulation depth on the knob it's routed to. In Vital, every routing gets a visual cue.
- **Direct manipulation.**
  - In Serum, you drag a modulator's handle onto a control, and Alt-drag sets the depth (MusicRadar).
  - Vital previews the sound of a connection "before you drop" it (Synthtopia).
- **Animated, real-time displays.**
  - Vital animates the wavetable, filter, LFO, envelope and modulation, with motion blur so fast modulation stays readable.
  - A Vital forum post says the visuals "give you a clearer sense and understanding of what's going on".
- **Macros.** Serum's 4 macros each move several controls at once.
- **Complaints.** People object to subscription tiers, too few presets at launch, and hardware-emulation layouts that are awkward with a mouse (VI-Control).

## What makes a wavetable synth like Serum or Vital technically possible
- **Single-cycle frames** stored as power-of-two tables. Earlevel derives 2048 samples per frame: 368 harmonics for a 40 Hz base, ×2 for Nyquist, ×2 again for headroom, rounded up.
- **Mipmapping.** Each table gets band-limited copies (FFT, zero the bins above Nyquist, inverse FFT), roughly one per octave, chosen by pitch. The top table is always a sine.
- **Trade-off.** Switching between copies changes the top harmonics. The fixes are oversampling the oscillator and decimating its output, or a crossover around sample rate / 3 (Earlevel).
- **Interpolation.** Linear interpolation is usual. Aliasing returns if the table is critically sampled.
- **Vital** adds spectral and phase "warp" (it edits the frame in the frequency domain), efficient unison, and drag-and-drop modulation.

## What Geoizer does now (changes made from this research)
- **Blend** knob (Place ↔ Terrain), an equal-power crossfade of the ambient layers and the keys voice. It lives in the dock and the Terrain panel, kept in sync. This replaced the Place / Terrain / Both buttons.
- **Contour.** Transients no longer make drum sounds. They drive a shared accent signal: rises open the filters, drops darken them (±1800 cents), and both nudge the table position. It affects the Ridge drone and every held note.
- **Live modulation dot** on the Position knob, showing where Scan has moved it right now (Serum/Vital-style).
- **Hover info line** in the dock (like Ableton's Info View): every knob explains itself in plain words.
- Plain-language captions. "Quantize hits" became **Lock to beat**.

## Free data, verified from a file:// page (2026-12-01, fetch from headless Chrome)
| Source | Works from the browser | Data |
|---|---|---|
| Open-Meteo Air Quality (CAMS) | yes | methane, CO₂, PM2.5, PM10, NO₂, O₃, SO₂, CO, dust, aerosol depth, UV, pollen, US/EU AQI |
| Open-Meteo Marine | yes | wave height, period, direction, swell, sea surface temperature |
| Open-Meteo Flood (GloFAS) | yes | daily river discharge |
| Open-Meteo Archive (already used) | yes | temperature, rain, wind, cloud, snow, 1940 onward |
| USGS earthquakes | yes | quakes near the pin: magnitude, depth, time |
| GBIF | yes | species occurrence records |
| iNaturalist | yes | species counts, including birds and frogs |
| Overpass (OpenStreetMap) | yes | roads, rails, buildings, rivers, parks |
| NASA GIBS WMTS | yes (ACAO *) | night lights (Black Marble), fires, snow, NO₂ imagery tiles |
| OpenAQ | no (its FAQ says browser CORS is blocked) | ground-station PM data |

## Data → sound ideas
Each idea is a modulation source or a part of the arrangement, not a new layer of noise.
- **Methane / CO₂ → "pressure"**
  - Slow detune drift and a beating chorus between voices. More methane gives more unrest.
  - It's the only data here that should sound uncomfortable. Use it honestly, and don't make it pretty.
- **PM2.5 / NO₂ / dust → haze**
  - Lowpass on the master plus grain in the reverb. Dirty air sounds literally muffled.
  - Show the AQI number on screen.
- **Ozone / UV → brightness and shimmer** on the top octave.
- **Night lights (Black Marble) → a human-presence layer**, as a second wavetable read from the light map. Dark wilderness gives near-silence, cities a dense glow.
- **River discharge → the tempo of the Flow layer** and the length of the delay feedback. Floods surge.
- **Waves (marine) → a swell LFO.** Coasts and open ocean finally make sound: wave period sets the LFO rate and height sets its depth. This turns the ocean silence into the sea's own rhythm.
- **Earthquakes → rare sub-bass events and an envelope**, by magnitude and depth, quantized to the bar. Realistically these happen weeks apart, so replay a year of them compressed into the drift.
- **Species (iNaturalist / GBIF) → which birdsong or insect samples play.** Biophony already has an SNR-filtered library, so it could share samples. Species count → density.
- **OSM roads and rail → the Grid layer's rhythm pattern**, read from the actual street geometry instead of random steps.
- **Fires (GIBS / VIIRS) → crackle bursts.**
- **Pollen → seasonal sparkle.**

## Full production (what "a whole track from a pin" could be)
1. **Sources → macros.** Group everything into 4 macro knobs with plain names, like Serum's 4 macros: **Land** (terrain blend), **Life** (vegetation, species), **Air** (methane, PM, ozone), **Water** (rain, rivers, waves). Each is modulated by its data, and you can override any of them.
2. **Modulation matrix view.** A Vital-style list of every data → sound link with a depth slider, plus a live meter showing what the data is doing right now.
3. **Arrangement.** "Produce" renders a track by walking time:
   - Years drift across verses.
   - Seasons (hourly or daily data) become the bar-level motion.
   - Sections: intro is terrain only, then place layers enter, then air and water, and the outro is a low-data fade.
4. **Render.** Offline WAV plus stems (OfflineAudioContext, as in the biophony-short pipeline) and a MIDI export of the played and generated notes.
5. **Visuals.** A 4:5 video render of the globe, terrain panel and scopes with captions saying what each sound is. The biophony-short pipeline already does this.
6. **Credits panel** for every data source (CAMS / Open-Meteo, ECMWF, USGS, GBIF, iNat, OSM, NASA GIBS, EOX, AWS Terrain Tiles).

## Open questions for Anish
- Should air-quality data be allowed to make places sound worse? This is honest sonification, but it's a design choice.
- Which of the 4 macros to build first.

## Sources
- KVR Serum UI comments: https://www.kvraudio.com/forum/viewtopic.php?p=8899217 , https://www.kvraudio.com/forum/viewtopic.php?p=8059223
- Synthtopia on Vital: https://www.synthtopia.com/content/2020/11/21/new-software-synthesizer-vital-designed-to-let-you-warp-waves-in-new-ways/
- Vital forum: https://forum.vital.audio/t/vital-by-design-will-make-a-generation-of-better-sound-designers/5641
- MusicRadar, Serum modulation: https://www.musicradar.com/how-to/how-to-understand-xfer-records-serums-modulation-setup
- Ableton x Steve Duda: https://www.ableton.com/en/blog/teaching-yourself-make-music-software-steve-duda-conversation/
- EDM Prod, Duda episode: https://www.edmprod.com/episode-157-steve-duda/
- Earlevel wavetable oscillator series: https://www.earlevel.com/main/2012/05/03/a-wavetable-oscillator-part-1/ , https://www.earlevel.com/main/2012/05/08/a-wavetable-oscillator-part-2/
- Wavetable aliasing threads: https://forum.juce.com/t/wavetable-synthesis-producing-artifacts-at-high-frequencies-how-to-fix-this-aliasing/34824 , https://electricdruid.net/?p=224
- VI-Control, synth GUI thread: https://vi-control.net/community/threads/which-synth-gui-approach-do-you-prefer-examples-inside.162989/
- Open-Meteo Air Quality: https://open-meteo.com/en/docs/air-quality-api
- OpenAQ FAQ (CORS): https://docs.openaq.org/about/faq
- Sonification review (Frontiers 2022): https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2022.1020102/pdf
- Photosynthesiser thesis (Plymouth): https://pearl.plymouth.ac.uk/bitstream/10026.1/16182/1/2020BRAND10513433RESM.pdf
- ESCaper (ICAD 2015): https://eprints-gro.gold.ac.uk/17365/1/WolfGlinerFiebrink_ICAD2015%20%281%29.pdf
