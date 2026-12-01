/* Geoizer app: globe + pin, per-year data, timeline/drift, layer cards with details,
   keyboard (mouse, computer keys, Web MIDI), scopes, breathing. */
(function () {
  const GZ = window.GZ, YEARS = GZ.YEARS, $ = id => document.getElementById(id);
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ACCENT = '#ff8a3d';

  /* ---------- globe ---------- */
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
  const ras = (url, max, attribution) => ({ type: 'raster', tiles: [url], tileSize: 256, maxzoom: max, ...(attribution ? { attribution } : {}) });
  const map = new maplibregl.Map({
    container: 'map', center: [8.38, 30], zoom: 1.5, minZoom: 0.8, maxZoom: 14, attributionControl: { compact: true },
    style: {
      version: 8, projection: { type: 'globe' },
      sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0] },
      sources: {
        ya: ras(GZ.tileUrl(2024), 14, 'Sentinel-2 cloudless © EOX IT Services GmbH (Copernicus Sentinel data)'),
        yb: ras(GZ.tileUrl(2024), 14),
        labels: ras(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, 13, 'Labels © Esri'),
        area: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#080605' } },
        { id: 'ya', type: 'raster', source: 'ya', paint: { 'raster-saturation': -0.1, 'raster-brightness-max': 0.92 } },
        { id: 'yb', type: 'raster', source: 'yb', paint: { 'raster-opacity': 0, 'raster-saturation': -0.1, 'raster-brightness-max': 0.92 } },
        { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.55 } },
        { id: 'area', type: 'line', source: 'area', paint: { 'line-color': ACCENT, 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.85 } },
      ],
    },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  const loaded = new Promise(r => map.once('load', r));
  loaded.then(() => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  let tileIdx = [7, 7], tileTimer = 0;
  function globeYear(t) {
    const i = Math.min(6, Math.floor(t)), f = t - i;
    $('globeYear').textContent = YEARS[Math.round(t)];
    loaded.then(() => {
      map.setPaintProperty('yb', 'raster-opacity', f);
      if (tileIdx[0] !== i || tileIdx[1] !== i + 1) {
        clearTimeout(tileTimer);
        tileTimer = setTimeout(() => { tileIdx = [i, i + 1]; map.getSource('ya').setTiles([GZ.tileUrl(YEARS[i])]); map.getSource('yb').setTiles([GZ.tileUrl(YEARS[i + 1])]); }, 180);
      }
    });
  }
  let marker = null;
  map.on('click', e => setPin(e.lngLat.lat, e.lngLat.lng));

  /* ---------- state ---------- */
  let tok = 0, imgs = [], feats = [], ndvi = {}, clim = {}, t = 7, cur = null;
  const lerp = (a, b, f) => (a == null ? b : b == null ? a : a + (b - a) * f);
  const NUM = ['ice', 'water', 'veg', 'bare', 'urban', 'tex', 'green', 'bright', 'health', 'temp', 'rain', 'ndvi', 'cLum', 'cWarm', 'cSat'];
  const isOcean = f => !f || f.blank || f.water > 0.965;

  function yearFeat(i) {
    const f = Object.assign({}, feats[i] || { ice: 0, water: 0, veg: 0, bare: 0, urban: 0, tex: 0, green: 0, bright: 0.4 });
    const y = YEARS[i];
    f.ndvi = ndvi[y] ?? null;
    // MODIS samples ~2 km at the pin; if that spot isn't vegetated but the area is, use the area's greenness
    const est = feats[i] ? Math.min(1, (0.25 + f.green * 2.5) * (0.7 + 0.3 * Math.min(1, f.veg * 2.5))) : null;  // VARI ~0.1 = steady, ~0.2+ = thriving
    f.health = f.ndvi != null && f.ndvi >= 0.2 ? Math.max(0, Math.min(1, (f.ndvi - 0.05) / 0.8)) : feats[i] && f.veg >= 0.12 ? est : null;
    f.temp = clim[y]?.temp ?? null; f.rain = clim[y]?.rain ?? null;
    return f;
  }
  function featAt(t) {
    const i = Math.min(6, Math.floor(t)), fr = t - i, a = yearFeat(i), b = yearFeat(i + 1), o = {};
    NUM.forEach(k => (o[k] = lerp(a[k], b[k], fr)));
    // open ocean: (almost) every year we have is all water or blank -> the machine stays silent
    const have = feats.filter(Boolean);
    o.ocean = have.length > 0 && have.filter(isOcean).length >= Math.max(1, have.length - 1);
    return o;
  }

  /* ---------- pin ---------- */
  async function setPin(lat, lon) {
    const my = ++tok;
    history.replaceState(null, '', `#${lat.toFixed(4)},${lon.toFixed(4)}`);
    $('intro').hidden = true; $('rack').hidden = false; $('where').hidden = false; $('hint').classList.add('gone');
    $('coords').textContent = `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;
    $('placeName').textContent = 'Somewhere on Earth';
    GZ.place(lat, lon).then(n => { if (my === tok && n) $('placeName').textContent = n; });
    if (!marker) { const el = document.createElement('div'); el.className = 'gz-pin'; el.appendChild(document.createElement('i')); marker = new maplibregl.Marker({ element: el }); }
    marker.setLngLat([lon, lat]).addTo(map);
    const b = GZ.box(lat, lon);
    loaded.then(() => map.getSource('area').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]] } }));
    imgs = []; feats = []; ndvi = {}; clim = {}; cur = null; hshade = null; GZ.setTerrain(null);
    $('tsub').textContent = 'reading elevation…';
    GZ.clearEarth();
    GZ.earth(lat, lon, (k, v) => { if (my === tok) { GZ.setEarth(k, v); render(); } });
    GZ.terrain(lat, lon).then(ter => {
      if (my !== tok) return;
      GZ.setTerrain(ter); hshade = GZ.hillshade(ter);
      $('tsub').textContent = `${Math.round(ter.lo)}–${Math.round(ter.hi)} m · relief ${Math.round(ter.relief)} m`;
      render();
    }).catch(() => { if (my === tok) $('tsub').textContent = 'no elevation data here'; });
    status('Reading eight summers of satellite images…');
    const pending = YEARS.map((y, i) => GZ.image(lat, lon, y).then(im => { if (my !== tok) return; imgs[i] = im; feats[i] = GZ.analyse(im); render(); }).catch(() => {}));
    GZ.climate(lat, lon).then(c => { if (my === tok) { clim = c; render(); } }).catch(() => {});
    const nd = GZ.ndvi(lat, lon).then(n => { if (my === tok) { ndvi = n; render(); } }).catch(() => {});
    await Promise.all(pending);
    if (my !== tok) return;
    const got = imgs.filter(Boolean).length;
    if (!got) { feats = YEARS.map(() => ({ ice: 0, water: 1, veg: 0, bare: 0, urban: 0, tex: 0, green: 0, bright: 0, blank: true })); render(); }
    if (cur && cur.ocean) status('Open ocean · no land to read, so the machine is silent');
    else { status('Loading plant health from NASA MODIS…'); await nd; if (my === tok) status(Object.keys(ndvi).length ? `Live · ${got} years of imagery, NDVI and climate` : 'Live · imagery and climate (no MODIS plant data here)'); }
  }
  function status(s) { $('status').textContent = s; }

  /* ---------- viewer ---------- */
  const sat = $('sat'), sx = sat.getContext('2d');
  const COLORS = ['#d9f1ff', '#3fb8c9', '#7fd06a', '#b08a62', '#ff7f9e'];
  const NAMES = ['Ice & snow', 'Water', 'Vegetation', 'Bare ground', 'Built'];
  $('legend').append(...COLORS.map((c, i) => { const s = document.createElement('span'); s.innerHTML = `<i style="background:${c}"></i>${NAMES[i]}`; return s; }));
  const maskCv = document.createElement('canvas'); maskCv.width = maskCv.height = 256; const mx = maskCv.getContext('2d', { willReadFrequently: true });
  $('seeing').addEventListener('change', e => { $('legend').hidden = !e.target.checked; render(); });
  function drawViewer() {
    const i = Math.min(6, Math.floor(t)), f = t - i;
    sx.fillStyle = '#0c0907'; sx.fillRect(0, 0, 512, 512);
    const a = imgs[i], b = imgs[i + 1];
    if (a) { sx.globalAlpha = 1; sx.drawImage(a, 0, 0, 512, 512); }
    if (b) { sx.globalAlpha = a ? f : 1; sx.drawImage(b, 0, 0, 512, 512); }
    sx.globalAlpha = 1;
    if ($('seeing').checked && (a || b)) {
      mx.drawImage(sat, 0, 0, 256, 256);
      const im = mx.getImageData(0, 0, 256, 256), d = im.data, cls = GZ.classMap(d, 256, 256);
      const rgb = COLORS.map(h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)));
      for (let k = 0, p = 0; p < d.length; p += 4, k++) { const c = rgb[cls[k]]; d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 150; }
      mx.putImageData(im, 0, 0); sx.imageSmoothingEnabled = false; sx.drawImage(maskCv, 0, 0, 512, 512); sx.imageSmoothingEnabled = true;
    }
    $('vyear').textContent = YEARS[Math.round(t)];
  }

  /* ---------- timeline ---------- */
  $('ticks').append(...YEARS.map(y => { const s = document.createElement('span'); s.textContent = y; return s; }));
  $('t').addEventListener('input', e => { t = +e.target.value; render(); });
  let drifting = false, speed = 0.14, mode = 'loop', dir = 1;
  $('drift').addEventListener('click', e => { drifting = !drifting; e.currentTarget.setAttribute('aria-pressed', drifting); if (drifting && !GZ.isPlaying()) togglePlay(); });
  document.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => { speed = +b.dataset.speed; document.querySelectorAll('[data-speed]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { mode = b.dataset.mode; document.querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));

  /* ---------- the 5 tiles: simple value; click to see why and change it ---------- */
  const TILES = [
    { id: 'key', n: 'Key' }, { id: 'mode', n: 'Mood' }, { id: 'space', n: 'Space' }, { id: 'tempo', n: 'BPM' }, { id: 'breath', n: 'Breath' },
  ];
  $('gTiles').append(...TILES.map(m => {
    const d = document.createElement('button'); d.className = 'macro'; d.dataset.g = m.id;
    d.dataset.help = `${m.n}: click to see where it comes from and set it yourself`;
    d.innerHTML = `<span class="n">${m.n}<i class="man" id="mm-${m.id}" hidden>set</i></span><span class="v" id="mv-${m.id}">—</span>`;
    d.addEventListener('click', e => { e.stopPropagation(); openTile(m.id, d); });
    return d;
  }));
  const pop = $('gpop');
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.macro')) pop.hidden = true; });
  function tileWhy(id) {
    const f = cur || {}, g = GZ.globalText(), P = GZ.params;
    if (id === 'key') return f.temp == null ? 'From temperature (no climate data here).' : `From temperature: ${f.temp.toFixed(1)} °C yearly average. Warmer places get a higher key.`;
    if (id === 'mode') return `From plant health${f.ndvi != null && f.ndvi >= 0.2 ? ` (NDVI ${f.ndvi.toFixed(2)})` : f.health != null ? ' (area greenness)' : ' (little plant life)'}. Thriving = lydian, Steady = major, Stressed = minor, Still = open fourths. Now: ${g.mode}, ${g.modeSub}.`;
    if (id === 'space') return `From rainfall${f.rain != null ? `: ${Math.round(f.rain)} mm a year` : ''}. Wetter places get more reverb.`;
    if (id === 'tempo') return `From temperature${f.temp != null ? ` (${f.temp.toFixed(1)} °C)` : ''}. Warmer = faster. Sets the city pulse and how fast cliffs move the sound.`;
    return `From plant health. Healthy ground breathes slowly, stressed ground faster. One breath = ${g.breath}.`;
  }
  function openTile(id, el) {
    const O = GZ.over, P = GZ.params, A0 = P.auto || {};
    let ctl = '';
    if (id === 'key') ctl = `<div class="opts">${GZ.ROOT_NAMES.map((n, i) => `<button class="chip xs" data-v="${i}" aria-pressed="${O.key === i}">${n}</button>`).join('')}</div>`;
    if (id === 'mode') ctl = `<div class="opts">${Object.entries(GZ.MODES).map(([k, n]) => `<button class="chip xs" data-v="${k}" aria-pressed="${O.mode === k}">${n}</button>`).join('')}</div>`;
    if (id === 'space') ctl = `<label class="sl">Reverb <input type="range" min="0" max="1" step="0.01" value="${O.space ?? A0.space ?? 0.45}"><output></output></label>`;
    if (id === 'tempo') ctl = `<label class="sl">BPM <input type="range" min="50" max="150" step="1" value="${Math.round(O.tempo ?? P.tempo)}"><output></output></label>`;
    if (id === 'breath') ctl = `<label class="sl">Seconds <input type="range" min="2" max="20" step="0.1" value="${(O.breath ?? 1 / P.breath).toFixed(1)}"><output></output></label>`;
    pop.innerHTML = `<h4>${TILES.find(t => t.id === id).n === 'BPM' ? 'Tempo' : TILES.find(t => t.id === id).n}</h4><p>${tileWhy(id)}</p>${ctl}<div class="pfoot"><button class="chip xs" data-auto ${O[id] == null ? 'aria-pressed="true"' : ''}>Auto from data</button><button class="chip xs" data-close>Done</button></div>`;
    pop.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { GZ.setOver(id, id === 'key' ? +b.dataset.v : b.dataset.v); render(); openTile(id, el); }));
    const r = pop.querySelector('input[type=range]'), out = pop.querySelector('output');
    if (r) { const show = () => (out.textContent = id === 'space' ? Math.round(r.value * 100) + '%' : id === 'tempo' ? r.value : (+r.value).toFixed(1) + ' s'); show();
      r.addEventListener('input', () => { show(); GZ.setOver(id, +r.value); render(); pop.querySelector('[data-auto]').removeAttribute('aria-pressed'); }); }
    pop.querySelector('[data-auto]').addEventListener('click', () => { GZ.setOver(id, null); render(); openTile(id, el); });
    pop.querySelector('[data-close]').addEventListener('click', () => (pop.hidden = true));
    pop.hidden = false;
    const br = el.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(innerWidth - 300, br.left)) + 'px'; pop.style.top = Math.max(60, br.top - pop.offsetHeight - 8) + 'px';
  }
  // flip the strip between the place tiles and the wavetable controls (fixed height, crossfade, no jump)
  const HINTS = { place: 'Set by the data · click one to change it', wave: 'Shape the land’s oscillator' };
  document.querySelectorAll('[data-face]').forEach(b => b.addEventListener('click', () => {
    const f = b.dataset.face; $('strip').dataset.face = f; $('shint').textContent = HINTS[f];
    document.querySelectorAll('.tabs [data-face]').forEach(x => x.setAttribute('aria-selected', x === b));
    $('rack').classList.toggle('wavefocus', f === 'wave'); $('gpop').hidden = true;
  }));

  /* ---------- knobs ---------- */
  const HELP = {
    Level: 'how loud this layer is', Tone: 'darker ↔ brighter', Res: 'resonance, a ringing peak at the filter', Pan: 'left ↔ right', Space: 'how much reverb',
    Blend: 'how much of the sound comes from the land\'s shape (terrain) vs. what the satellite sees (place)',
    Position: 'which west→east slice of the land is the waveform. North at the start, south at the end',
    Scan: 'how far the position drifts on its own, in time with the breath',
    Contour: 'how strongly cliffs on the played slice move the sound. Rises open the filter, drops darken it',
    Sens: 'how small a slope still counts as a cliff',
    Speed: 'how fast Scan moves through the slices (1× = with the breath)',
    Warp: 'bends the waveform’s phase: left squeezes the start, right stretches it (a brighter, vowel-like shift)',
    Smooth: 'rounds off the land’s jagged edges, removing the upper harmonics',
    Detune: 'spreads the three terrain voices apart for a wider, chorused drone',
    Octave: 'moves the terrain drone up or down an octave',
    Attack: 'how fast a note fades in', Decay: 'how fast it falls to the sustain level', Sustain: 'level while the key is held', Release: 'fade after you let go', Volume: 'keys volume',
  };
  function knob(label, min, max, val, on, fmt = v => v.toFixed(2), help = '') {
    const w = document.createElement('div'); w.className = 'knob'; w.tabIndex = 0; w.setAttribute('role', 'slider');
    w.setAttribute('aria-label', label); w.setAttribute('aria-valuemin', min); w.setAttribute('aria-valuemax', max); w.title = 'Drag up or down · double-click to reset';
    w.innerHTML = `<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="13" fill="none" stroke="var(--line2)" stroke-width="3"/><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><line x1="17" y1="17" x2="17" y2="7" stroke="var(--fg)" stroke-width="2" stroke-linecap="round"/></svg><span>${label}</span>`;
    const arc = w.querySelector('path'), ln = w.querySelector('line'), def = val;
    if (help || HELP[label]) w.dataset.help = `${label}: ${help || HELP[label]}`;
    // live value (modulation) shown as a dot riding the ring, like Serum/Vital's modulation indicators
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.setAttribute('r', 2.6); dot.setAttribute('class', 'live'); dot.style.display = 'none';
    w.querySelector('svg').append(dot);
    w.live = v => {
      if (v == null) { dot.style.display = 'none'; return; }
      const a = (-135 + (Math.max(min, Math.min(max, v)) - min) / (max - min) * 270 - 90) * Math.PI / 180;
      dot.setAttribute('cx', 17 + 13 * Math.cos(a)); dot.setAttribute('cy', 17 + 13 * Math.sin(a)); dot.style.display = '';
    };
    const draw = () => {
      const n = (val - min) / (max - min), a0 = -135, a = a0 + n * 270, rad = d => (d - 90) * Math.PI / 180;
      const p = d => `${17 + 13 * Math.cos(rad(d))} ${17 + 13 * Math.sin(rad(d))}`;
      arc.setAttribute('d', n > 0.002 ? `M ${p(a0)} A 13 13 0 ${n * 270 > 180 ? 1 : 0} 1 ${p(a)}` : '');
      ln.setAttribute('transform', `rotate(${a} 17 17)`); w.setAttribute('aria-valuenow', val.toFixed(2)); w.setAttribute('aria-valuetext', fmt(val));
    };
    const set = v => { val = Math.max(min, Math.min(max, v)); draw(); on(val); };
    let y0 = 0, v0 = 0;
    w.addEventListener('pointerdown', e => { y0 = e.clientY; v0 = val; w.setPointerCapture(e.pointerId); });
    w.addEventListener('pointermove', e => { if (w.hasPointerCapture(e.pointerId)) set(v0 + (y0 - e.clientY) / 140 * (max - min)); });
    w.addEventListener('dblclick', () => set(def));
    w.addEventListener('keydown', e => { const s = (max - min) / 40; if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(val + s); e.preventDefault(); e.stopPropagation(); } if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(val - s); e.preventDefault(); e.stopPropagation(); } });
    w.addEventListener('gz-set', e => { val = Math.max(min, Math.min(max, e.detail)); draw(); });
    draw(); return w;
  }

  /* ---------- layer cards with details ---------- */
  const MODS = {
    glass: 'Ice <b>→</b> loudness, shimmer, register',
    flow: 'Water <b>→</b> loudness, drips',
    canopy: 'Vegetation <b>→</b> loudness · health <b>→</b> filter',
    bedrock: 'Bare ground <b>→</b> drone, grit',
    grid: 'Built <b>→</b> level · roads <b>→</b> step pattern · rail <b>→</b> accents',
    spark: 'Texture <b>→</b> chime rate',
    ridge: 'Elevation <b>→</b> wavetable · cliffs <b>→</b> filter motion',
    swell: 'Wave height <b>→</b> depth · period <b>→</b> LFO rate',
    critters: 'Birds <b>→</b> chirps · insects <b>→</b> trill · frogs <b>→</b> croaks',
    glow: 'Night lights <b>→</b> pad brightness',
  };
  const cards = GZ.LAYERS.map(L => {
    const c = document.createElement('article'); c.className = 'card'; c.style.setProperty('--c', L.color);
    c.innerHTML = `<header><span class="dot"></span><h3>${L.name}</h3><span class="src">${L.source}</span><span class="amt">0%</span></header>
      <canvas width="180" height="40" aria-hidden="true"></canvas>
      <div class="ctrls"><div class="mod">${MODS[L.id]}</div></div>
      <details><summary aria-label="Details">⋯</summary><div class="more"><div class="dk"></div><dl class="ro"></dl></div></details>`;
    const ctrls = c.querySelector('.ctrls');
    c.dataset.help = `${L.name} (${L.source}): ${MODS[L.id].replace(/<[^>]+>/g, '')}. Open ⋯ for tone, resonance, pan, reverb and live values`;
    ctrls.append(knob('Level', 0, 1.6, 1, v => { L.level = v; GZ.refresh(); }));
    const m = document.createElement('button'); m.className = 'mute'; m.textContent = 'Mute'; m.setAttribute('aria-pressed', 'false');
    m.addEventListener('click', () => { L.mute = !L.mute; m.setAttribute('aria-pressed', L.mute); c.classList.toggle('off', L.mute); GZ.refresh(); });
    ctrls.append(m);
    c.querySelector('.dk').append(
      knob('Tone', -1, 1, 0, v => { L.tone = v; GZ.refresh(); }),
      knob('Res', 0, 1, L.res, v => { L.res = v; GZ.refresh(); }),
      knob('Pan', -1, 1, L.pan, v => { L.pan = v; GZ.refresh(); }, v => (Math.abs(v) < 0.05 ? 'centre' : v < 0 ? 'left ' + Math.round(-v * 100) : 'right ' + Math.round(v * 100))),
      knob('Space', 0, 1, L.space, v => { L.space = v; GZ.refresh(); }));
    $('layers').append(c);
    return { L, c, cv: c.querySelector('canvas'), amt: c.querySelector('.amt'), ro: c.querySelector('.ro'), det: c.querySelector('details'), buf: null };
  });
  cards.forEach(k => {
    const dot = k.c.querySelector('.dot'); dot.dataset.help = `Hold to hear only ${k.L.name}`; dot.tabIndex = 0;
    const off = () => { if (dot.classList.contains('pv')) { dot.classList.remove('pv'); GZ.preview(k.L.id, false); } };
    dot.addEventListener('pointerdown', e => { e.preventDefault(); dot.setPointerCapture(e.pointerId); dot.classList.add('pv'); GZ.preview(k.L.id, true); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => dot.addEventListener(ev, off));
  });
  function readouts() {
    cards.forEach(k => {
      if (!k.det.open) return;
      const rows = cur?.ocean ? [['Open ocean', 'silent']] : k.L.readout.length ? k.L.readout : [[k.L.source, Math.round((k.L.amount || 0) * 100) + '%'], ['Press play for live values', '']];
      k.ro.innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
    });
  }
  setInterval(readouts, 300);
  cards.forEach(k => k.det.addEventListener('toggle', readouts));

  /* ---------- terrain panel ---------- */
  let hshade = null;
  const TCL = GZ.terrainCtl;
  const blendFmt = v => `${Math.round((1 - v) * 100)}% place · ${Math.round(v * 100)}% terrain`;
  const blends = [];
  const setBlendAll = (v, from) => { GZ.setBlend(v); blends.forEach(k => k !== from && k.dispatchEvent(new CustomEvent('gz-set', { detail: v }))); voiceText(); };
  const mkBlend = () => { const k = knob('Blend', 0, 1, GZ.terrainCtl.blend, v => setBlendAll(v, k), blendFmt); blends.push(k); return k; };
  $('tctrls').append(mkBlend());
  const bl = document.createElement('div'); bl.className = 'blendlbl'; bl.innerHTML = '<b>Blend</b><span>Place ←→ Terrain</span><small>how much of the sound comes from what the satellite sees vs. the shape of the land</small>';
  $('tctrls').append(bl);
  const pctF = v => Math.round(v * 100) + '%';
  const posKnob = knob('Position', 0, 1, TCL.pos, v => { TCL.pos = v; GZ.refresh(); }, v => (v < 0.05 ? 'north edge' : v > 0.95 ? 'south edge' : Math.round(v * 100) + '% south'));
  $('wtCtrls').append(posKnob,
    knob('Scan', 0, 1, TCL.scan, v => { TCL.scan = v; }, v => (v < 0.02 ? 'off' : pctF(v))),
    knob('Speed', 0.25, 4, TCL.rate, v => { TCL.rate = v; }, v => v.toFixed(2) + '×'),
    knob('Warp', -1, 1, TCL.warp, v => GZ.setWave('warp', v), v => (Math.abs(v) < 0.03 ? 'none' : v.toFixed(2))),
    knob('Smooth', 0, 1, TCL.smooth, v => GZ.setWave('smooth', v), pctF),
    knob('Detune', 0, 1, TCL.detune, v => GZ.setWave('detune', v), v => Math.round(v * 30) + ' cents'),
    knob('Octave', -2, 1, TCL.oct, v => GZ.setWave('oct', Math.round(v)), v => (Math.round(v) > 0 ? '+' : '') + Math.round(v)),
    knob('Contour', 0, 1, TCL.contour, v => { TCL.contour = v; }, pctF),
    knob('Sens', 0, 1, TCL.sens, v => GZ.setSens(v), pctF));
  const q = document.createElement('button'); q.className = 'chip xs'; q.textContent = 'Lock to beat';
  q.dataset.help = 'Lock to beat: cliffs move the sound on 16th notes instead of exactly where they sit'; q.setAttribute('aria-pressed', 'true');
  q.addEventListener('click', () => { TCL.quant = !TCL.quant; q.setAttribute('aria-pressed', TCL.quant); GZ.refresh(); });
  $('lockSlot').append(q);
  // drag on the height map to choose the row
  const hm = $('hmap'), hx = hm.getContext('2d'), wv = $('wtview'), wx = wv.getContext('2d');
  const pickRow = e => { const r = hm.getBoundingClientRect(); TCL.pos = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); posKnobSync(); GZ.refresh(); };
  const posKnobSync = () => posKnob.dispatchEvent(new CustomEvent('gz-set', { detail: TCL.pos }));
  hm.addEventListener('pointerdown', e => { hm.setPointerCapture(e.pointerId); pickRow(e); });
  hm.addEventListener('pointermove', e => { if (hm.hasPointerCapture(e.pointerId)) pickRow(e); });
  const tCol = h => (h.up ? '#ffd36b' : '#4cc7d6');
  function drawTerrain() {
    const S = GZ.terrainState(), W = hm.width, H = hm.height;
    hx.fillStyle = '#0c0907'; hx.fillRect(0, 0, W, H);
    wx.fillStyle = '#0c0907'; wx.fillRect(0, 0, wv.width, wv.height);
    if (!S.ter || !hshade) { hx.fillStyle = '#7d6b5e'; hx.font = '13px "JetBrains Mono"'; hx.textAlign = 'center'; hx.fillText($('tsub').textContent, W / 2, H / 2); return; }
    hx.imageSmoothingEnabled = true; hx.drawImage(hshade, 0, 0, W, H);
    const F = S.wt.F, N = S.wt.N, fpos = S.pos * (F - 1), walk = GZ.walker();
    const rowY = fi => (GZ.rowOf(fi) + 0.5) / 128 * H;
    // the row being played
    const y = (fpos / (F - 1) * 127 + 0.5) / 128 * H;
    hx.strokeStyle = 'rgba(255,138,61,.9)'; hx.lineWidth = 2; hx.beginPath(); hx.moveTo(0, y); hx.lineTo(W, y); hx.stroke();
    // transients: faint on every row, bright on the played row
    S.tr.forEach((hits, fi) => {
      const on = fi === S.frame, yy = rowY(fi);
      hits.forEach(h => { hx.fillStyle = tCol(h); hx.globalAlpha = on ? 1 : 0.18; hx.beginPath(); hx.arc(h.x * W, yy, on ? 2.5 + h.s * 4 : 1.2, 0, 7); hx.fill(); });
    });
    hx.globalAlpha = 1;
    if (walk) {   // the walker crossing the bar
      const wy = y, wxp = walk.x * W;
      hx.strokeStyle = '#fff'; hx.lineWidth = 1.5; hx.beginPath(); hx.arc(wxp, wy, 6, 0, 7); hx.stroke();
      S.tr[S.frame].forEach(h => { const dt = walk.x - h.x; if (dt >= 0 && dt < 0.06) { hx.strokeStyle = tCol(h); hx.globalAlpha = 1 - dt / 0.06; hx.lineWidth = 2; hx.beginPath(); hx.arc(h.x * W, wy, 6 + dt * 300, 0, 7); hx.stroke(); } });
      hx.globalAlpha = 1;
    }
    // wavetable stack: back = north
    const VW = wv.width, VH = wv.height, step = 2, n = F / step, padL = 18, padB = 26, span = VW - padL - 120, dx = 100 / n, dy = (VH - padB - 70) / n, amp = 34;
    const d = S.wt.data;
    for (let j = 0; j < n; j++) {
      const fi = j * step, ox = padL + j * dx, oy = 40 + j * dy, base = fi * N, near = Math.abs(fi - fpos) < step;
      wx.beginPath();
      for (let i = 0; i < N; i += 2) { const px = ox + i / (N - 1) * span, py = oy - d[base + i] * amp; i ? wx.lineTo(px, py) : wx.moveTo(px, py); }
      wx.lineTo(ox + span, oy + 40); wx.lineTo(ox, oy + 40); wx.closePath();
      wx.fillStyle = '#0c0907'; wx.fill();
      wx.strokeStyle = near ? 'transparent' : `rgba(255,179,107,${0.18 + 0.5 * j / n})`; wx.lineWidth = 1; 
      wx.beginPath(); for (let i = 0; i < N; i += 2) { const px = ox + i / (N - 1) * span, py = oy - d[base + i] * amp; i ? wx.lineTo(px, py) : wx.moveTo(px, py); } wx.stroke();
    }
    // the live frame, interpolated exactly as the oscillator reads it
    const f0 = Math.floor(fpos), f1 = Math.min(F - 1, f0 + 1), w = fpos - f0, jx = fpos / step, ox = padL + jx * dx, oy = 40 + jx * dy;
    wx.strokeStyle = '#ff8a3d'; wx.lineWidth = 2.2; wx.shadowColor = '#ff8a3d'; wx.shadowBlur = 10; wx.beginPath();
    for (let i = 0; i < N; i++) { const v = d[f0 * N + i] * (1 - w) + d[f1 * N + i] * w, px = ox + i / (N - 1) * span, py = oy - v * amp * 1.15; i ? wx.lineTo(px, py) : wx.moveTo(px, py); }
    wx.stroke(); wx.shadowBlur = 0;
    S.tr[S.frame].forEach(h => { wx.fillStyle = tCol(h); wx.beginPath(); wx.arc(ox + h.x * span, oy + 10, 2 + h.s * 3, 0, 7); wx.fill(); });
    wx.fillStyle = '#b6a293'; wx.font = '16px "JetBrains Mono"'; wx.textAlign = 'left';
    wx.fillText('N', padL - 12, 46); wx.fillText('S', padL + n * dx - 6, 40 + n * dy + 30);
    wx.textAlign = 'right'; wx.fillText(`frame ${S.frame + 1}/64 · ${S.tr[S.frame].length} cliffs`, VW - 12, 24);
    if (!S.ready && GZ.isPlaying()) { wx.textAlign = 'left'; wx.fillText('wavetable engine starting…', 12, 24); }
  }

  /* ---------- macros: Land · Life · Air · Water ---------- */
  const MAC = [
    { k: 'land', n: 'Land', c: '#ffb36b', help: 'Land: how strongly the ground itself plays. Terrain wavetable, ice, rock, texture, earthquakes' },
    { k: 'life', n: 'Life', c: '#8fd16f', help: 'Life: plants, animals and people. Canopy, birds/insects/frogs, city pulse, roads, rail, night lights' },
    { k: 'air', n: 'Air', c: '#c9a7ff', help: 'Air: what the air is doing to the sound. Bad air = noise (PM2.5), distortion (NO₂), crush (dust); methane detunes, CO₂ makes it drift' },
    { k: 'water', n: 'Water', c: '#4cc7d6', help: 'Water: water cover, rain (reverb), ocean waves (swell), rivers (delay feedback)' },
  ];
  const macEls = {};
  $('macros').append(...MAC.map(m => {
    const d = document.createElement('div'); d.className = 'mac'; d.style.setProperty('--c', m.c); d.dataset.help = m.help;
    const kn = knob(m.n, 0, 1.5, GZ.MACROS[m.k], v => GZ.setMacro(m.k, v), v => Math.round(v * 100) + '%', m.help.split(': ')[1]);
    const t = document.createElement('div'); t.innerHTML = `<h4>${m.n}</h4><p>loading…</p>`;
    const me = document.createElement('div'); me.className = 'meter'; me.innerHTML = '<b></b>';
    d.append(kn, t, me); macEls[m.k] = { kn, p: t.querySelector('p'), bar: me.querySelector('b') };
    return d;
  }));
  GZ.setMacroUI = (k, v) => { GZ.setMacro(k, v); macEls[k].kn.dispatchEvent(new CustomEvent('gz-set', { detail: v })); };
  function macroText() {
    const C = Object.fromEntries(GZ.CONN.map(c => [c.id, c])), E = GZ.earthData(), on = id => C[id].has;
    const txt = {
      land: [on('relief') && 'relief ' + C.relief.txt, on('quake') && C.quake.txt].filter(Boolean).join(' · '),
      life: [E.life && `${E.life.birds + E.life.insects + E.life.frogs} species`, on('lights') && 'lights ' + C.lights.txt.replace(' bright', ''), on('roads') && C.roads.txt].filter(Boolean).join(' · '),
      air: [GZ.aqiText(), on('ch4') && 'CH₄ ' + C.ch4.txt.replace(' µg/m³', '')].filter(Boolean).join(' · '),
      water: [on('water') && 'water ' + C.water.txt, on('waveh') && 'waves ' + C.waveh.txt, on('river') && 'river ' + C.river.txt].filter(Boolean).join(' · '),
    };
    MAC.forEach(m => {
      const rows = GZ.CONN.filter(c => c.group === m.k && c.has), lvl = rows.length ? rows.reduce((a, c) => a + c.n, 0) / rows.length : 0;
      macEls[m.k].p.textContent = cur?.ocean && m.k !== 'water' ? 'open ocean' : txt[m.k] || 'loading…';
      macEls[m.k].bar.style.width = Math.round(Math.min(1, lvl * 1.5) * 100) + '%';
    });
  }

  /* ---------- connections list ---------- */
  const GCOL = Object.fromEntries(MAC.map(m => [m.k, m.c])), connRows = [];
  $('connList').append(...MAC.map(m => {
    const g = document.createElement('div'); g.className = 'cgrp';
    g.innerHTML = `<h5 style="color:${m.c}">${m.n}</h5>`;
    GZ.CONN.filter(c => c.group === m.k).forEach(c => {
      const r = document.createElement('div'); r.className = 'crow'; r.dataset.help = `${c.data} → ${c.synth}: ${c.why}`;
      r.innerHTML = `<span class="d">${c.data}</span><span class="v">—</span><span class="m"><b style="background:${m.c}"></b></span><span class="ar">→</span><span class="s">${c.synth}</span>` +
        (c.fixed ? '<span class="fx">always on</span>' : `<input type="range" min="0" max="1.5" step="0.01" value="${c.depth}" aria-label="${c.data} depth">`);
      const inp = r.querySelector('input'); if (inp) { inp.addEventListener('input', () => GZ.setDepth(c.id, +inp.value)); inp.addEventListener('dblclick', () => { inp.value = 1; GZ.setDepth(c.id, 1); }); }
      g.append(r); connRows.push({ c, r, v: r.querySelector('.v'), b: r.querySelector('.m b') });
    });
    return g;
  }));
  function connText() {
    if ($('drawer').hidden) return;
    connRows.forEach(({ c, r, v, b }) => { v.textContent = c.txt; b.style.width = Math.round(c.n * 100) + '%'; r.classList.toggle('none', !c.has); });
  }
  setInterval(() => { if (!$('rack').hidden) { macroText(); connText(); } }, 400);
  $('openConns').addEventListener('click', () => { $('drawer').hidden = false; connText(); });
  $('closeConns').addEventListener('click', () => { $('drawer').hidden = true; });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') $('drawer').hidden = true; });

  /* ---------- record + produce ---------- */
  let rec = null, chunks = [], take = null;
  const pick = a => a[Math.floor(Math.random() * a.length)];
  // a title from the place itself: its mood and what covers it
  function makeTitle() {
    const f = cur || {}, g = GZ.globalText(), E = GZ.earthData();
    const moodW = { Thriving: ['Bloom', 'Verdant', 'Radiant'], Steady: ['Drift', 'Amber', 'Slow'], Stressed: ['Ember', 'Thirst', 'Dusk'], Still: ['Hush', 'Quiet', 'Still'] }[g.mode] || ['Distant'];
    const cover = f.ocean ? 'water' : ['ice', 'water', 'veg', 'bare', 'urban'].reduce((a, k) => ((f[k] || 0) > (f[a] || 0) ? k : a), 'bare');
    const coverW = { ice: ['Glass', 'Frost', 'Glacier'], water: ['Tide', 'Current', 'Swell'], veg: ['Canopy', 'Moss', 'Fern'], bare: ['Stone', 'Ochre', 'Dust'], urban: ['Neon', 'Grid', 'Concrete'] }[cover];
    const first = E.air?.aqi > 100 ? 'Haze' : pick(moodW);
    const place = ($('placeName').textContent || 'Somewhere').split(',')[0].trim();
    return `${first} ${pick(coverW)} ${pick(['over', 'of', 'at', 'above'])} ${place}`;
  }
  const stamp = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const clean = x => x.replace(/[\\/:*?"<>|]/g, '').trim();
  function toWav(ab) {
    const ch = Math.min(2, ab.numberOfChannels), n = ab.length, sr = ab.sampleRate, buf = new ArrayBuffer(44 + n * ch * 2), v = new DataView(buf);
    const w = (o, str) => [...str].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * ch * 2, true);
    const data = [...Array(ch)].map((_, c) => ab.getChannelData(c)); let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = Math.max(-1, Math.min(1, data[c][i])); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
    return new Blob([buf], { type: 'audio/wav' });
  }
  function recStart() {
    if (rec) return;
    const stream = GZ.recordStream(), type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
    if (!type) { $('status').textContent = 'Recording is not supported in this browser'; return; }
    chunks = []; rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 256000 });
    const started = new Date(), place = $('placeName').textContent || 'Somewhere', title = makeTitle();
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      rec = null; $('rec').setAttribute('aria-pressed', 'false'); $('rec').textContent = '● Record';
      let blob = new Blob(chunks, { type }), ext = type.includes('mp4') ? 'm4a' : 'webm', dur = 0;
      try { const ab = await GZ.ctx().decodeAudioData(await blob.arrayBuffer()); blob = toWav(ab); ext = 'wav'; dur = ab.duration; } catch (e) { /* keep the compressed file */ }
      showTake({ blob, ext, dur, place, title, when: started });
    };
    rec.start(1000); $('rec').setAttribute('aria-pressed', 'true'); $('rec').textContent = '■ Stop';
  }
  const recStop = () => rec && rec.state !== 'inactive' && rec.stop();
  // after a recording: listen, rename, then download or discard. Nothing downloads on its own.
  function showTake(t) {
    if (take) URL.revokeObjectURL(take.url);
    take = { ...t, url: URL.createObjectURL(t.blob) };
    const mm = Math.floor(t.dur / 60), ss = String(Math.round(t.dur % 60)).padStart(2, '0');
    $('take').innerHTML = `<p class="kicker">New take · ${t.dur ? `${mm}:${ss}` : ''}</p>
      <input id="takeTitle" value="${t.title.replace(/"/g, '&quot;')}" aria-label="Title" spellcheck="false">
      <p class="meta">${t.place} · ${t.when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
      <audio controls src="${take.url}"></audio>
      <div class="pfoot"><button class="chip sm" id="takeDl" aria-pressed="true">Download .${t.ext}</button><button class="chip sm" id="takeNo">Discard</button></div>`;
    $('take').hidden = false;
    $('takeDl').addEventListener('click', () => {
      const name = `Geoizer — ${clean($('takeTitle').value || t.title)} — ${clean(t.place)} — ${stamp(t.when)}.${t.ext}`;
      const a = document.createElement('a'); a.href = take.url; a.download = name; a.click();
      $('status').textContent = 'Saved to Downloads: ' + name; $('take').hidden = true;
    });
    $('takeNo').addEventListener('click', () => { $('take').hidden = true; URL.revokeObjectURL(take.url); take = null; });
  }
  $('rec').addEventListener('click', async () => { await GZ.ensure(); rec ? recStop() : recStart(); });

  // A 2½-minute arrangement: macro and blend keyframes, years drifting underneath.
  const SONG = [
    { at: 0, name: 'Intro', land: 1, life: 0, air: 0, water: 0, blend: 1, t: 0 },
    { at: 18, name: 'Rise', land: 1, life: 0.5, air: 0, water: 0.6, blend: 0.75, t: 0.5 },
    { at: 45, name: 'Bloom', land: 1, life: 1.1, air: 0.25, water: 1, blend: 0.5, t: 2.5 },
    { at: 80, name: 'The air turns', land: 0.9, life: 0.9, air: 1.3, water: 0.9, blend: 0.45, t: 5 },
    { at: 112, name: 'Return', land: 1, life: 0.5, air: 0.4, water: 0.5, blend: 0.8, t: 7 },
    { at: 138, name: 'Fade', land: 0.8, life: 0, air: 0, water: 0.2, blend: 1, t: 7 },
    { at: 152, name: 'End', land: 0, life: 0, air: 0, water: 0, blend: 1, t: 7 },
  ];
  let song = null;
  async function produce() {
    if (song) { endSong(true); return; }
    if (!cur) { $('status').textContent = 'Drop a pin first'; return; }
    await GZ.ensure(); if (!GZ.isPlaying()) await togglePlay();
    drifting = false; $('drift').setAttribute('aria-pressed', 'false');
    song = { t0: performance.now(), saved: { ...GZ.MACROS, blend: GZ.terrainCtl.blend, t } };
    $('produce').setAttribute('aria-pressed', 'true'); $('produce').textContent = 'Stop'; $('prog').hidden = false;
    recStart();
  }
  function endSong(cancel) {
    const s0 = song.saved; song = null;
    ['land', 'life', 'air', 'water'].forEach(k => GZ.setMacroUI(k, s0[k])); setBlendAll(s0.blend); t = s0.t; render();
    $('produce').setAttribute('aria-pressed', 'false'); $('produce').textContent = 'Produce track'; $('prog').hidden = true;
    recStop(); if (!cancel && GZ.isPlaying()) togglePlay();
  }
  function songFrame() {
    if (!song) return;
    const el = (performance.now() - song.t0) / 1000, end = SONG[SONG.length - 1].at;
    if (el >= end) { endSong(false); return; }
    let i = 0; while (i < SONG.length - 2 && SONG[i + 1].at <= el) i++;
    const a = SONG[i], b = SONG[i + 1], f = (el - a.at) / (b.at - a.at), L = (x, y) => x + (y - x) * f;
    ['land', 'life', 'air', 'water'].forEach(k => { const v = L(a[k], b[k]); if (Math.abs(v - GZ.MACROS[k]) > 0.004) GZ.setMacroUI(k, v); });
    const bl = L(a.blend, b.blend); if (Math.abs(bl - GZ.terrainCtl.blend) > 0.004) setBlendAll(bl);
    const tt = L(a.t, b.t); if (Math.abs(tt - t) > 0.004) { t = tt; render(); }
    $('progLbl').textContent = a.name; $('progBar').style.width = (el / end * 100).toFixed(1) + '%';
  }
  $('produce').addEventListener('click', produce);
  $('openConns').textContent = `All ${GZ.CONN.length} connections →`;

  /* ---------- render ---------- */
  function render() {
    $('t').value = t; globeYear(t);
    [...$('ticks').children].forEach((s, i) => s.classList.toggle('on', i === Math.round(t)));
    if ($('rack').hidden) return;
    drawViewer();
    if (!feats.some(Boolean)) return;
    cur = featAt(t);
    GZ.setFeatures(cur);
    $('rack').classList.toggle('ocean', !!cur.ocean);
    $('oceanNote').hidden = !cur.ocean;
    if (cur.ocean) $('oceanNote').querySelector('span').textContent = GZ.earthData().marine ? 'No land to read, so only the waves play: wave height sets the swell depth, wave period sets its rate.' : 'No land to read here, so the machine is silent. Try a coast or an island.';
    const g = GZ.globalText();
    $('mv-key').textContent = cur.ocean ? '—' : g.key; $('mv-mode').textContent = cur.ocean ? 'Silent' : g.mode; $('mv-space').textContent = cur.ocean ? '—' : g.space;
    $('mv-tempo').textContent = cur.ocean ? '—' : g.tempo; $('mv-breath').textContent = cur.ocean ? '—' : g.breath;
    TILES.forEach(m => ($('mm-' + m.id).hidden = GZ.over[m.id] == null));
    cards.forEach(k => { const a = cur.ocean ? 0 : (k.L.amount || 0); k.amt.textContent = Math.round(a * 100) + '%'; k.c.style.setProperty('--amt', Math.min(1, a * 1.6).toFixed(3)); });
    markScale(); voiceText();
  }

  /* ---------- play ---------- */
  async function togglePlay() {
    const on = await GZ.toggle();
    ['play'].forEach(id => { const b = $(id); b.setAttribute('aria-pressed', on); b.textContent = on ? '❚❚' : '▶'; b.setAttribute('aria-label', on ? 'Pause' : 'Play'); });
    if (cur) GZ.setFeatures(cur);
  }
  $('play').addEventListener('click', togglePlay);

  /* ---------- keyboard ---------- */
  const KB = $('keys'); let octave = 3;
  const SPAN = 25;   // two octaves + top C
  const BLACK = [1, 3, 6, 8, 10], PCN = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const keyEls = new Map();
  function buildKeys() {
    KB.replaceChildren(); keyEls.clear();
    const base = 12 * (octave + 1);
    let white = 0;
    for (let i = 0; i < SPAN; i++) {
      const m = base + i, pc = m % 12, k = document.createElement('div');
      const isB = BLACK.includes(pc);
      k.className = 'k ' + (isB ? 'b' : 'w'); k.dataset.m = m; k.setAttribute('aria-hidden', 'true');
      if (!isB) { k.style.setProperty('--i', white++); if (pc === 0) k.innerHTML = `<em>C${Math.floor(m / 12) - 1}</em>`; }
      else k.style.setProperty('--i', white);
      KB.append(k); keyEls.set(m, k);
    }
    KB.style.setProperty('--whites', white);
    $('oct').textContent = 'C' + octave + '–C' + (octave + 2);
    markScale();
  }
  function markScale() { keyEls.forEach((k, m) => k.classList.toggle('sc', !!cur && !cur.ocean && GZ.inScale(m))); }
  function voiceText() {
    const mix = GZ.voiceMix().sort((a, b) => b[1] - a[1]).slice(0, 3);
    const nm = { glass: 'glass', canopy: 'warm saw', flow: 'water', bedrock: 'grit', grid: 'pluck', spark: 'bell' }, b = GZ.terrainCtl.blend, hasT = !!GZ.terrainState().wt;
    const parts = hasT && b > 0.97 ? [] : mix.map(([k, v]) => `${nm[k]} ${Math.round(v * 100)}%`);
    if (hasT && b > 0.03) parts.unshift(`terrain wave ${Math.round(b * 100)}%`);
    $('voice').textContent = !cur ? 'Drop a pin to give the keys a voice' : cur.ocean ? 'Open ocean · the keys are silent' : 'Voice: ' + parts.join(' · ');
  }
  const down = new Map(); // input source -> midi note
  function press(src, m, vel = 0.8) {
    if (down.has(src)) return;
    down.set(src, m);
    const pm = GZ.noteOn(m, vel);
    keyEls.get(m)?.classList.add('on');
    if (pm !== false && pm !== m) keyEls.get(pm)?.classList.add('snap');
    if (pm === false) flash();
  }
  function release(src) {
    const m = down.get(src); if (m == null) return; down.delete(src);
    GZ.noteOff(m);
    keyEls.get(m)?.classList.remove('on');
    if (![...down.values()].length) keyEls.forEach(k => k.classList.remove('snap'));
  }
  function flash() { const v = $('voice'); v.classList.remove('nope'); void v.offsetWidth; v.classList.add('nope'); }
  KB.addEventListener('pointerdown', e => {
    const k = e.target.closest('.k'); if (!k) return; e.preventDefault();
    const r = k.getBoundingClientRect(), vel = 0.45 + 0.55 * Math.min(1, (e.clientY - r.top) / r.height);  // lower on the key = louder
    press('p' + e.pointerId, +k.dataset.m, vel);
    KB.setPointerCapture(e.pointerId);
  });
  KB.addEventListener('pointermove', e => {
    if (!down.has('p' + e.pointerId)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.k');
    if (el && +el.dataset.m !== down.get('p' + e.pointerId)) { release('p' + e.pointerId); press('p' + e.pointerId, +el.dataset.m); }
  });
  ['pointerup', 'pointercancel'].forEach(ev => KB.addEventListener(ev, e => release('p' + e.pointerId)));
  // computer keyboard: A W S E D F T G Y H U J K O L P ; ' play a piano row; Z / X shift the octave
  const MAP = 'awsedftgyhujkolp;\'';
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const tag = e.target.tagName; if ((tag === 'INPUT' && !['range', 'checkbox'].includes(e.target.type)) || tag === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    if (k === 'z') { shiftOct(-1); return; } if (k === 'x') { shiftOct(1); return; }
    const i = MAP.indexOf(k); if (i < 0) return;
    e.preventDefault(); press('k' + k, 12 * (octave + 1) + i, 0.8);
  });
  window.addEventListener('keyup', e => release('k' + e.key.toLowerCase()));
  window.addEventListener('blur', () => [...down.keys()].forEach(release));
  function shiftOct(d) { [...down.keys()].forEach(release); octave = Math.max(1, Math.min(6, octave + d)); buildKeys(); }
  $('octDown').addEventListener('click', () => shiftOct(-1)); $('octUp').addEventListener('click', () => shiftOct(1));
  // info line: hover any control to learn what it does (like Ableton's Info View)
  const info = $('info'), infoDef = info.textContent;
  document.addEventListener('pointerover', e => { const h = e.target.closest('[data-help]'); if (h) { info.textContent = h.dataset.help; info.classList.add('on'); } else if (info.classList.contains('on')) { info.textContent = infoDef; info.classList.remove('on'); } });
  $('snap').addEventListener('click', e => { GZ.keys.snap = !GZ.keys.snap; e.currentTarget.setAttribute('aria-pressed', GZ.keys.snap); });
  $('adsr').append(
    knob('Attack', 0.003, 1.5, GZ.keys.a, v => (GZ.keys.a = v), v => v.toFixed(2) + ' s'),
    knob('Decay', 0.05, 2, GZ.keys.d, v => (GZ.keys.d = v), v => v.toFixed(2) + ' s'),
    knob('Sustain', 0, 1, GZ.keys.s, v => (GZ.keys.s = v)),
    knob('Release', 0.05, 5, GZ.keys.r, v => (GZ.keys.r = v), v => v.toFixed(2) + ' s'),
    knob('Volume', 0, 1.5, GZ.keys.vol, v => (GZ.keys.vol = v)));

  /* ---------- Web MIDI ---------- */
  $('midi').addEventListener('click', async () => {
    if (!navigator.requestMIDIAccess) { $('midiState').textContent = 'No MIDI in this browser · use Chrome or Edge'; return; }
    try {
      await GZ.ensure();
      const acc = await navigator.requestMIDIAccess();
      const hook = () => {
        const ins = [...acc.inputs.values()];
        ins.forEach(i => (i.onmidimessage = onMidi));
        $('midiState').textContent = ins.length ? ins.map(i => i.name).join(', ') : 'No MIDI device found';
        $('midi').setAttribute('aria-pressed', ins.length > 0);
      };
      acc.onstatechange = hook; hook();
    } catch (e) { $('midiState').textContent = 'MIDI permission declined'; }
  });
  let sustain = false; const sustained = new Set();
  function onMidi(ev) {
    const [st, d1, d2] = ev.data, cmd = st & 0xf0;
    if (cmd === 0x90 && d2 > 0) { sustained.delete('m' + d1); release('m' + d1); press('m' + d1, d1, 0.25 + 0.75 * d2 / 127); }
    else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) { if (sustain) sustained.add('m' + d1); else release('m' + d1); }
    else if (cmd === 0xb0 && d1 === 64) { sustain = d2 >= 64; if (!sustain) { sustained.forEach(release); sustained.clear(); } }
  }

  /* ---------- frame loop: breath, drift, scopes ---------- */
  let last = performance.now();
  const keyCv = $('keyScope'), kx = keyCv.getContext('2d'); let kbuf = null;
  function scope(c, W, H, buf, color, alpha) {
    let peak = 0.02; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    const sc = Math.min(30, 0.42 / peak);
    c.strokeStyle = color; c.lineWidth = 1.6; c.globalAlpha = alpha; c.beginPath();
    for (let x = 0; x < W; x++) { const v = buf[Math.floor(x / W * buf.length)] * sc; x ? c.lineTo(x, H / 2 - v * H / 2) : c.moveTo(x, H / 2 - v * H / 2); }
    c.stroke(); c.globalAlpha = 1;
  }
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!reduce) root.style.setProperty('--b', GZ.breathPhase().toFixed(3));
    if (drifting) {
      t += dir * speed * dt;
      if (t >= 7) { if (mode === 'loop') t = 0; else { t = 7; dir = -1; } }
      if (t <= 0) { t = 0; dir = 1; }
      render();
    }
    const playing = GZ.isPlaying(), ph = now / 1000;
    cards.forEach(k => {
      const cv = k.cv, c = cv.getContext('2d'), W = cv.width, H = cv.height, a = (k.L.mute || cur?.ocean) ? 0 : (k.L.amount || 0);
      c.clearRect(0, 0, W, H);
      if (playing && k.L.an && !cur?.ocean) {
        if (!k.buf) k.buf = new Float32Array(k.L.an.fftSize);
        k.L.an.getFloatTimeDomainData(k.buf); scope(c, W, H, k.buf, k.L.color, 0.3 + Math.min(0.7, a * 2));
      } else {
        const amp = cur?.ocean ? 0 : (2 + a * 18) * (0.6 + 0.4 * GZ.breathPhase());
        c.strokeStyle = k.L.color; c.lineWidth = 1.6; c.globalAlpha = 0.25 + Math.min(0.75, a * 2); c.beginPath();
        for (let x = 0; x < W; x++) { const y = H / 2 + Math.sin(x / 18 + ph * 1.3 + k.L.id.length) * amp * Math.sin(Math.PI * x / W); x ? c.lineTo(x, y) : c.moveTo(x, y); }
        c.stroke(); c.globalAlpha = 1;
      }
    });
    songFrame();
    if (!$('rack').hidden) { drawTerrain(); posKnob.live(GZ.terrainState().wt ? GZ.posNow() : null); }
    kx.clearRect(0, 0, keyCv.width, keyCv.height);
    if (GZ.keyAn) { if (!kbuf) kbuf = new Float32Array(GZ.keyAn.fftSize); GZ.keyAn.getFloatTimeDomainData(kbuf); scope(kx, keyCv.width, keyCv.height, kbuf, ACCENT, 0.9); }
    else { kx.strokeStyle = ACCENT; kx.globalAlpha = 0.35; kx.beginPath(); kx.moveTo(0, keyCv.height / 2); kx.lineTo(keyCv.width, keyCv.height / 2); kx.stroke(); kx.globalAlpha = 1; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---------- try places ---------- */
  const TRIES = [['Rhône Glacier', 46.6, 8.385], ['Amazon rainforest', -2.6, -60.2], ['Tokyo', 35.68, 139.76], ['Nile at Aswan', 24.09, 32.9], ['Dubai coast', 25.11, 55.14], ['Vatnajökull edge', 64.05, -16.2]];
  $('tries').append(...TRIES.map(([n, la, lo]) => {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = n;
    b.addEventListener('click', () => { map.flyTo({ center: [lo, la], zoom: 9, speed: 1.4 }); setPin(la, lo); });
    return b;
  }));
  buildKeys(); render(); voiceText();
  const h = location.hash.slice(1).split(',').map(Number);
  if (h.length === 2 && h.every(Number.isFinite)) { map.jumpTo({ center: [h[1], h[0]], zoom: 9 }); setPin(h[0], h[1]); }
  window.geoizer = { setPin, map };
})();
