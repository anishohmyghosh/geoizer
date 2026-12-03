/* Geoizer synth (Web Audio).
   Ambient engine: one layer per thing the place has (Ridge = the terrain wavetable, Glass, Flow, Canopy,
   Bedrock, Grid, Spark, Swell, Critters, Glow), plus key / scale / tempo / breath from climate and plant
   health. GZ.CONN is the 1:1 map: every data type drives exactly one synth parameter, scaled by its depth
   and its group macro (Land, Life, Air, Water). Keys: a voice mixed from the place's layers and the terrain
   wavetable. Master: air-quality dirt chain → chorus → filter → air shelf → compressor. Open ocean plays only the swell. */
(function () {
  const GZ = (window.GZ = window.GZ || {});
  let A = null, dirt = null, recDest = null, amb, ambFx, bus, breathAmp, breathLfo, breathDepth, mFilter, comp, master, verb, wet, dl, fb, noiseBuf, keyBus, keySend, shaper;
  let playing = false, solo = null;
  let wtReady = false, posSrc = null, warpSrc = null, smoothSrc = null, accent = null, accentCents = null, TER = null, WT = null, TR = null, terAmt = 0;
  const TC = (GZ.terrainCtl = { pos: 0.5, scan: 0.35, rate: 1, warp: 0, smooth: 0, detune: 0.3, oct: 0, sens: 0.7, quant: true, contour: 0.6, blend: 0.5 });
  const P = { root: 146.83, scale: [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26], tempo: 84, breath: 0.12 };
  const SCALES = {
    bright: [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24],   // lydian: thriving
    warm: [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31, 33],    // major pentatonic: steady
    dusk: [0, 2, 3, 7, 8, 12, 14, 15, 19, 20, 24, 26, 27, 31, 32],    // minor/phrygian colour: stressed
    still: [0, 5, 7, 10, 12, 17, 19, 22, 24, 29, 31, 34, 36, 41, 43],  // open fourths: little life
  };
  const ROOTS = [110, 116.54, 123.47, 130.81, 138.59, 146.83, 155.56, 164.81, 174.61, 185, 196]; // A2..G3
  const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const note = (i, oct = 0) => P.root * Math.pow(2, (P.scale[Math.max(0, Math.min(P.scale.length - 1, i))] + 12 * oct) / 12);
  const T = () => A.currentTime;
  const glide = (param, v, k = 0.6) => param.setTargetAtTime(v, T(), k);
  const hzTxt = v => (v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz');
  const pct = v => Math.round(v * 100) + '%';
  const db = g => (g <= 0.0001 ? '−∞ dB' : (20 * Math.log10(g)).toFixed(0) + ' dB');
  let F = null, E = {};
  const silent = () => !F || F.ocean;
  const clamp01 = v => Math.max(0, Math.min(1, v));

  /* ---------- the 1:1 map: every data type drives exactly one synth parameter ----------
     depth (per link) × macro (per group) scales how strongly the data acts. n = the data, normalised 0..1. */
  GZ.MACROS = { land: 1, life: 1, air: 1, water: 1 };
  const C = (id, group, data, synth, why, fixed) => ({ id, group, data, synth, why, fixed: !!fixed, depth: 1, n: 0, txt: '—', has: false });
  GZ.CONN = [
    C('elev', 'land', 'Elevation profile', 'Wavetable shape', 'the land’s west→east cross-section is drawn as the waveform', true),
    C('relief', 'land', 'Relief', 'Ridge oscillator level', 'more height difference = a louder terrain oscillator'),
    C('cliff', 'land', 'Cliffs & slopes', 'Filter envelope (Contour)', 'a sudden rise is a transient: it opens the filter'),
    C('ice', 'land', 'Ice & snow', 'Glass partials', 'cold, reflective ground rings like glass'),
    C('bare', 'land', 'Bare rock & soil', 'Saturation drive', 'raw ground = raw, gritty drive'),
    C('tex', 'land', 'Ground texture', 'Chime trigger rate', 'rougher ground triggers more often'),
    C('quake', 'land', 'Earthquakes (1 yr, 150 km)', 'Deep rumble texture', 'the ground moving = a slow low swell; magnitude = size, depth = darkness'),
    C('veg', 'life', 'Vegetation cover', 'Canopy oscillators', 'more plants = more warm voices'),
    C('health', 'life', 'Plant health (NDVI)', 'Scale mode + breath', 'thriving = bright lydian, slow breath; stressed = minor', true),
    C('birds', 'life', 'Bird species', 'Chirp voices', 'each species adds to the high chirping voice pool'),
    C('insects', 'life', 'Insect species', 'Trill (AM) rate', 'insects buzz: more species = faster, louder amplitude trill'),
    C('frogs', 'life', 'Amphibian species', 'Croak pulses', 'low pulsed calls'),
    C('built', 'life', 'Built surfaces', 'Sequencer level', 'cities pulse'),
    C('roads', 'life', 'Road network', 'Sequencer step pattern', 'road density = how many of the 16 steps fire (Euclidean)'),
    C('rail', 'life', 'Railways', 'Long low tones', 'trains pass as long, low, regular tones'),
    C('cLum', 'life', 'City brightness', 'Grid waveform', 'pale concrete rings square and bright, dark asphalt is soft and round'),
    C('cWarm', 'life', 'City warmth (roof colour)', 'Grid FM ratio', 'warm terracotta = woody 1:1, cool glass and steel = bell-like 3.5:1'),
    C('cSat', 'life', 'City colourfulness', 'Grid FM depth', 'more colour = a richer tone'),
    C('lights', 'life', 'Night lights', 'Glow pad brightness', 'human light at night = a glowing pad'),
    C('pm', 'air', 'PM2.5 particles', 'Noise floor (grain)', 'particles in the air = particles in the sound'),
    C('no2', 'air', 'Nitrogen dioxide', 'Distortion drive', 'combustion gas → saturated, burnt tone'),
    C('dust', 'air', 'Dust', 'Bit crush', 'coarse particles = coarse resolution'),
    C('ch4', 'air', 'Methane', 'Chorus depth (detune)', 'a heat-trapping gas → unstable, beating tuning'),
    C('co2', 'air', 'Carbon dioxide', 'Pitch drift rate', 'more CO₂ = the pitch wobbles faster'),
    C('o3', 'air', 'Ozone', 'Filter resonance', 'a sharp gas → a sharp resonant peak'),
    C('uv', 'air', 'UV index', 'Air band (high shelf)', 'more sunlight = more top-end air'),
    C('temp', 'air', 'Temperature', 'Key + tempo', 'heat raises the key and the tempo', true),
    C('water', 'water', 'Water cover', 'Flow level', 'open water = flowing filtered noise'),
    C('rain', 'water', 'Rainfall', 'Reverb size', 'wet places get a wetter room'),
    C('waveh', 'water', 'Wave height', 'Swell depth', 'bigger waves = deeper swell'),
    C('wavep', 'water', 'Wave period', 'Swell LFO rate', 'a wave period is an oscillation period: it becomes the LFO'),
    C('river', 'water', 'River discharge', 'Delay feedback', 'water flowing on = sound flowing back'),
  ];
  const CN = Object.fromEntries(GZ.CONN.map(c => [c.id, c]));
  const dep = id => { const c = CN[id]; return c.depth * GZ.MACROS[c.group]; };     // how much this link acts right now
  const act = id => (CN[id].has ? CN[id].n * dep(id) : 0);                          // data × depth × macro
  const LINK = GZ.LINK = { glass: 'ice', flow: 'water', canopy: 'veg', bedrock: 'bare', grid: 'built', spark: 'tex', ridge: 'relief', swell: 'waveh', critters: null, glow: 'lights' };
  const GROUP = { glass: 'land', flow: 'water', canopy: 'life', bedrock: 'land', grid: 'life', spark: 'land', ridge: 'land', swell: 'water', critters: 'life', glow: 'life' };
  GZ.setMacro = (k, v) => { GZ.MACROS[k] = v; applyEarthFx(); GZ.refresh(); };
  GZ.setDepth = (id, v) => { CN[id].depth = v; applyEarthFx(); GZ.refresh(); };

  function impulse(sec, decay) {
    const L = Math.floor(A.sampleRate * sec), b = A.createBuffer(2, L, A.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < L; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, decay); }
    return b;
  }

  /* ---------- layer base: filter -> out -> pan -> analyser -> ambient bus, + reverb send ---------- */
  function layer(id, name, color, source) {
    const L = { id, name, color, source, level: 1, tone: 0, res: 0, pan: 0, space: 0.5, mute: false, amount: 0, readout: [] };
    L.build = () => {
      L.filt = A.createBiquadFilter(); L.filt.type = 'lowpass'; L.filt.frequency.value = 3000; L.filt.Q.value = 0.5;
      L.out = A.createGain(); L.out.gain.value = 0;
      L.panner = A.createStereoPanner();
      L.an = A.createAnalyser(); L.an.fftSize = 1024; L.an.smoothingTimeConstant = 0.6;
      L.filt.connect(L.out); L.out.connect(L.panner); L.panner.connect(L.an); L.an.connect(amb);
      L.send = A.createGain(); L.send.gain.value = 0.5; L.panner.connect(L.send); L.send.connect(ambFx);
    };
    L.common = baseQ => {
      glide(L.panner.pan, L.pan, 0.2); glide(L.send.gain, L.space * 1.4, 0.3);
      glide(L.filt.Q, baseQ + L.res * 14, 0.3);
    };
    L.gain = g => {
      const off = L.mute || !F || (F.ocean && !(L.oceanOk && CN.waveh.has));
      const k = LINK[L.id] ? CN[LINK[L.id]].depth * GZ.MACROS[CN[LINK[L.id]].group] : GZ.MACROS[GROUP[L.id]];
      L.g = off || (solo && solo !== L.id) ? 0 : g * L.level * k * (L.id === 'ridge' ? GZ.mixT() : GZ.mixP()); glide(L.out.gain, L.g, solo ? 0.08 : 0.5);
    };
    return L;
  }

  /* 1. GLASS · ice & snow */
  const glass = layer('glass', 'Glass', '#d9f1ff', 'Ice & snow');
  glass.make = () => {
    glass.voices = [0, 1, 2, 3].map(v => {
      const g = A.createGain(); g.gain.value = 0.25; g.connect(glass.filt);
      const parts = [1, 2.76, 5.4].map((r, k) => {
        const o = A.createOscillator(); o.type = k ? 'sine' : 'triangle';
        const pg = A.createGain(); pg.gain.value = [0.5, 0.12, 0.04][k]; o.connect(pg).connect(g); o.start(); return { o, r, pg };
      });
      const lfo = A.createOscillator(), lg = A.createGain(); lfo.frequency.value = 0.06 + v * 0.027; lg.gain.value = 4; lfo.connect(lg); parts.forEach(p => lg.connect(p.o.detune)); lfo.start();
      return parts;
    });
  };
  glass.update = f => {
    const ice = f.ice, oct = ice > 0.45 ? 2 : 1, shimmer = 0.04 + ice * 0.3, cut = Math.min(16000, 1600 + ice * 6000 + glass.tone * 3500);
    glass.voices.forEach((parts, i) => parts.forEach(p => {
      glide(p.o.frequency, note(2 + i * 2, oct) * p.r, 0.9);
      if (p.r > 1) glide(p.pg.gain, p.r < 3 ? shimmer : 0.01 + ice * 0.14, 0.9);
    }));
    glide(glass.filt.frequency, cut); glass.common(0.5);
    glass.amount = ice; glass.gain(0.11 * Math.pow(ice, 0.65));
    glass.readout = [['Ice & snow', pct(ice)], ['Loudness', db(glass.g)], ['Shimmer partials', shimmer.toFixed(2)], ['Register', '+' + oct + ' oct'], ['Filter', hzTxt(cut)]];
  };

  /* 2. FLOW · water: a burbling stream over a deep, slow synth (not wind) */
  const flow = layer('flow', 'Flow', '#4cc7d6', 'Water');
  flow.make = () => {
    const src = A.createBufferSource(); src.buffer = noiseBuf; src.loop = true; src.start();
    flow.bp = A.createBiquadFilter(); flow.bp.type = 'bandpass'; flow.bp.frequency.value = 900; flow.bp.Q.value = 4;
    // bubbling: very slow random signals wander the band's centre, like water over stones
    [[0.004, 520], [0.03, 220]].forEach(([rate, amt]) => { const m = A.createBufferSource(), g = A.createGain(); m.buffer = noiseBuf; m.loop = true; m.playbackRate.value = rate; g.gain.value = amt; m.connect(g).connect(flow.bp.frequency); m.start(0, Math.random() * 2); });
    flow.streamG = A.createGain(); flow.streamG.gain.value = 0.22; src.connect(flow.bp).connect(flow.streamG).connect(flow.filt);
    flow.deep = [1, 1.5, 2.002].map((r, k) => { const o = A.createOscillator(), g = A.createGain(); o.type = k === 2 ? 'triangle' : 'sine'; g.gain.value = [0.32, 0.18, 0.06][k]; o.connect(g); return { o, g, r }; });
    flow.deepG = A.createGain(); flow.deepG.gain.value = 0.6; flow.deep.forEach(v => { v.g.connect(flow.deepG); v.o.start(); });
    const lfo = A.createOscillator(), lg = A.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 0.25; lfo.connect(lg).connect(flow.deepG.gain); lfo.start();
    flow.deepG.connect(flow.filt);
  };
  flow.update = f => {
    flow.deep.forEach(v => glide(v.o.frequency, P.root * v.r, 1.2));
    glide(flow.bp.Q, 4 + flow.res * 10, 0.3);
    const cut = 1100 + flow.tone * 1200 + f.water * 900;
    glide(flow.filt.frequency, cut); flow.common(0.5);
    flow.amount = f.water; flow.gain(0.5 * Math.pow(f.water, 0.6));
    flow.readout = [['Water', pct(f.water)], ['Loudness', db(flow.g)], ['Stream band', '~900 Hz, wandering'], ['Deep voice', NOTE_NAMES[Math.round(12 * Math.log2(P.root / 16.3516)) % 12] + ' + fifth'], ['Filter', hzTxt(cut)]];
  };
  flow.tick = () => {
    if (F.water < 0.01 || flow.mute) return;
    if (Math.random() < 0.01 + F.water * 0.12) {             // an occasional soft droplet
      const t = T() + Math.random() * 0.2, o = A.createOscillator(), g = A.createGain(), fr = note(6 + Math.floor(Math.random() * 6), 2);
      o.frequency.setValueAtTime(fr * 1.3, t); o.frequency.exponentialRampToValueAtTime(fr, t + 0.06);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.025 * flow.level, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g).connect(flow.filt); o.start(t); o.stop(t + 0.45);
    }
  };

  /* 3. CANOPY · vegetation, filter follows plant health */
  const canopy = layer('canopy', 'Canopy', '#8fd16f', 'Vegetation');
  canopy.make = () => {
    canopy.voices = [0, 1, 2, 3].map(() => {
      const g = A.createGain(); g.gain.value = 0.22; g.connect(canopy.filt);
      return [-9, 8].map(dt => { const o = A.createOscillator(); o.type = 'sawtooth'; o.detune.value = dt; o.connect(g); o.start(); return o; });
    });
    canopy.lfo = A.createOscillator(); canopy.lfoG = A.createGain(); canopy.lfo.connect(canopy.lfoG).connect(canopy.filt.detune); canopy.lfo.start();
  };
  canopy.update = f => {
    const idx = [0, 2, 4, 6], h = f.health ?? 0.3;
    canopy.voices.forEach((os, i) => os.forEach(o => glide(o.frequency, note(idx[i], 0), 0.9)));
    const cut = Math.max(120, 260 + h * 2400 + canopy.tone * 1500);
    glide(canopy.filt.frequency, cut, 0.8); canopy.common(2);
    glide(canopy.lfo.frequency, P.breath * 2, 1); glide(canopy.lfoG.gain, 300 * f.veg, 1); // leaves sway with the breath
    canopy.amount = f.veg; canopy.gain(0.07 * Math.pow(f.veg, 0.6));
    canopy.readout = [['Vegetation', pct(f.veg)], ['Plant health', f.health == null ? '—' : f.health.toFixed(2)], ['Loudness', db(canopy.g)], ['Filter', hzTxt(cut)], ['Sway', Math.round(300 * f.veg) + ' cents']];
  };

  /* 4. BEDROCK · bare rock & soil */
  const bedrock = layer('bedrock', 'Bedrock', '#c99a6b', 'Bare rock & soil');
  bedrock.make = () => {
    const ws = A.createWaveShaper(); ws.curve = shaper; ws.connect(bedrock.filt);
    bedrock.drive = A.createGain(); bedrock.drive.gain.value = 1; bedrock.drive.connect(ws);
    bedrock.sub = A.createOscillator(); bedrock.sub.type = 'sine'; const sg = A.createGain(); sg.gain.value = 0.6; bedrock.sub.connect(sg).connect(bedrock.filt); bedrock.sub.start();
    bedrock.saws = [-6, 7].map(dt => { const o = A.createOscillator(); o.type = 'sawtooth'; o.detune.value = dt; const g = A.createGain(); g.gain.value = 0.25; o.connect(g).connect(bedrock.drive); o.start(); return o; });
  };
  bedrock.update = f => {
    glide(bedrock.sub.frequency, P.root / 2, 1); bedrock.saws.forEach(o => glide(o.frequency, P.root / 2, 1));
    const cut = 140 + f.bare * 520 + bedrock.tone * 400, drive = 0.6 + f.bare * 2.4;
    glide(bedrock.filt.frequency, cut, 0.9); glide(bedrock.drive.gain, drive, 0.9); bedrock.common(3);
    bedrock.amount = f.bare; bedrock.gain(0.2 * Math.pow(f.bare, 0.7));
    bedrock.readout = [['Bare ground', pct(f.bare)], ['Loudness', db(bedrock.g)], ['Grit (drive)', drive.toFixed(1) + '×'], ['Drone', NOTE_NAMES[Math.round(12 * Math.log2(P.root / 2 / 16.3516)) % 12] + ' sub'], ['Filter', hzTxt(cut)]];
  };

  /* 5. GRID · built surfaces */
  const grid = layer('grid', 'Grid', '#ff7f9e', 'Built surfaces');
  grid.make = () => { grid.filt.type = 'bandpass'; grid.step = 0; grid.next = 0; grid.pat = euclid(16, 6); grid.rail = euclid(16, 0); };
  function euclid(n, k) { const out = []; for (let i = 0; i < n; i++) out.push(k > 0 && Math.floor((i * k) / n) !== Math.floor(((i - 1) * k) / n)); return out; }
  GZ.euclid = euclid;
  grid.update = f => {
    const cut = 900 + f.urban * 1800 + grid.tone * 1200;
    glide(grid.filt.frequency, cut); grid.common(1.4);
    grid.amount = f.urban; grid.gain(0.32 * Math.pow(f.urban, 0.5));
    const V = GZ.gridVoice();
    grid.readout = [['Built', pct(f.urban)], ['City colour', `${Math.round((f.cLum ?? 0) * 100)}% bright · ${(f.cWarm ?? 0) > 0.02 ? 'warm' : (f.cWarm ?? 0) < -0.02 ? 'cool' : 'neutral'}`], ['Voice', V.name], ['FM', V.ratio + ':1 · depth ' + V.index.toFixed(1)], ['Loudness', db(grid.g)]];
  };
  const ARPS = [[0, 2, 4, 2, 5, 4, 7, 4], [0, 4, 7, 4, 9, 7, 4, 2], [0, 0, 7, 5, 4, 0, 2, 4], [4, 2, 0, 2, 7, 5, 4, 2]];
  // the city's look sets the voice: brightness → waveform, warmth → FM ratio, colourfulness → FM depth, its texture → note length
  GZ.gridVoice = () => {
    const f = F || {}, lum = f.cLum ?? 0.45, warm = f.cWarm ?? 0, sat = f.cSat ?? 0.1, dL = dep('cLum'), dW = dep('cWarm'), dS = dep('cSat');
    const L = 0.45 + (lum - 0.45) * dL, Wm = warm * dW;
    const wave = L < 0.36 ? 'sine' : L < 0.52 ? 'triangle' : 'square';
    const ratio = Wm > 0.05 ? 1 : Wm > 0.0 ? 2 : Wm > -0.04 ? 3 : 3.5;
    const index = Math.min(4, sat * 8 * dS);
    const arp = ARPS[Math.abs(Math.round((warm * 40) + lum * 10)) % ARPS.length];
    const name = (wave === 'sine' ? 'soft' : wave === 'triangle' ? 'mellow' : 'bright') + ' · ' + (ratio === 1 ? 'woody' : ratio === 2 ? 'hollow' : 'bell');
    return { wave, ratio, index, arp, name, len: 0.9 - Math.min(0.6, (f.tex || 0) * 0.6) };
  };
  grid.schedule = () => {
    if (!grid.next || grid.next < T()) grid.next = T() + 0.05;
    const dur = 60 / P.tempo / 2, V = GZ.gridVoice();
    while (grid.next < T() + 0.12) {
      const t = grid.next, s = grid.step++ % V.arp.length;
      const s16 = (grid.step - 1) % 16, roads = CN.roads.has && dep('roads') > 0.01;
      const fire = roads ? grid.pat[s16] : Math.random() < 0.25 + F.urban * 1.8, train = grid.rail[s16] && act('rail') > 0 && s16 % 8 === 0;
      if (F.urban > 0.015 && fire) {
        const fr = note(V.arp[s] + (s === 6 && F.urban > 0.3 ? 2 : 0), 1), o = A.createOscillator(), g = A.createGain();
        o.type = V.wave; o.frequency.value = fr;
        if (V.index > 0.05) { const m = A.createOscillator(), mg = A.createGain(); m.frequency.value = fr * V.ratio; mg.gain.setValueAtTime(fr * V.index, t); mg.gain.exponentialRampToValueAtTime(fr * 0.05 + 1, t + dur * V.len); m.connect(mg).connect(o.frequency); m.start(t); m.stop(t + dur * 1.5); }
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(V.wave === 'square' ? 0.16 : 0.24, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + dur * V.len * 1.4);
        o.connect(g).connect(grid.filt); o.start(t); o.stop(t + dur * 1.5);
      }
      if (train && F.urban > 0.015) {                     // a train: a long, low, soft tone instead of a hit
        const o = A.createOscillator(), g = A.createGain(), len = dur * 6; o.type = 'triangle'; o.frequency.value = note(0, -1);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12 * act('rail'), t + len * 0.4); g.gain.linearRampToValueAtTime(0, t + len);
        o.connect(g).connect(grid.filt); o.start(t); o.stop(t + len + 0.05);
      }
      grid.next += dur;
    }
  };

  /* 6. SPARK · ground texture */
  const spark = layer('spark', 'Spark', '#c9a7ff', 'Ground texture');
  spark.make = () => { spark.last = 0; };
  spark.update = f => {
    const cut = 5000 + spark.tone * 4000, gap = 6.5 - f.tex * 5.5;
    glide(spark.filt.frequency, cut); spark.common(0.5); spark.amount = f.tex; spark.gain(0.9);
    spark.readout = [['Texture', pct(f.tex)], ['Chime every', '~' + gap.toFixed(1) + ' s'], ['Bell ratio', '3.5 : 1 FM'], ['Filter', hzTxt(cut)]];
  };
  spark.tick = () => {
    const gap = 6.5 - F.tex * 5.5;
    if (spark.mute || T() - spark.last < gap * (0.6 + Math.random() * 0.8)) return;
    spark.last = T();
    const t = T() + 0.02, fr = note(5 + Math.floor(Math.random() * 8), 2);
    const c = A.createOscillator(), m = A.createOscillator(), mg = A.createGain(), g = A.createGain();
    c.frequency.value = fr; m.frequency.value = fr * 3.5; mg.gain.setValueAtTime(fr * 1.4, t); mg.gain.exponentialRampToValueAtTime(1, t + 2.2);
    m.connect(mg).connect(c.frequency); c.connect(g).connect(spark.filt);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.045 * spark.level, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.8);
    c.start(t); m.start(t); c.stop(t + 4); m.stop(t + 4);
  };

  /* ---------- terrain: where the table is being read ---------- */
  const mirror = p => { p = p - Math.floor(p / 2) * 2; return p > 1 ? 2 - p : p; };
  // Position knob + a slow sweep that rides the breath (half its rate), so healthier ground scans slower
  GZ.posNow = () => mirror(TC.pos + TC.scan * 0.5 * Math.sin(Math.PI * P.breath * TC.rate * (A ? T() : performance.now() / 1000)));
  const curFrame = () => Math.round(GZ.posNow() * (GZ.WT_DIM.F - 1));
  function wtNode() {
    const n = new AudioWorkletNode(A, 'gz-wavetable', { numberOfInputs: 0, outputChannelCount: [1] });
    posSrc.connect(n.parameters.get('position')); warpSrc.connect(n.parameters.get('warp')); smoothSrc.connect(n.parameters.get('smooth'));
    return n;
  }
  function freeWt(n) { try { n.port.postMessage({ stop: 1 }); n.disconnect(); posSrc.disconnect(n.parameters.get('position')); warpSrc.disconnect(n.parameters.get('warp')); smoothSrc.disconnect(n.parameters.get('smooth')); } catch (e) { /* gone */ } }
  function pushTable() {
    if (wtReady && WT && ridge.voices.length) ridge.voices[0].n.port.postMessage({ table: { F: WT.F, N: WT.N, L: WT.L, H: WT.H, data: WT.data } });
  }

  /* 7. RIDGE · the shape of the land, played as a wavetable */
  const ridge = layer('ridge', 'Ridge', '#a3e0ff', 'Terrain shape');
  ridge.make = () => { ridge.voices = []; };
  ridge.attach = () => {
    accentCents.connect(ridge.filt.detune);
    ridge.voices = [[1, 0.5], [1.5, 0.26], [0.5, 0.4]].map(([r, lv]) => { const n = wtNode(), g = A.createGain(); g.gain.value = lv; n.connect(g).connect(ridge.filt); return { n, r }; });
    pushTable(); if (F) ridge.update(F);
  };
  ridge.update = () => {
    ridge.voices.forEach((v, k) => glide(v.n.parameters.get('frequency'), P.root * v.r * Math.pow(2, TC.oct + (k - 1) * TC.detune * 30 / 1200), 0.9));
    const cut = 450 + terAmt * 2600 + ridge.tone * 1800;
    glide(ridge.filt.frequency, cut, 0.8); ridge.common(1);
    ridge.amount = WT ? terAmt : 0; ridge.gain(wtReady ? 0.085 * Math.pow(ridge.amount, 0.6) : 0);
    ridge.readout = !TER ? [['Elevation', 'loading…']] : [['Relief', Math.round(TER.relief) + ' m'], ['Loudness', db(ridge.g)], ['Reading row', (curFrame() + 1) + ' / 64 · N→S'], ['Blend', Math.round(TC.blend * 100) + '% terrain'], ['Filter', hzTxt(cut)]];
  };

  /* ---------- Contour: transients in the terrain, used as modulation inside the synth ----------
     One bar = one walk west→east along the row being played. At each detected cliff the shared accent
     signal kicks: rises open the filters, drops darken them, and both nudge the wavetable position,
     so the land shapes how the layered sound moves instead of adding drums on top. */
  const contour = { q: [], bars: [], nextBar: 0 };
  function kick(t, h) {
    const amt = TC.contour * dep('cliff') * (0.35 + 0.65 * h.s) * (h.up ? 1 : -0.7), o = accent.offset;
    o.setTargetAtTime(amt, t, 0.006);
    o.setTargetAtTime(0, t + 0.03, 0.12 + 0.35 * h.s);
  }
  contour.schedule = () => {
    if (!TR || TC.contour < 0.01) return;
    const now = T(), bar = 240 / P.tempo;
    if (!contour.nextBar || contour.nextBar < now - bar) { contour.nextBar = now + 0.05; contour.q.length = 0; }
    while (contour.nextBar < now + 0.25) {
      const row = curFrame(), start = contour.nextBar, steps = new Map();
      for (const h of TR[row]) {
        const x = TC.quant ? Math.min(15, Math.round(h.x * 16)) / 16 : h.x, o = steps.get(x);
        if (!o || o.s < h.s) steps.set(x, Object.assign({}, h, { x }));
      }
      steps.forEach(h => contour.q.push({ t: start + h.x * bar, h }));
      contour.bars.push({ start, len: bar, row }); if (contour.bars.length > 4) contour.bars.shift();
      contour.nextBar += bar;
    }
    contour.q = contour.q.filter(e => { if (e.t < now + 0.12) { if (e.t >= now - 0.02) kick(Math.max(e.t, now), e.h); return false; } return true; });
  };
  // equal-power Place ↔ Terrain blend (terrain side only counts once there is a table)
  GZ.mixP = () => (WT ? Math.cos(TC.blend * Math.PI / 2) : 1);
  GZ.mixT = () => (WT ? Math.sin(TC.blend * Math.PI / 2) : 0);
  GZ.walker = () => {
    if (!A || !TR || TC.contour < 0.01 || silent() || (!playing && !held.size)) return null;
    const now = T(), b = contour.bars.find(b => now >= b.start && now < b.start + b.len);
    return b ? { row: b.row, x: (now - b.start) / b.len } : null;
  };
  GZ.setTerrain = ter => {
    TER = ter;
    if (!ter) { WT = TR = null; terAmt = 0; connFromTerrain(); GZ.refresh(); return; }
    WT = GZ.buildWavetable(ter); TR = GZ.transients(ter, TC.sens);
    terAmt = 0.15 + 0.85 * Math.min(1, ter.relief / 1500);
    connFromTerrain(); pushTable(); GZ.refresh();
  };
  GZ.setSens = s => { TC.sens = s; if (TER) { TR = GZ.transients(TER, s); connFromTerrain(); } };
  GZ.setBlend = b => { TC.blend = b; GZ.refresh(); };
  GZ.setWave = (k, v) => { TC[k] = v; if (A) { if (k === 'warp') warpSrc.offset.setTargetAtTime(v, T(), 0.05); if (k === 'smooth') smoothSrc.offset.setTargetAtTime(v, T(), 0.05); } GZ.refresh(); };
  GZ.terrainState = () => ({ ter: TER, wt: WT, tr: TR, frame: curFrame(), pos: GZ.posNow(), ready: wtReady });

  /* 8. SWELL · ocean waves: height = LFO depth, period = LFO rate. The one layer that plays at sea. */
  const swell = layer('swell', 'Swell', '#5aa9ff', 'Ocean waves');
  swell.oceanOk = true;
  swell.make = () => {
    const src = A.createBufferSource(); src.buffer = noiseBuf; src.loop = true; src.start();
    swell.amp = A.createGain(); swell.amp.gain.value = 0.5; src.connect(swell.amp).connect(swell.filt);
    swell.lfo = A.createOscillator(); swell.lfo.frequency.value = 0.1; swell.lfoG = A.createGain(); swell.lfoG.gain.value = 0;
    swell.lfo.connect(swell.lfoG).connect(swell.amp.gain); swell.lfo.start();
    swell.sub = A.createOscillator(); swell.sub.type = 'sine'; const sg = A.createGain(); sg.gain.value = 0.15; swell.sub.connect(sg).connect(swell.amp); swell.sub.start();
  };
  swell.update = () => {
    const m = CN.waveh.has ? E.marine : null, h = CN.waveh.n, rate = m ? 0.08 + (1 / m.p - 0.08) * CN.wavep.depth * GZ.MACROS.water : 0.08;
    glide(swell.lfo.frequency, Math.max(0.03, rate), 1); glide(swell.lfoG.gain, 0.5 * Math.min(1, h * dep('waveh') * 1.4), 1);
    glide(swell.sub.frequency, P.root / 2, 1);
    const cut = 260 + h * 700 + swell.tone * 600; glide(swell.filt.frequency, cut, 1); swell.common(0.7);
    swell.amount = m ? h : 0; swell.gain(m ? 0.55 * Math.pow(Math.max(0.15, h), 0.7) : 0);
    swell.readout = !m ? [['Marine data', 'none (inland)']] : [['Wave height', m.h.toFixed(2) + ' m'], ['Wave period', m.p.toFixed(1) + ' s'], ['Swell LFO', (rate).toFixed(3) + ' Hz'], ['Loudness', db(swell.g)], ['Filter', hzTxt(cut)]];
  };

  /* 9. CRITTERS · species: birds = chirp voices, insects = AM trill, amphibians = croaks */
  const critters = layer('critters', 'Critters', '#e6f07a', 'Species nearby');
  critters.level = 0.7;
  critters.make = () => {
    const src = A.createBufferSource(); src.buffer = noiseBuf; src.loop = true; src.start(0, 1.3);
    const bp = A.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 7800; bp.Q.value = 5;
    critters.trill = A.createGain(); critters.trill.gain.value = 0; critters.trillLevel = A.createGain(); critters.trillLevel.gain.value = 0;
    critters.am = A.createOscillator(); critters.am.type = 'sine'; critters.am.frequency.value = 30; const amg = A.createGain(); amg.gain.value = 0.3;
    critters.am.connect(amg).connect(critters.trill.gain); critters.am.start();
    src.connect(bp).connect(critters.trill).connect(critters.trillLevel).connect(critters.filt);
    critters.filt.frequency.value = 12000;
  };
  critters.update = () => {
    const ins = act('insects');
    glide(critters.am.frequency, 18 + CN.insects.n * 50, 1); glide(critters.trill.gain, 0.5, 0.5); glide(critters.trillLevel.gain, 0.16 * ins * ins, 1);
    critters.common(0.5); critters.filt.frequency.value = 9000 + critters.tone * 4000;
    const L = E.life; critters.amount = L ? Math.max(CN.birds.n, CN.insects.n, CN.frogs.n) : 0; critters.gain(L ? 1 : 0);
    critters.readout = !L ? [['Species', E.lifeTried ? 'no records' : 'loading…']] : [['Bird species', L.birds], ['Insect species', L.insects], ['Amphibian species', L.frogs], ['Trill rate', Math.round(18 + CN.insects.n * 50) + ' Hz'], ['Loudness', db(critters.g)]];
  };
  critters.tick = () => {
    if (!E.life || critters.mute) return;
    const t = T() + Math.random() * 0.1;
    if (Math.random() < act('birds') * 0.04) {                 // a short bird phrase on scale notes
      const n = 2 + Math.floor(Math.random() * 4), base = 4 + Math.floor(Math.random() * 6);
      for (let i = 0; i < n; i++) {
        const tt = t + i * (0.07 + Math.random() * 0.05), f0 = note(base + (i % 3), 4), o = A.createOscillator(), g = A.createGain();
        o.frequency.setValueAtTime(f0 * 0.85, tt); o.frequency.exponentialRampToValueAtTime(f0 * 1.15, tt + 0.05);
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(0.014, tt + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.07);
        o.connect(g).connect(critters.filt); o.start(tt); o.stop(tt + 0.09);
      }
    }
    if (Math.random() < act('frogs') * 0.04) {                 // a croak: a few low pulses through a formant
      const f0 = note(Math.floor(Math.random() * 3), 1), bp = A.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 3; bp.connect(critters.filt);
      for (let i = 0, k = 3 + Math.floor(Math.random() * 4); i < k; i++) {
        const tt = t + i * 0.075, o = A.createOscillator(), g = A.createGain(); o.type = 'square'; o.frequency.value = f0;
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(0.03, tt + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.05);
        o.connect(g).connect(bp); o.start(tt); o.stop(tt + 0.06);
      }
    }
  };

  /* 10. GLOW · night lights: brightness of a soft pad */
  const glow = layer('glow', 'Glow', '#ffe29a', 'Night lights');
  glow.make = () => {
    const body = A.createGain(); body.gain.value = 0.75; body.connect(glow.filt);
    glow.oscs = [0, 2, 4].map(() => { const o = A.createOscillator(), g = A.createGain(); g.gain.value = 0.3; o.connect(g).connect(body); o.start(); return o; });
    glow.trem = A.createOscillator(); glow.trem.frequency.value = 0.2; const tg = A.createGain(); tg.gain.value = 0.25; glow.trem.connect(tg).connect(body.gain); glow.trem.start();
  };
  glow.update = () => {
    const l = CN.lights.n;
    glow.oscs.forEach((o, i) => glide(o.frequency, note([0, 2, 4][i] + 7, 1), 1));
    const cut = 600 + l * 5000 + glow.tone * 2000; glide(glow.filt.frequency, cut, 1); glow.common(0.7);
    glow.amount = CN.lights.has ? l : 0; glow.gain(CN.lights.has ? 0.07 * Math.pow(l, 0.8) : 0);
    glow.readout = !CN.lights.has ? [['Night lights', 'loading…']] : [['Brightness', pct(l)], ['Pad filter', hzTxt(cut)], ['Loudness', db(glow.g)]];
  };

  /* quakes: replay the past year's earthquakes over a 2-minute loop, as sub-bass impacts */
  const QLOOP = 120; let qLast = 0;
  function quakeTick() {
    const Q = E.quakes; if (!Q || !Q.length || act('quake') <= 0 || silent()) return;
    const now = T(), ph = (now % QLOOP) / QLOOP, prev = qLast; qLast = ph;
    const y0 = Date.now() - 365 * 864e5;
    for (const q of Q) {
      const x = (q.t - y0) / (365 * 864e5);
      if (!(prev <= ph ? x > prev && x <= ph : x > prev || x <= ph)) continue;
      // a deep texture that swells in and fades: low noise + detuned sub drones, no attack transient
      const m = Math.max(0, (q.mag - 2.5) / 4), t = now + 0.02, rise = 1.2 + m * 1.5, dur = rise + 2.5 + m * 6;
      const lp = A.createBiquadFilter(), g = A.createGain(); lp.type = 'lowpass'; lp.frequency.value = 260 - Math.min(1, q.depth / 300) * 190; lp.Q.value = 0.8;  // deeper = darker
      const n = A.createBufferSource(); n.buffer = noiseBuf; n.loop = true; const ng = A.createGain(); ng.gain.value = 0.7; n.connect(ng).connect(lp);
      const os = [-7, 6].map(dt => { const o = A.createOscillator(); o.frequency.value = P.root / 4; o.detune.value = dt; const og = A.createGain(); og.gain.value = 0.35; o.connect(og).connect(lp); o.start(t); o.stop(t + dur + 0.2); return o; });
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime((0.08 + 0.3 * m) * dep('quake'), t + rise); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      lp.connect(g).connect(amb); g.connect(ambFx); n.start(t, Math.random() * 2); n.stop(t + dur + 0.2);
      GZ.lastQuake = q;
    }
  }

  bedrock.space = 0.2; spark.space = 0.65; glass.space = 0.6; ridge.space = 0.4; swell.space = 0.5; critters.space = 0.7; glow.space = 0.8;
  GZ.LAYERS = [ridge, glass, flow, canopy, bedrock, grid, spark, swell, critters, glow];

  /* ---------- earth data → connection values (n) and the air/water effects ---------- */
  const fmt = (v, d = 0) => (v == null ? '—' : (+v).toLocaleString(undefined, { maximumFractionDigits: d }));
  function setConn(id, n, txt) { const c = CN[id]; c.has = n != null; c.n = n == null ? 0 : clamp01(n); c.txt = txt; }
  function connFromFeatures(f) {
    setConn('ice', f.ice, pct(f.ice)); setConn('bare', f.bare, pct(f.bare)); setConn('tex', f.tex, pct(f.tex));
    setConn('veg', f.veg, pct(f.veg)); setConn('built', f.urban, pct(f.urban)); setConn('water', f.water, pct(f.water));
    setConn('health', f.health, f.health == null ? 'little plant life' : f.health.toFixed(2));
    const hasCity = f.urban > 0.015;
    setConn('cLum', hasCity ? (f.cLum - 0.2) / 0.55 : null, hasCity ? Math.round(f.cLum * 100) + '% bright' : 'no city');
    setConn('cWarm', hasCity ? 0.5 + f.cWarm * 5 : null, hasCity ? (f.cWarm > 0.02 ? 'warm' : f.cWarm < -0.02 ? 'cool' : 'neutral') + ` (${(f.cWarm * 100).toFixed(0)})` : 'no city');
    setConn('cSat', hasCity ? f.cSat / 0.4 : null, hasCity ? Math.round(f.cSat * 100) + '% colour' : 'no city');
    setConn('rain', f.rain == null ? null : f.rain / 2500, f.rain == null ? '—' : fmt(f.rain) + ' mm/yr');
    setConn('temp', f.temp == null ? null : (f.temp + 12) / 40, f.temp == null ? '—' : f.temp.toFixed(1) + ' °C');
  }
  function connFromTerrain() {
    setConn('elev', TER ? 1 : null, TER ? `${fmt(TER.lo)}–${fmt(TER.hi)} m` : '—');
    setConn('relief', TER ? terAmt : null, TER ? fmt(TER.relief) + ' m' : '—');
    setConn('cliff', TR ? Math.min(1, TR.reduce((a, r) => a + r.length, 0) / TR.length / 8) : null, TR ? (TR.reduce((a, r) => a + r.length, 0) / TR.length).toFixed(1) + ' per row' : '—');
  }
  GZ.setEarth = (k, v) => {
    E[k] = v; if (k === 'life') E.lifeTried = true;
    const a = E.air, m = E.marine, r = E.river, L = E.life, o = E.osm, l = E.lights, Q = E.quakes;
    if (a) {
      setConn('pm', a.pm25 / 75, fmt(a.pm25, 1) + ' µg/m³'); setConn('no2', a.no2 / 100, fmt(a.no2, 1) + ' µg/m³'); setConn('dust', a.dust / 60, fmt(a.dust, 1) + ' µg/m³');
      setConn('ch4', (a.ch4 - 1250) / 600, fmt(a.ch4) + ' µg/m³'); setConn('co2', (a.co2 - 410) / 120, fmt(a.co2) + ' ppm');
      setConn('o3', a.o3 / 120, fmt(a.o3, 1) + ' µg/m³'); setConn('uv', a.uv / 11, fmt(a.uv, 1));
    }
    marineConn();
    if (r) setConn('river', Math.log10(r.q + 1) / 4, fmt(r.q, 1) + ' m³/s'); else if (k === 'river') setConn('river', null, 'no river');
    if (!L && k === 'life') ['birds', 'insects', 'frogs'].forEach(id => setConn(id, null, 'unavailable'));
    if (!a && k === 'air') ['pm', 'no2', 'dust', 'ch4', 'co2', 'o3', 'uv'].forEach(id => setConn(id, null, 'unavailable'));
    if (!l && k === 'lights') setConn('lights', null, 'unavailable');
    if (L) { setConn('birds', L.birds / 150, L.birds + ' species'); setConn('insects', L.insects / 250, L.insects + ' species'); setConn('frogs', L.frogs / 15, L.frogs + ' species'); }
    if (o) {
      setConn('roads', Math.log10(o.roads + 1) / Math.log10(4000), fmt(o.roads) + ' road segments'); setConn('rail', o.rail ? Math.log10(o.rail + 1) / Math.log10(400) : 0, fmt(o.rail) + ' rail segments');
    } else if (k === 'osm') { setConn('roads', null, 'unavailable'); setConn('rail', null, 'unavailable'); }
    if (l) setConn('lights', Math.pow(l.glow, 0.6) * 1.4, pct(l.glow) + ' bright');
    if (Q) setConn('quake', Q.length ? Math.min(1, Q.length / 60 + Math.max(...Q.map(q => q.mag)) / 9) : 0, Q.length ? `${Q.length} quakes · max M${Math.max(...Q.map(q => q.mag)).toFixed(1)}` : 'none in a year');
    applyEarthFx(); GZ.refresh();
  };
  // the marine model snaps to the nearest sea cell, so only trust waves where the image actually shows water
  const seaHere = () => !!F && (F.ocean || F.water > 0.04);
  function marineConn() {
    const m = E.marine;
    if (m && seaHere()) { setConn('waveh', m.h / 3, m.h.toFixed(2) + ' m'); setConn('wavep', (m.p - 3) / 12, m.p.toFixed(1) + ' s'); }
    else if ('marine' in E) { setConn('waveh', null, m ? 'no open water here' : 'inland'); setConn('wavep', null, m ? 'no open water here' : 'inland'); }
  }
  GZ.clearEarth = () => { E = {}; GZ.CONN.forEach(c => { if (!['elev', 'relief', 'cliff'].includes(c.id)) { c.has = false; c.n = 0; c.txt = 'loading…'; } }); applyEarthFx(); };
  GZ.earthData = () => E;
  // air quality: overall AQI read-out for the Air macro
  GZ.aqiText = () => (E.air?.aqi == null ? '' : `AQI ${Math.round(E.air.aqi)} · ${E.air.aqi <= 50 ? 'good' : E.air.aqi <= 100 ? 'moderate' : E.air.aqi <= 150 ? 'unhealthy for some' : 'unhealthy'}`);
  function applyEarthFx() {
    if (!A || !dirt) return;
    const off = !F || F.ocean;
    // roads → Euclidean pattern, rail → accents
    const rs = CN.roads.has ? Math.round(3 + CN.roads.n * 11 * Math.min(1.4, dep('roads'))) : 6; grid.pat = euclid(16, Math.min(16, rs));
    grid.rail = euclid(16, CN.rail.has && CN.rail.n > 0 ? 2 + Math.round(CN.rail.n * 3) : 0);
    // air: PM → noise floor, NO2 → drive, dust → crush, CH4 → chorus depth, CO2 → drift rate, O3 → resonance, UV → air band
    const pm = off ? 0 : act('pm'), no2 = off ? 0 : act('no2'), du = off ? 0 : act('dust'), ch4 = act('ch4'), co2 = act('co2');
    glide(dirt.grain.gain, 0.05 * Math.pow(pm, 1.3), 0.8);
    glide(dirt.pre.gain, 1 + no2 * 9, 0.8); glide(dirt.wet.gain, Math.min(0.9, no2 * 0.9), 0.8); glide(dirt.dry.gain, 1 - Math.min(0.6, no2 * 0.6), 0.8);
    if (dirt.crush) { dirt.crush.parameters.get('bits').setTargetAtTime(16 - Math.min(11, du * 12), T(), 0.5); dirt.crush.parameters.get('hold').setTargetAtTime(1 + Math.round(Math.min(1, du) * 10), T(), 0.5); }
    glide(dirt.chDepth.gain, 0.0004 + ch4 * 0.0065, 0.8); glide(dirt.chWet.gain, Math.min(0.8, ch4 * 0.9), 0.8);
    glide(dirt.chLfo.frequency, 0.08 + co2 * 1.4, 0.8);
    glide(mFilter.Q, 0.7 + Math.min(1, act('o3')) * 5, 0.8);
    glide(dirt.shelf.gain, Math.min(1, act('uv')) * 9, 0.8);
    // water: rain → reverb, river → delay feedback
    glide(wet.gain, GZ.over.space != null ? GZ.over.space : (0.2 + (CN.rain.has ? CN.rain.n : 0.4) * 0.6) * Math.min(1.3, dep('rain')), 1);
    glide(fb.gain, Math.min(0.78, 0.12 + (CN.river.has ? act('river') * 0.62 : 0.12)), 1);
  }
  GZ.applyEarthFx = () => applyEarthFx();
  GZ.params = P;

  /* ---------- globals ---------- */
  GZ.over = { key: null, mode: null, space: null, tempo: null, breath: null };
  GZ.ROOT_NAMES = ['A', 'A♯', 'B', 'C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G'];
  GZ.MODES = { bright: 'Thriving', warm: 'Steady', dusk: 'Stressed', still: 'Still' };
  GZ.setOver = (k, v) => { GZ.over[k] = v; if (F) setGlobals(F); applyEarthFx(); GZ.refresh(); };
  function setGlobals(f) {
    const tn = f.temp == null ? 0.5 : Math.max(0, Math.min(1, (f.temp + 12) / 40));
    P.root = ROOTS[Math.round(tn * (ROOTS.length - 1))];
    P.tempo = 64 + tn * 56;
    const h = f.health;
    const mode = h == null ? 'still' : h > 0.6 ? 'bright' : h > 0.33 ? 'warm' : 'dusk'; P.scale = SCALES[mode];
    P.mode = { bright: 'Thriving', warm: 'Steady', dusk: 'Stressed', still: 'Still' }[mode];
    P.modeSub = { bright: 'lydian', warm: 'major', dusk: 'minor', still: 'open fourths' }[mode];
    const rn = f.rain == null ? 0.4 : Math.max(0, Math.min(1, f.rain / 2500));
    P.space = rn > 0.66 ? 'Drenched' : rn > 0.33 ? 'Humid' : rn > 0.1 ? 'Dry' : 'Arid';
    P.rn = rn;
    P.breath = h == null ? 0.06 : 0.07 + (1 - h) * 0.16;
    P.auto = { root: P.root, mode, tempo: P.tempo, breath: P.breath, space: 0.2 + rn * 0.6 };
    const O = GZ.over;
    if (O.key != null) P.root = ROOTS[O.key];
    if (O.mode != null) { P.scale = SCALES[O.mode]; P.mode = GZ.MODES[O.mode]; P.modeSub = { bright: 'lydian', warm: 'major', dusk: 'minor', still: 'open fourths' }[O.mode]; }
    if (O.tempo != null) P.tempo = O.tempo;
    if (O.breath != null) P.breath = 1 / O.breath;
    if (O.space != null) P.space = O.space > 0.7 ? 'Drenched' : O.space > 0.45 ? 'Humid' : O.space > 0.25 ? 'Dry' : 'Arid';
    if (!A) return;
    glide(dl.delayTime, 60 / P.tempo * 0.75, 1.5);
    glide(breathLfo.frequency, P.breath, 1.5); glide(breathDepth.gain, h == null ? 0.07 : 0.1 + (1 - h) * 0.12, 1.5);
    glide(mFilter.frequency, 5000 + f.bright * 9000, 1);
  }
  GZ.globalText = () => {
    const i = ROOTS.indexOf(P.root), names = ['A', 'A♯', 'B', 'C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G'];
    return { key: names[i] || '—', mode: P.mode || '—', modeSub: P.modeSub || '', space: P.space || '—', breath: `${(1 / P.breath).toFixed(1)} s`, tempo: Math.round(P.tempo) };
  };
  GZ.setFeatures = f => {
    F = f; setGlobals(f); connFromFeatures(f); connFromTerrain(); marineConn(); applyEarthFx();
    if (A) GZ.LAYERS.forEach(L => L.update(f));
    else GZ.LAYERS.forEach(L => { L.amount = { glass: f.ice, flow: f.water, canopy: f.veg, bedrock: f.bare, grid: f.urban, spark: f.tex, ridge: WT ? terAmt : 0, swell: CN.waveh.n, critters: Math.max(CN.birds.n, CN.insects.n, CN.frogs.n), glow: CN.lights.n }[L.id] || 0; });
    if (A && f.ocean) releaseAll();
  };
  GZ.refresh = () => { if (F && A) GZ.LAYERS.forEach(L => L.update(F)); };

  /* ---------- keys: a played voice mixed from the place's layers ---------- */
  GZ.keys = { a: 0.012, d: 0.35, s: 0.6, r: 1.4, vol: 0.8, snap: true };
  const held = new Map();
  const rootMidi = () => 69 + 12 * Math.log2(P.root / 440);
  GZ.inScale = m => { const pc = (((Math.round(m - rootMidi()) % 12) + 12) % 12); return P.scale.some(s => s % 12 === pc); };
  GZ.snap = m => {
    if (!GZ.keys.snap || GZ.inScale(m)) return m;
    for (let d = 1; d < 7; d++) { if (GZ.inScale(m - d)) return m - d; if (GZ.inScale(m + d)) return m + d; }
    return m;
  };
  GZ.voiceMix = () => {
    if (!F) return [];
    const w = { glass: F.ice, canopy: F.veg, flow: F.water * 0.8, bedrock: F.bare, grid: F.urban, spark: F.tex * 0.35 };
    const sum = Object.values(w).reduce((a, b) => a + b, 0) || 1;
    return Object.entries(w).map(([k, v]) => [k, v / sum]).filter(([, v]) => v > 0.03);
  };
  GZ.noteOn = (m, vel = 0.8) => {
    if (!A) build();
    A.resume();
    if (silent()) return false;
    GZ.noteOff(m, true);
    const pm = GZ.snap(m), f = 440 * Math.pow(2, (pm - 69) / 12), t = T(), K = GZ.keys;
    const env = A.createGain(), vf = A.createBiquadFilter(), nodes = [];
    vf.type = 'lowpass'; vf.Q.value = 0.8;
    vf.frequency.setValueAtTime(Math.min(16000, 900 + (F.health ?? 0.3) * 4000 + F.ice * 5000 + vel * 3000), t);
    vf.connect(env); env.connect(keyBus);
    const peak = 0.22 * vel * K.vol;
    env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(peak, t + K.a); env.gain.setTargetAtTime(peak * K.s, t + K.a, K.d / 3);
    const useT = !!WT && GZ.mixT() > 0.01, wts = [], placeW = GZ.mixP();
    accentCents.connect(vf.detune);                         // terrain contour moves this note's filter too
    const osc = (type, fr, gain, dest = vf) => { const o = A.createOscillator(), g = A.createGain(); o.type = type; o.frequency.value = fr; g.gain.value = gain; o.connect(g).connect(dest); o.start(t); nodes.push(o); return o; };
    if (useT) {                                             // the land's own waveform, read at the current table row
      const tg = A.createGain(); tg.gain.value = 0.8 * GZ.mixT(); tg.connect(vf);
      if (wtReady) { const n = wtNode(); n.parameters.get('frequency').value = f; n.connect(tg); wts.push(n); }
      else { const c = WT.coef[curFrame()], o = A.createOscillator(); o.setPeriodicWave(A.createPeriodicWave(c.re, c.im)); o.frequency.value = f; o.connect(tg); o.start(t); nodes.push(o); }
    }
    for (const [k, w0] of GZ.voiceMix()) {
      const w = w0 * placeW; if (w < 0.01) continue;
      if (k === 'glass') { osc('triangle', f, w * 0.6); osc('sine', f * 2.76, w * 0.22); osc('sine', f * 5.4, w * 0.08); }
      if (k === 'canopy') { const o1 = osc('sawtooth', f, w * 0.3), o2 = osc('sawtooth', f, w * 0.3); o1.detune.value = -9; o2.detune.value = 9; }
      if (k === 'flow') { const s = A.createBufferSource(), bp = A.createBiquadFilter(), g = A.createGain(); s.buffer = noiseBuf; s.loop = true; bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 28; g.gain.value = w * 7; s.connect(bp).connect(g).connect(vf); s.start(t, Math.random() * 2); nodes.push(s); osc('sine', f, w * 0.25); }
      if (k === 'bedrock') { const g = A.createGain(), ws = A.createWaveShaper(); ws.curve = shaper; g.gain.value = 1.4; ws.connect(vf); osc('sawtooth', f / 2, w * 0.35, g); g.connect(ws); osc('sine', f / 2, w * 0.5); }
      if (k === 'grid') { const g = A.createGain(); g.connect(vf); g.gain.setValueAtTime(w * 0.4, t); g.gain.setTargetAtTime(w * 0.08, t + 0.02, 0.08); osc('square', f, 1, g); }
      if (k === 'spark') { const c = A.createOscillator(), md = A.createOscillator(), mg = A.createGain(), g = A.createGain(); c.frequency.value = f * 2; md.frequency.value = f * 7; mg.gain.setValueAtTime(f * 3, t); mg.gain.exponentialRampToValueAtTime(1, t + 1.2); md.connect(mg).connect(c.frequency); c.connect(g).connect(vf); g.gain.setValueAtTime(w * 0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8); c.start(t); md.start(t); c.stop(t + 2); md.stop(t + 2); }
    }
    held.set(m, { env, nodes, wts, vf, pm });
    return pm;
  };
  GZ.noteOff = (m, now) => {
    const v = held.get(m); if (!v) return; held.delete(m);
    const t = T(), r = now ? 0.03 : GZ.keys.r;
    v.env.gain.cancelScheduledValues(t); v.env.gain.setValueAtTime(v.env.gain.value, t); v.env.gain.setTargetAtTime(0, t, r / 4);
    v.nodes.forEach(n => { try { n.stop(t + r + 0.2); } catch (e) { /* already stopped */ } });
    setTimeout(() => { v.wts.forEach(freeWt); try { accentCents.disconnect(v.vf.detune); } catch (e) { /* gone */ } }, (r + 0.3) * 1000);
  };
  function releaseAll() { [...held.keys()].forEach(m => GZ.noteOff(m, true)); }
  GZ.held = () => [...held.values()].map(v => v.pm);

  /* ---------- graph ---------- */
  function build() {
    A = new (window.AudioContext || window.webkitAudioContext)();
    noiseBuf = A.createBuffer(1, A.sampleRate * 3, A.sampleRate); const nd = noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0; for (let i = 0; i < nd.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.997 * b0 + w * 0.05; b1 = 0.96 * b1 + w * 0.2; nd[i] = (b0 + b1 + w * 0.1) * 0.8; }
    shaper = new Float32Array(1024); for (let i = 0; i < 1024; i++) shaper[i] = Math.tanh((i / 512 - 1) * 3);
    master = A.createGain(); master.gain.value = 0.9; master.connect(A.destination);
    // metering: a mono scope tap and left/right level meters after the master
    GZ.masterAn = A.createAnalyser(); GZ.masterAn.fftSize = 2048; master.connect(GZ.masterAn);
    const split = A.createChannelSplitter(2); master.connect(split);
    GZ.meterL = A.createAnalyser(); GZ.meterR = A.createAnalyser(); GZ.meterL.fftSize = GZ.meterR.fftSize = 1024; split.connect(GZ.meterL, 0); split.connect(GZ.meterR, 1);
    master.gain.value = GZ.masterGain ?? 0.9;
    comp = A.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3; comp.connect(master);
    // master: [breath] → dirt (NO2 drive, dust crush) → chorus (CH4 depth, CO2 rate) → filter (haze, O3 resonance) → air shelf (UV) → comp
    const shelf = A.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 7000; shelf.gain.value = 0; shelf.connect(comp);
    mFilter = A.createBiquadFilter(); mFilter.type = 'lowpass'; mFilter.frequency.value = 9000; mFilter.connect(shelf);
    const chIn = A.createGain(), chDry = A.createGain(), chDl = A.createDelay(0.1), chWet = A.createGain(), chLfo = A.createOscillator(), chDepth = A.createGain();
    chDl.delayTime.value = 0.012; chWet.gain.value = 0; chDepth.gain.value = 0.0004; chLfo.frequency.value = 0.1; chLfo.connect(chDepth).connect(chDl.delayTime); chLfo.start();
    chIn.connect(chDry).connect(mFilter); chIn.connect(chDl).connect(chWet).connect(mFilter);
    const dirtIn = A.createGain(), dry = A.createGain(), pre = A.createGain(), ws = A.createWaveShaper(), wetD = A.createGain(), crushIn = A.createGain();
    const hard = new Float32Array(2048); for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; hard[i] = Math.tanh(x * 2.5) * 0.8 + Math.sign(x) * Math.min(1, Math.abs(x) * 3) * 0.2; }
    ws.curve = hard; ws.oversample = '4x'; wetD.gain.value = 0;
    dirtIn.connect(dry).connect(crushIn); dirtIn.connect(pre).connect(ws).connect(wetD).connect(crushIn); crushIn.connect(chIn);
    const grainSrc = A.createBufferSource(), ghp = A.createBiquadFilter(), grain = A.createGain();      // PM2.5: a particle noise floor
    const grainGate = A.createGain(); grainGate.gain.value = 0;           // only while playing: no hiss when paused
    grainSrc.buffer = noiseBuf; grainSrc.loop = true; ghp.type = 'highpass'; ghp.frequency.value = 1800; grain.gain.value = 0; grainSrc.connect(ghp).connect(grain).connect(grainGate).connect(mFilter); grainSrc.start();
    dirt = { dirtIn, dry, pre, wet: wetD, crushIn, chIn, chDepth, chWet, chLfo, grain, grainGate, shelf, crush: null };
    breathAmp = A.createGain(); breathAmp.gain.value = 0.85; breathAmp.connect(dirtIn);
    breathLfo = A.createOscillator(); breathLfo.frequency.value = P.breath; breathDepth = A.createGain(); breathDepth.gain.value = 0.12;
    breathLfo.connect(breathDepth).connect(breathAmp.gain); breathLfo.start();
    bus = A.createGain(); bus.connect(breathAmp);
    verb = A.createConvolver(); verb.buffer = impulse(6, 2.4); wet = A.createGain(); wet.gain.value = 0.45; verb.connect(wet).connect(breathAmp);
    dl = A.createDelay(2); dl.delayTime.value = 0.45; fb = A.createGain(); fb.gain.value = 0.3; dl.connect(fb).connect(dl); dl.connect(verb);
    amb = A.createGain(); amb.gain.value = 0; amb.connect(bus);                 // ambient layers on/off (play/pause)
    ambFx = A.createGain(); ambFx.gain.value = 0; ambFx.connect(verb);
    const dsend = A.createGain(); dsend.gain.value = 0.25; amb.connect(dsend).connect(dl);
    keyBus = A.createGain(); keyBus.gain.value = 1; keyBus.connect(dirt.dirtIn);  // keys play whether or not the ambience runs
    keySend = A.createGain(); keySend.gain.value = 0.45; keyBus.connect(keySend).connect(verb);
    GZ.keyAn = A.createAnalyser(); GZ.keyAn.fftSize = 1024; keyBus.connect(GZ.keyAn);
    posSrc = A.createConstantSource(); posSrc.offset.value = GZ.posNow(); posSrc.start();
    warpSrc = A.createConstantSource(); warpSrc.offset.value = TC.warp; warpSrc.start();
    smoothSrc = A.createConstantSource(); smoothSrc.offset.value = TC.smooth; smoothSrc.start();
    accent = A.createConstantSource(); accent.offset.value = 0; accent.start();
    accentCents = A.createGain(); accentCents.gain.value = 1800; accent.connect(accentCents);     // ±1800 cents of filter
    const accentPos = A.createGain(); accentPos.gain.value = 0.05; accent.connect(accentPos).connect(posSrc.offset); // and a nudge along the table
    GZ.LAYERS.forEach(L => { L.build(); L.make(); });
    if (A.audioWorklet) A.audioWorklet.addModule(GZ.WORKLET).then(() => {
      wtReady = true; ridge.attach();
      dirt.crush = new AudioWorkletNode(A, 'gz-crush', { outputChannelCount: [2] });
      dirt.crushIn.disconnect(dirt.chIn); dirt.crushIn.connect(dirt.crush).connect(dirt.chIn); applyEarthFx();
    }).catch(e => console.warn('Geoizer: wavetable worklet unavailable', e));
    if (F) { setGlobals(F); GZ.LAYERS.forEach(L => L.update(F)); }
    applyEarthFx();
    setInterval(() => {
      posSrc.offset.setTargetAtTime(GZ.posNow(), T(), 0.04);
      if (silent()) return;
      if (playing || held.size) contour.schedule();
      if (!playing && !solo) return; flow.tick(); spark.tick(); grid.schedule(); critters.tick(); if (playing) quakeTick();
    }, 50);
    breathStart = A.currentTime;
  }
  let breathStart = 0;
  GZ.breathPhase = () => {
    const t = A ? A.currentTime - breathStart : performance.now() / 1000;
    return 0.5 + 0.5 * Math.sin(2 * Math.PI * P.breath * t);
  };
  GZ.isPlaying = () => playing;
  GZ.masterGain = 0.9;
  GZ.setMaster = g => { GZ.masterGain = g; if (master) master.gain.setTargetAtTime(g, A.currentTime, 0.05); };
  GZ.isPreviewing = () => !!solo;
  // press-and-hold a layer's dot: hear just that layer (works while paused too)
  GZ.preview = async (id, on) => {
    if (!A) build(); await A.resume();
    solo = on ? id : null; GZ.refresh();
    if (!playing) [amb, ambFx].forEach(g => g.gain.setTargetAtTime(on ? 1 : 0, A.currentTime, on ? 0.05 : 0.15));
  };
  GZ.ctx = () => A;
  GZ.recordStream = () => { if (!A) build(); if (!recDest) { recDest = A.createMediaStreamDestination(); master.connect(recDest); } return recDest.stream; };
  GZ.ensure = () => { if (!A) build(); return A.resume(); };
  GZ.toggle = async () => {
    if (!A) build();
    playing = !playing; await A.resume();
    [amb, ambFx, dirt.grainGate].forEach(g => g.gain.setTargetAtTime(playing ? 1 : 0, A.currentTime, playing ? 0.8 : 0.25));
    return playing;
  };
})();
