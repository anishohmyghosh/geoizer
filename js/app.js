/* Geoizer app: the UI around the synth.
   Globe (pick a place) · terrain wavetable (local view, waveforms, terrain/history tabs) ·
   context texture (Land/Life/Air/Water connections) · performance dock · recording and produce.
   Data comes from data.js / terrain.js / earth.js; sound from synth.js (window.GZ). */
(function () {
  const GZ = window.GZ, YEARS = GZ.YEARS, $ = id => document.getElementById(id);
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ACCENT = '#ff8a3d';
  const GCOL = { land: '#e8a947', life: '#8fbf4f', air: '#a98bd6', water: '#62a6d9' };

  /* ================= big map (flat) ================= */
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
  const ras = (url, max, attribution) => ({ type: 'raster', tiles: [url], tileSize: 256, maxzoom: max, ...(attribution ? { attribution } : {}) });
  const empty = { type: 'FeatureCollection', features: [] };
  const map = new maplibregl.Map({
    container: 'map', center: [8.38, 28], zoom: 1.5, minZoom: 0.8, maxZoom: 14, attributionControl: { compact: true }, dragRotate: false,
    style: {
      version: 8, projection: { type: 'globe' },
      sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0] },
      sources: {
        ya: ras(GZ.tileUrl(2024), 14, 'Sentinel-2 cloudless © EOX IT Services GmbH (Copernicus Sentinel data)'),
        yb: ras(GZ.tileUrl(2024), 14),
        labels: ras(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, 13, 'Labels © Esri'),
        area: { type: 'geojson', data: empty }, slice: { type: 'geojson', data: empty }, hits: { type: 'geojson', data: empty },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#0b0a08' } },
        { id: 'ya', type: 'raster', source: 'ya', paint: { 'raster-saturation': -0.08, 'raster-brightness-max': 0.95 } },
        { id: 'yb', type: 'raster', source: 'yb', paint: { 'raster-opacity': 0, 'raster-saturation': -0.08, 'raster-brightness-max': 0.95 } },
        { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.6 } },
        { id: 'area', type: 'line', source: 'area', paint: { 'line-color': '#ffffff', 'line-width': 1, 'line-dasharray': [3, 3], 'line-opacity': 0.55 } },
        { id: 'slice', type: 'line', source: 'slice', minzoom: 10, paint: { 'line-color': ACCENT, 'line-width': 3, 'line-blur': 0.5 } },
        { id: 'hits', type: 'circle', source: 'hits', minzoom: 11, paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'c'], 'circle-stroke-color': '#000', 'circle-stroke-width': 1 } },
      ],
    },
  });
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
  const loaded = new Promise(r => map.once('load', r));
  loaded.then(() => document.querySelector('#map .maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  map.on('click', e => {     // zoomed out? fly in to where you clicked
    if (map.getZoom() < 3.5) map.flyTo({ center: e.lngLat, zoom: 4.6, speed: 1.2 });   // stay a globe; the local view shows the detail
    setPin(e.lngLat.lat, e.lngLat.lng);
  });
  let tileIdx = [7, 7], tileTimer = 0;
  function mapYear(t) {
    const i = Math.min(6, Math.floor(t)), f = t - i;
    loaded.then(() => {
      map.setPaintProperty('yb', 'raster-opacity', f);
      if (tileIdx[0] !== i || tileIdx[1] !== i + 1) {
        clearTimeout(tileTimer);
        tileTimer = setTimeout(() => { tileIdx = [i, i + 1]; map.getSource('ya').setTiles([GZ.tileUrl(YEARS[i])]); map.getSource('yb').setTiles([GZ.tileUrl(YEARS[i + 1])]); }, 180);
      }
    });
  }
  // the pin: a softly breathing ring
  const ret = document.createElement('div'); ret.className = 'gz-pin'; ret.innerHTML = '<i></i>';
  const marker = new maplibregl.Marker({ element: ret });
  let pin = null;
  $('mIn').addEventListener('click', () => map.zoomIn()); $('mOut').addEventListener('click', () => map.zoomOut());
  $('mLocate').addEventListener('click', () => pin && map.flyTo({ center: [pin.lon, pin.lat], zoom: 4.6, speed: 1.2 }));
  // labels on/off; the detection checkbox colours the pinned square by ground class
  let labelsOn = true, detectOn = false;
  function applyLayers() {
    loaded.then(() => {
      map.setLayoutProperty('labels', 'visibility', labelsOn ? 'visible' : 'none');
    });
  }
  $('mLayers').addEventListener('click', e => { labelsOn = !labelsOn; e.currentTarget.setAttribute('aria-pressed', labelsOn); applyLayers(); });
  $('detect').addEventListener('change', e => { detectOn = e.target.checked; clsYear = -1; });

  /* ================= state ================= */
  let pinAlt = null, tok = 0, imgs = [], feats = [], ndvi = {}, clim = {}, t = 7, cur = null, ter = null, placeStr = '';
  const lerp = (a, b, f) => (a == null ? b : b == null ? a : a + (b - a) * f);
  const NUM = ['ice', 'water', 'veg', 'bare', 'urban', 'tex', 'green', 'bright', 'health', 'temp', 'rain', 'ndvi', 'cLum', 'cWarm', 'cSat'];
  const isOcean = f => !f || f.blank || f.water > 0.965;
  function yearFeat(i) {
    const f = Object.assign({}, feats[i] || { ice: 0, water: 0, veg: 0, bare: 0, urban: 0, tex: 0, green: 0, bright: 0.4 });
    const y = YEARS[i];
    f.ndvi = ndvi[y] ?? null;
    const est = feats[i] ? Math.min(1, (0.25 + f.green * 2.5) * (0.7 + 0.3 * Math.min(1, f.veg * 2.5))) : null;
    f.health = f.ndvi != null && f.ndvi >= 0.2 ? Math.max(0, Math.min(1, (f.ndvi - 0.05) / 0.8)) : feats[i] && f.veg >= 0.12 ? est : null;
    f.temp = clim[y]?.temp ?? null; f.rain = clim[y]?.rain ?? null;
    return f;
  }
  function featAt(t) {
    const i = Math.min(6, Math.floor(t)), fr = t - i, a = yearFeat(i), b = yearFeat(i + 1), o = {};
    NUM.forEach(k => (o[k] = lerp(a[k], b[k], fr)));
    const have = feats.filter(Boolean);
    o.ocean = have.length > 0 && have.filter(isOcean).length >= Math.max(1, have.length - 1);
    return o;
  }

  /* ================= pin ================= */
  async function setPin(lat, lon) {
    const my = ++tok; pin = { lat, lon };
    history.replaceState(null, '', `#${lat.toFixed(4)},${lon.toFixed(4)}`);
    $('intro').hidden = true; $('hint').classList.add('gone'); $('ovPlace').hidden = false; $('ovCoord').hidden = false;
    const ns = (v, p, n) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? p : n}`;
    $('coords').textContent = `${ns(lat, 'N', 'S')}   ${ns(lon, 'E', 'W')}`;
    $('ovLat').textContent = ns(lat, 'N', 'S'); $('ovLon').textContent = ns(lon, 'E', 'W'); $('ovAlt').textContent = '—';
    $('placeName').textContent = $('ovName').textContent = 'Somewhere on Earth'; $('ovSub').textContent = ''; placeStr = '';
    $('ovMeta').textContent = '';
    GZ.place(lat, lon).then(n => {
      if (my !== tok || !n) return; placeStr = n; const parts = n.split(',').map(s => s.trim());
      $('placeName').textContent = n; $('ovName').textContent = parts[0]; $('ovSub').textContent = parts.slice(1).join(', ');
    });
    marker.setLngLat([lon, lat]).addTo(map);
    const b = GZ.box(lat, lon);
    loaded.then(() => {
      map.getSource('area').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]] } });
      applyLayers();
    });
    imgs = []; feats = []; ndvi = {}; clim = {}; cur = null; ter = null; pinAlt = null; clsYear = -1; GZ.setTerrain(null);
    $('tsub').textContent = 'reading…'; thumbs.forEach(c => c.getContext('2d').clearRect(0, 0, 96, 96));
    GZ.clearEarth();
    GZ.earth(lat, lon, (k, v) => { if (my === tok) { GZ.setEarth(k, v); render(); } });
    GZ.terrain(lat, lon).then(T => {
      if (my !== tok) return;
      ter = T; GZ.setTerrain(T);
      const alt = Math.round(T.z[64 * 128 + 64]);
      $('tsub').textContent = `${Math.round(T.lo)}–${Math.round(T.hi)} m`; $('ovAlt').textContent = alt.toLocaleString() + ' m'; pinAlt = alt;
      render();
    }).catch(() => { if (my === tok) $('tsub').textContent = 'no elevation data'; });
    const pending = YEARS.map((y, i) => GZ.image(lat, lon, y).then(im => { if (my !== tok) return; imgs[i] = im; feats[i] = GZ.analyse(im); drawThumb(i); render(); }).catch(() => {}));
    GZ.climate(lat, lon).then(c => { if (my === tok) { clim = c; render(); } }).catch(() => { clim = {}; });
    GZ.ndvi(lat, lon).then(n => { if (my === tok) { ndvi = n; ndviDone = true; render(); } }).catch(() => { ndviDone = true; });
    ndviDone = false;
    await Promise.all(pending);
    if (my !== tok) return;
    if (!imgs.filter(Boolean).length) { feats = YEARS.map(() => ({ ice: 0, water: 1, veg: 0, bare: 0, urban: 0, tex: 0, green: 0, bright: 0, blank: true })); render(); }
  }
  let ndviDone = false;

  /* ================= header data line + hover help ================= */
  function dataLine() {
    const E = GZ.earthData(), items = [['Imagery', imgs.some(Boolean)], ['Elevation', !!ter], ['NDVI', Object.keys(ndvi).length > 0], ['Climate', Object.keys(clim).length > 0], ['Air', !!E.air], ['Water', !!(E.marine || E.river)], ['Life', !!E.life], ['City', !!E.osm]];
    $('dataLine').innerHTML = pin ? items.map(([n, ok]) => `<i class="${ok ? 'ok' : ''}">${n}</i>`).join('') : '<i>pick a place to read it</i>';
  }
  document.addEventListener('pointerover', e => {
    const h = e.target.closest('[data-help]');
    if (h) { $('info').textContent = h.dataset.help; $('info').hidden = false; $('dataLine').hidden = true; }
    else { $('info').hidden = true; $('dataLine').hidden = false; }
  });

  /* ================= satellite detection (ground classes) ================= */
  const cls = $('cls'), cx = cls.getContext('2d', { willReadFrequently: true });
  const COLORS = ['#d9f1ff', '#3fb8c9', '#7fd06a', '#b08a62', '#ff7f9e'];
  function blendYear(ctx, S) {
    const i = Math.min(6, Math.floor(t)), f = t - i, a = imgs[i], b = imgs[i + 1];
    ctx.fillStyle = '#0b0a08'; ctx.fillRect(0, 0, S, S);
    if (a) ctx.drawImage(a, 0, 0, S, S);
    if (b) { ctx.globalAlpha = a ? f : 1; ctx.drawImage(b, 0, 0, S, S); ctx.globalAlpha = 1; }
    return !!(a || b);
  }
  let clsYear = -1;
  function drawCls() {                     // classify the current year into the offscreen canvas (shown over the local view)
    if (!blendYear(cx, 384)) return;
    const im = cx.getImageData(0, 0, 384, 384), d = im.data, c = GZ.classMap(d, 384, 384), rgb = COLORS.map(h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)));
    for (let k = 0, p = 0; p < d.length; p += 4, k++) { const q = rgb[c[k]]; d[p] = q[0]; d[p + 1] = q[1]; d[p + 2] = q[2]; d[p + 3] = 170; }
    cx.putImageData(im, 0, 0); clsYear = t;
  }

  /* ================= terrain / history tabs (inside the wavetable panel) ================= */
  document.querySelectorAll('.wtab').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.wtab').forEach(x => x.setAttribute('aria-selected', x === b));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.dataset.p === b.dataset.pane));
  }));

  /* ================= historical sequence ================= */
  const thumbs = YEARS.map((y, i) => {
    const c = document.createElement('canvas'); c.width = c.height = 96; c.title = y; c.dataset.help = `${y}: hear the place as it was`;
    c.addEventListener('click', () => { t = i; render(); }); $('thumbs').append(c); return c;
  });
  function drawThumb(i) { const c = thumbs[i].getContext('2d'); c.drawImage(imgs[i], 0, 0, 96, 96); }
  $('t').addEventListener('input', e => { t = +e.target.value; render(); });
  let drifting = false, speed = 0.14, loopMode = true, dir = 1;
  $('drift').addEventListener('click', e => { drifting = !drifting; e.currentTarget.setAttribute('aria-pressed', drifting); e.currentTarget.textContent = drifting ? '❚❚' : '▶'; if (drifting && !GZ.isPlaying()) togglePlay(); });
  $('loop').addEventListener('click', e => { loopMode = !loopMode; e.currentTarget.setAttribute('aria-pressed', loopMode); e.currentTarget.textContent = loopMode ? 'LOOP' : 'BOUNCE'; });

  /* ================= knob ================= */
  const HELP = {
    Position: 'which west→east slice of the land is the waveform. North at the start, south at the end',
    Scan: 'how far the position drifts on its own, in time with the breath', Speed: 'how fast Scan moves through the slices',
    Warp: 'bends the waveform’s phase for a brighter, vowel-like shift', Smooth: 'rounds off the land’s jagged edges (fewer harmonics)',
    Detune: 'spreads the terrain voices apart for a wider drone', Octave: 'moves the terrain drone up or down an octave',
    Contour: 'how strongly cliffs on the played slice move the filter', Sens: 'how small a slope still counts as a cliff',
    A: 'attack: how fast a note fades in', D: 'decay: how fast it falls to the sustain level', S: 'sustain: level while a key is held', R: 'release: fade after you let go',
    Space: 'reverb. Auto follows rainfall; double-click to go back to auto', Master: 'master volume',
    Tone: 'darker ↔ brighter', Res: 'a ringing peak at the filter', Pan: 'left ↔ right', Verb: 'how much of this layer goes to the reverb',
  };
  function knob(label, min, max, val, on, fmt = v => v.toFixed(2), opts = {}) {
    const w = document.createElement('div'); w.className = 'knob'; w.tabIndex = 0; w.setAttribute('role', 'slider'); w.setAttribute('aria-label', label);
    const id = 'kg' + Math.random().toString(36).slice(2, 7);
    w.innerHTML = `<svg viewBox="0 0 44 44"><defs><radialGradient id="${id}" cx="40%" cy="32%" r="70%"><stop offset="0" stop-color="#4a443a"/><stop offset=".55" stop-color="#262320"/><stop offset="1" stop-color="#141210"/></radialGradient></defs>
      <path class="trk" fill="none" stroke="#2e2a24" stroke-width="3.5" stroke-linecap="round"/><path class="arc" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="22" cy="22" r="13.5" fill="url(#${id})" stroke="#0c0b09" stroke-width="1"/><line x1="22" y1="22" x2="22" y2="11" stroke="#f1e9da" stroke-width="2.2" stroke-linecap="round"/></svg>
      <span class="kl">${opts.short || label.toUpperCase()}</span><span class="kv"></span>`;
    const arc = w.querySelector('.arc'), trk = w.querySelector('.trk'), ln = w.querySelector('line'), kv = w.querySelector('.kv'), def = val;
    if (HELP[label] || opts.help) w.dataset.help = `${label}: ${opts.help || HELP[label]}`;
    const P = d => { const r = (d - 90) * Math.PI / 180; return `${22 + 18 * Math.cos(r)} ${22 + 18 * Math.sin(r)}`; };
    trk.setAttribute('d', `M ${P(-135)} A 18 18 0 1 1 ${P(135)}`);
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.setAttribute('r', 2.6); dot.setAttribute('class', 'live'); dot.style.display = 'none'; w.querySelector('svg').append(dot);
    w.live = v => { if (v == null) { dot.style.display = 'none'; return; } const r = (-135 + (Math.max(min, Math.min(max, v)) - min) / (max - min) * 270 - 90) * Math.PI / 180; dot.setAttribute('cx', 22 + 18 * Math.cos(r)); dot.setAttribute('cy', 22 + 18 * Math.sin(r)); dot.style.display = ''; };
    const draw = () => {
      const n = (val - min) / (max - min), a = -135 + n * 270;
      arc.setAttribute('d', n > 0.003 ? `M ${P(-135)} A 18 18 0 ${n * 270 > 180 ? 1 : 0} 1 ${P(a)}` : '');
      ln.setAttribute('transform', `rotate(${a} 22 22)`); kv.textContent = fmt(val); w.setAttribute('aria-valuetext', fmt(val));
    };
    const set = v => { val = Math.max(min, Math.min(max, v)); draw(); on(val); };
    let y0 = 0, v0 = 0;
    w.addEventListener('pointerdown', e => { y0 = e.clientY; v0 = val; w.setPointerCapture(e.pointerId); });
    w.addEventListener('pointermove', e => { if (w.hasPointerCapture(e.pointerId)) set(v0 + (y0 - e.clientY) / 150 * (max - min)); });
    w.addEventListener('dblclick', () => (opts.reset ? opts.reset() : set(def)));
    w.addEventListener('keydown', e => { const s = (max - min) / 40; if (['ArrowUp', 'ArrowRight'].includes(e.key)) { set(val + s); e.preventDefault(); e.stopPropagation(); } if (['ArrowDown', 'ArrowLeft'].includes(e.key)) { set(val - s); e.preventDefault(); e.stopPropagation(); } });
    w.setVal = v => { val = Math.max(min, Math.min(max, v)); draw(); };
    w.refresh = draw;
    draw(); return w;
  }

  /* ================= terrain oscillator ================= */
  const TCL = GZ.terrainCtl;
  $('blend').value = TCL.blend;
  $('blend').addEventListener('input', e => { GZ.setBlend(+e.target.value); voiceText(); });
  $('lock').addEventListener('click', e => { TCL.quant = !TCL.quant; e.currentTarget.setAttribute('aria-pressed', TCL.quant); GZ.refresh(); });
  const f2 = v => v.toFixed(2);
  const posKnob = knob('Position', 0, 1, TCL.pos, v => { TCL.pos = v; GZ.refresh(); }, f2);
  $('wtCtrls').append(posKnob,
    knob('Scan', 0, 1, TCL.scan, v => { TCL.scan = v; }, f2),
    knob('Speed', 0.25, 4, TCL.rate, v => { TCL.rate = v; }, v => v.toFixed(2) + '×'),
    knob('Warp', -1, 1, TCL.warp, v => GZ.setWave('warp', v), f2),
    knob('Smooth', 0, 1, TCL.smooth, v => GZ.setWave('smooth', v), f2),
    knob('Detune', 0, 1, TCL.detune, v => GZ.setWave('detune', v), v => '±' + (v * 30).toFixed(1) + ' ct'),
    knob('Octave', -2, 1, TCL.oct, v => GZ.setWave('oct', Math.round(v)), v => (Math.round(v) > 0 ? '+' : '') + Math.round(v)),
    knob('Contour', 0, 1, TCL.contour, v => { TCL.contour = v; }, f2),
    knob('Sens', 0, 1, TCL.sens, v => GZ.setSens(v), f2, { short: 'SENS.' }));
  const wv = $('wtview'), wx = wv.getContext('2d');
  function sizeCanvas(cv) { const r = cv.getBoundingClientRect(), W = Math.max(50, Math.round(r.width * devicePixelRatio)), H = Math.max(30, Math.round(r.height * devicePixelRatio)); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; return true; } return false; }
  // the original look: 64 elevation waveforms stacked north (back) to south (front), the playing one in orange
  function drawWt() {
    sizeCanvas(wv); const VW = wv.width, VH = wv.height, k = devicePixelRatio; wx.fillStyle = '#0c0907'; wx.fillRect(0, 0, VW, VH);
    const S = GZ.terrainState();
    if (!S.wt) { wx.fillStyle = '#6f6a60'; wx.font = `${12 * k}px Inter`; wx.textAlign = 'center'; wx.fillText(pin ? 'reading the shape of the land…' : 'the land’s shape becomes the waveform', VW / 2, VH / 2); $('wtInfo').textContent = ''; return; }
    const F = S.wt.F, N = S.wt.N, d = S.wt.data, fpos = S.pos * (F - 1), step = 2, n = F / step;
    const padL = 18 * k, padT = 26 * k, span = VW - padL - VW * 0.16, dx = (VW * 0.12) / n, dy = (VH - padT - 30 * k) / n, amp = Math.min(34 * k, VH * 0.11);
    for (let j = 0; j < n; j++) {
      const fi = j * step, ox = padL + j * dx, oy = padT + j * dy, base = fi * N, near = Math.abs(fi - fpos) < step;
      wx.beginPath(); for (let i = 0; i < N; i += 2) { const px = ox + i / (N - 1) * span, py = oy - d[base + i] * amp; i ? wx.lineTo(px, py) : wx.moveTo(px, py); }
      wx.lineTo(ox + span, oy + 40 * k); wx.lineTo(ox, oy + 40 * k); wx.closePath(); wx.fillStyle = '#0c0907'; wx.fill();
      if (near) continue;
      wx.strokeStyle = `rgba(255,179,107,${0.18 + 0.5 * j / n})`; wx.lineWidth = k;
      wx.beginPath(); for (let i = 0; i < N; i += 2) { const px = ox + i / (N - 1) * span, py = oy - d[base + i] * amp; i ? wx.lineTo(px, py) : wx.moveTo(px, py); } wx.stroke();
    }
    const f0 = Math.floor(fpos), f1 = Math.min(F - 1, f0 + 1), w = fpos - f0, jx = fpos / step, ox = padL + jx * dx, oy = padT + jx * dy;
    wx.strokeStyle = '#ff8a3d'; wx.lineWidth = 2.2 * k; wx.shadowColor = '#ff8a3d'; wx.shadowBlur = 10 * k; wx.beginPath();
    for (let i = 0; i < N; i++) { const v = d[f0 * N + i] * (1 - w) + d[f1 * N + i] * w, px = ox + i / (N - 1) * span, py = oy - v * amp * 1.15; i ? wx.lineTo(px, py) : wx.moveTo(px, py); }
    wx.stroke(); wx.shadowBlur = 0;
    (S.tr[S.frame] || []).forEach(h => { wx.fillStyle = h.up ? '#ffd36b' : '#4cc7d6'; wx.beginPath(); wx.arc(ox + h.x * span, oy + 10 * k, (2 + h.s * 3) * k, 0, 7); wx.fill(); });
    wx.fillStyle = '#a39d90'; wx.font = `${10 * k}px "JetBrains Mono"`; wx.textAlign = 'left'; wx.fillText('N', padL - 12 * k, padT + 4 * k); wx.fillText('S', padL + n * dx - 4 * k, padT + n * dy + 22 * k);
    $('wtInfo').textContent = `· frame ${S.frame + 1}/64 · ${(S.tr[S.frame] || []).length} cliffs`;
  }
  // scope of the master output
  const sc = $('scope'), scx = sc.getContext('2d'); let sbuf = null;
  function drawScope() {
    sizeCanvas(sc); const W = sc.width, H = sc.height; scx.clearRect(0, 0, W, H);
    scx.strokeStyle = 'rgba(255,255,255,.06)'; scx.beginPath(); scx.moveTo(0, H / 2); scx.lineTo(W, H / 2); scx.stroke();
    if (!GZ.masterAn) return;
    if (!sbuf) sbuf = new Float32Array(GZ.masterAn.fftSize); GZ.masterAn.getFloatTimeDomainData(sbuf);
    let pk = 0.02; for (const v of sbuf) pk = Math.max(pk, Math.abs(v)); const k = Math.min(20, 0.42 / pk);
    scx.strokeStyle = '#e8a63a'; scx.lineWidth = 1.6 * devicePixelRatio; scx.shadowColor = '#e8a63a'; scx.shadowBlur = 6; scx.beginPath();
    for (let x = 0; x < W; x++) { const v = sbuf[Math.floor(x / W * sbuf.length)] * k; x ? scx.lineTo(x, H / 2 - v * H / 2) : scx.moveTo(x, H / 2 - v * H / 2); }
    scx.stroke(); scx.shadowBlur = 0;
  }
  // height map (extract view): drag to choose the slice
  // local view: the pinned square from above, the playing slice in orange; drag to pick a slice
  const lv = $('local'), lx = lv.getContext('2d');
  const pickRow = e => { const r = lv.getBoundingClientRect(); TCL.pos = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); posKnob.setVal(TCL.pos); GZ.refresh(); };
  lv.addEventListener('pointerdown', e => { lv.setPointerCapture(e.pointerId); pickRow(e); });
  lv.addEventListener('pointermove', e => { if (lv.hasPointerCapture(e.pointerId)) pickRow(e); });
  function drawLocal() {
    const W = lv.width, H = lv.height;
    if (!blendYear(lx, W)) { lx.fillStyle = '#6f6a60'; lx.font = '22px Inter'; lx.textAlign = 'center'; lx.fillText(pin ? 'reading…' : 'pick a place', W / 2, H / 2); return; }
    if (detectOn) { if (clsYear !== t) drawCls(); lx.drawImage(cls, 0, 0, W, H); }
    const S = GZ.terrainState();
    if (S.wt) {
      const y = (S.pos * 127 + 0.5) / 128 * H;
      lx.strokeStyle = 'rgba(0,0,0,.5)'; lx.lineWidth = 6; lx.beginPath(); lx.moveTo(0, y); lx.lineTo(W, y); lx.stroke();
      lx.strokeStyle = ACCENT; lx.lineWidth = 3.5; lx.beginPath(); lx.moveTo(0, y); lx.lineTo(W, y); lx.stroke();
      (S.tr[S.frame] || []).forEach(h => { lx.fillStyle = h.up ? '#ffd36b' : '#4cc7d6'; lx.strokeStyle = '#000'; lx.lineWidth = 1.5; lx.beginPath(); lx.arc(h.x * W, y, 5 + h.s * 6, 0, 7); lx.fill(); lx.stroke(); });
      const walk = GZ.walker(); if (walk) { lx.strokeStyle = '#fff'; lx.lineWidth = 2.5; lx.beginPath(); lx.arc(walk.x * W, y, 10, 0, 7); lx.stroke(); }
    }
    lx.font = '700 40px Inter'; lx.textAlign = 'left'; lx.fillStyle = 'rgba(0,0,0,.45)'; lx.fillText(YEARS[Math.round(t)], 18, 54); lx.fillStyle = '#fff'; lx.fillText(YEARS[Math.round(t)], 16, 52);
  }
  // the slice on the big map: a gold line across the square, cliffs as dots
  let lastSlice = 0;
  function mapSlice(now) {
    if (!pin || !ter || now - lastSlice < 120) return; lastSlice = now;
    const b = GZ.box(pin.lat, pin.lon), S = GZ.terrainState(), lat = b.n + (b.s - b.n) * S.pos;
    loaded.then(() => {
      map.getSource('slice').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[b.w, lat], [b.e, lat]] } });
      map.getSource('hits').setData({ type: 'FeatureCollection', features: (S.tr[S.frame] || []).map(h => ({ type: 'Feature', properties: { r: 3 + h.s * 4, c: h.up ? '#ffd36b' : '#4cc7d6' }, geometry: { type: 'Point', coordinates: [b.w + (b.e - b.w) * h.x, lat] } })) });
    });
  }
  // breath & tempo popover
  const pop = $('gpop');
  document.addEventListener('pointerdown', e => { [pop, $('settings')].forEach(p => { if (!p.hidden && !p.contains(e.target) && !e.target.closest('#tempoBtn,.dest,#gear')) p.hidden = true; }); });
  let popAnchor = null;
  function placePop() {                    // below the anchor if it fits, else above; always kept on screen
    if (!popAnchor || pop.hidden) return;
    const r = popAnchor.getBoundingClientRect(), h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(innerWidth - 316, r.right - 300)) + 'px';
    const top = r.bottom + 6 + h <= innerHeight - 8 ? r.bottom + 6 : r.top - h - 6;
    pop.style.top = Math.max(8, Math.min(innerHeight - h - 8, top)) + 'px';
  }
  function openPop(html, anchor) { pop.innerHTML = html; pop.hidden = false; popAnchor = anchor; placePop(); }
  function openTempo() {
    const O = GZ.over, P = GZ.params, f = cur || {};
    openPop(`<h4>TEMPO & BREATH</h4><p>Tempo comes from temperature${f.temp != null ? ` (${f.temp.toFixed(1)} °C)` : ''}: warmer places run faster. Breath comes from plant health: healthy ground breathes slowly, stressed ground faster.</p>
      <label class="sl">BPM <input type="range" id="pT" min="50" max="150" step="1" value="${Math.round(O.tempo ?? P.tempo)}"><output id="oT"></output></label>
      <label class="sl">Breath <input type="range" id="pB" min="2" max="20" step="0.1" value="${(O.breath ?? 1 / P.breath).toFixed(1)}"><output id="oB"></output></label>
      <div class="pfoot"><button class="chip xs" id="pAuto">Auto from data</button><button class="chip xs" id="pDone">Done</button></div>`, $('tempoBtn'));
    const show = () => { $('oT').textContent = $('pT').value; $('oB').textContent = (+$('pB').value).toFixed(1) + ' s'; }; show();
    $('pT').addEventListener('input', () => { show(); GZ.setOver('tempo', +$('pT').value); render(); });
    $('pB').addEventListener('input', () => { show(); GZ.setOver('breath', +$('pB').value); render(); });
    $('pAuto').addEventListener('click', () => { GZ.setOver('tempo', null); GZ.setOver('breath', null); render(); openTempo(); });
    $('pDone').addEventListener('click', () => (pop.hidden = true));
  }
  $('tempoBtn').addEventListener('click', e => { e.stopPropagation(); openTempo(); });

  /* ================= environmental modulation ================= */
  const GROUPS = [
    { k: 'land', n: 'LAND', icon: '<path d="M1 15 L8 5 L12 10 L16 4 L23 15z" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
    { k: 'life', n: 'LIFE', icon: '<path d="M4 15c0-7 6-12 16-12-1 9-6 13-12 13M4 15l8-7" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
    { k: 'air', n: 'AIR', icon: '<path d="M2 6h13a3 3 0 1 0-3-3M2 10h18a3 3 0 1 1-3 3M2 14h9" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
    { k: 'water', n: 'WATER', icon: '<path d="M1 6c3-3 5 3 8 0s5 3 8 0 5 3 6 1M1 12c3-3 5 3 8 0s5 3 8 0 5 3 6 1" fill="none" stroke="currentColor" stroke-width="1.8"/>' },
  ];
  let group = 'land', showAll = false;
  const MACRO_TXT = { land: 'the ground itself: terrain, ice, rock, texture, earthquakes', life: 'plants, animals and people', air: 'what the air does to the sound: bad air = noise, distortion, crush', water: 'water cover, rain, waves, rivers' };
  $('gtabs').append(...GROUPS.map(g => {
    const b = document.createElement('button'); b.className = 'gtab'; b.style.setProperty('--c', GCOL[g.k]); b.dataset.g = g.k; b.setAttribute('aria-selected', g.k === group);
    b.dataset.help = `${g.n[0] + g.n.slice(1).toLowerCase()}: ${MACRO_TXT[g.k]}`;
    b.innerHTML = `<svg viewBox="0 0 24 18">${g.icon}</svg>${g.n}<b>${GZ.CONN.filter(c => c.group === g.k).length}</b>`;
    b.addEventListener('click', () => { group = g.k; showAll = false; $('allConns').setAttribute('aria-pressed', 'false'); layoutRows(); });
    return b;
  }));
  $('allConns').textContent = `ALL ${GZ.CONN.length} CONNECTIONS`;
  $('allConns').addEventListener('click', e => { showAll = !showAll; e.currentTarget.setAttribute('aria-pressed', showAll); layoutRows(); });
  // macro row for the selected group
  $('macroRow').innerHTML = `<b id="mName">LAND MACRO</b><input type="range" id="mVal" min="0" max="1.5" step="0.01" aria-label="Group macro"><output id="macOut"></output><span id="mTxt"></span>`;
  $('mVal').addEventListener('input', e => { GZ.setMacro(group, +e.target.value); $('macOut').textContent = Math.round(e.target.value * 100) + '%'; });
  GZ.setMacroUI = (k, v) => { GZ.setMacro(k, v); if (k === group) { $('mVal').value = v; $('macOut').textContent = Math.round(v * 100) + '%'; } };
  // which layer (if any) a connection drives, so its dot can solo it and its activity can show its waveform
  const LAYER_OF = {}; Object.entries(GZ.LINK).forEach(([l, c]) => c && (LAYER_OF[c] = l)); ['birds', 'insects', 'frogs'].forEach(c => (LAYER_OF[c] = 'critters')); LAYER_OF.elev = 'ridge'; LAYER_OF.cliff = 'ridge';
  const LAYERS = Object.fromEntries(GZ.LAYERS.map(L => [L.id, L]));
  const FEAT_OF = { ice: 'ice', bare: 'bare', tex: 'tex', veg: 'veg', built: 'urban', water: 'water', health: 'health', rain: 'rain', temp: 'temp', cLum: 'cLum', cWarm: 'cWarm', cSat: 'cSat' };
  const rows = GZ.CONN.map(c => {
    const r = document.createElement('div'); r.className = 'row'; r.style.setProperty('--c', GCOL[c.group]);
    const lay = LAYER_OF[c.id];
    r.innerHTML = `<span class="n"></span><span class="src"><i class="dot ${lay ? 'lay' : ''}"></i><b>${c.data}</b><small>${lay ? LAYERS[lay].name : ''}</small></span>
      <canvas width="240" height="44"></canvas><span class="v">—</span><span class="dest"><span>${c.synth}</span><i>▾</i></span>
      ${c.fixed ? '<span class="depth fixed">always on</span><span></span>' : '<span class="depth"><span class="tr"><b></b></span><output></output></span><button class="mbtn" aria-pressed="false">M</button>'}`;
    r.querySelector('.src').dataset.help = `${c.data}: ${c.why}`;
    const dot = r.querySelector('.dot');
    if (lay) {
      dot.dataset.help = `Hold to hear only ${LAYERS[lay].name}`;
      const off = () => { if (dot.classList.contains('pv')) { dot.classList.remove('pv'); GZ.preview(lay, false); } };
      dot.addEventListener('pointerdown', e => { e.preventDefault(); dot.setPointerCapture(e.pointerId); dot.classList.add('pv'); GZ.preview(lay, true); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => dot.addEventListener(ev, off));
    }
    r.querySelector('.dest').dataset.help = `${c.data} drives ${c.synth}. Click for details`;
    r.querySelector('.dest').addEventListener('click', e => { e.stopPropagation(); openDest(c, lay, r.querySelector('.dest')); });
    const row = { c, r, lay, cv: r.querySelector('canvas'), v: r.querySelector('.v'), n: r.querySelector('.n'), buf: null };
    if (!c.fixed) {
      const dp = r.querySelector('.depth'), bar = dp.querySelector('b'), out = dp.querySelector('output'), m = r.querySelector('.mbtn');
      row.paint = () => { bar.style.width = (c.depth / 1.5 * 100) + '%'; out.textContent = c.depth.toFixed(2) + '×'; m.setAttribute('aria-pressed', c.depth === 0); };
      const setX = e => { const b = dp.querySelector('.tr').getBoundingClientRect(); GZ.setDepth(c.id, Math.round(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * 150) / 100); row.paint(); };
      dp.addEventListener('pointerdown', e => { dp.setPointerCapture(e.pointerId); setX(e); });
      dp.addEventListener('pointermove', e => { if (dp.hasPointerCapture(e.pointerId)) setX(e); });
      dp.addEventListener('dblclick', () => { GZ.setDepth(c.id, 1); row.paint(); });
      dp.dataset.help = 'Depth: how strongly this data acts (drag; double-click resets to 1×)';
      m.dataset.help = 'Mute this connection';
      m.addEventListener('click', () => { if (c.depth > 0) { row.prev = c.depth; GZ.setDepth(c.id, 0); } else GZ.setDepth(c.id, row.prev || 1); row.paint(); });
      row.paint();
    }
    $('rows').append(r); return row;
  });
  function layoutRows() {
    document.querySelectorAll('.gtab').forEach(b => b.setAttribute('aria-selected', !showAll && b.dataset.g === group));
    $('macroRow').hidden = showAll; $('macroRow').style.setProperty('--c', GCOL[group]);
    $('mName').textContent = group.toUpperCase() + ' MACRO'; $('mVal').value = GZ.MACROS[group]; $('macOut').textContent = Math.round(GZ.MACROS[group] * 100) + '%';
    let i = 0, gi = {};
    rows.forEach(row => { const on = showAll || row.c.group === group; row.r.hidden = !on; if (on) { gi[row.c.group] = (gi[row.c.group] || 0) + 1; row.n.textContent = showAll ? ++i : gi[row.c.group]; } });
    rowText();
  }
  function rowText() {
    rows.forEach(row => { if (row.r.hidden) return; row.v.textContent = row.c.txt; row.r.classList.toggle('none', !row.c.has); });
    const E = GZ.earthData(), C = Object.fromEntries(GZ.CONN.map(c => [c.id, c])), on = id => C[id].has;
    const T = { land: [on('relief') && 'relief ' + C.relief.txt, on('quake') && C.quake.txt], life: [E.life && `${E.life.birds + E.life.insects + E.life.frogs} species`, on('lights') && 'night lights ' + C.lights.txt.replace(' bright', ''), on('roads') && C.roads.txt],
      air: [GZ.aqiText(), on('ch4') && 'methane ' + C.ch4.txt], water: [on('water') && 'water ' + C.water.txt, on('waveh') && 'waves ' + C.waveh.txt, on('river') && 'river ' + C.river.txt] }[group];
    $('mTxt').textContent = (T.filter(Boolean).join(' · ')) || MACRO_TXT[group];
  }
  // destination details: why, live values, and the layer's own tone controls
  function openDest(c, lay, anchor) {
    const L = lay && LAYERS[lay];
    openPop(`<h4>${c.data.toUpperCase()} → ${c.synth.toUpperCase()}</h4><p>${c.why[0].toUpperCase() + c.why.slice(1)}.</p>${L ? '<div class="ks" id="dk"></div><dl id="dro"></dl>' : ''}<div class="pfoot"><button class="chip xs" id="pDone">Done</button></div>`, anchor);
    if (L) {
      $('dk').append(knob('Tone', -1, 1, L.tone, v => { L.tone = v; GZ.refresh(); }, f2), knob('Res', 0, 1, L.res, v => { L.res = v; GZ.refresh(); }, f2),
        knob('Pan', -1, 1, L.pan, v => { L.pan = v; GZ.refresh(); }, v => Math.abs(v) < 0.05 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)), knob('Verb', 0, 1, L.space, v => { L.space = v; GZ.refresh(); }, f2));
      const ro = () => { if (!$('dro')) return; $('dro').innerHTML = (L.readout.length ? L.readout : [['Press play for live values', '']]).map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join(''); }; ro(); placePop();
      const iv = setInterval(() => (pop.hidden || !$('dro') ? clearInterval(iv) : ro()), 400);
    }
    $('pDone').addEventListener('click', () => (pop.hidden = true));
  }
  // activity: a layer's live waveform, or the data's history across the years, or a calm line
  function drawActivity(now) {
    const playing = GZ.isPlaying() || GZ.isPreviewing();
    rows.forEach(row => {
      if (row.r.hidden) return;
      const c = row.cv.getContext('2d'), W = row.cv.width, H = row.cv.height, col = GCOL[row.c.group]; c.clearRect(0, 0, W, H);
      const L = row.lay && LAYERS[row.lay];
      c.strokeStyle = col; c.lineWidth = 2; c.globalAlpha = row.c.has ? 0.95 : 0.3; c.beginPath();
      if (playing && L && L.an && !L.mute && (L.g || 0) > 0.0005) {
        if (!row.buf) row.buf = new Float32Array(L.an.fftSize); L.an.getFloatTimeDomainData(row.buf);
        let pk = 0.01; for (const v of row.buf) pk = Math.max(pk, Math.abs(v)); const k = Math.min(30, 0.42 / pk);
        for (let x = 0; x < W; x++) { const v = row.buf[Math.floor(x / W * row.buf.length)] * k; x ? c.lineTo(x, H / 2 - v * H / 2) : c.moveTo(x, H / 2 - v * H / 2); }
      } else if (FEAT_OF[row.c.id] && feats.some(Boolean)) {
        const key = FEAT_OF[row.c.id], vals = YEARS.map((y, i) => yearFeat(i)[key]).map(v => (v == null ? null : v));
        const ok = vals.filter(v => v != null), lo = Math.min(...ok), hi = Math.max(...ok), sp = Math.max(1e-6, hi - lo);
        vals.forEach((v, i) => { const x = 4 + i / 7 * (W - 8), y = v == null ? H / 2 : H - 6 - ((v - lo) / sp) * (H - 12); i ? c.lineTo(x, y) : c.moveTo(x, y); });
        c.stroke(); c.globalAlpha = 1; c.fillStyle = '#fff'; const xi = 4 + t / 7 * (W - 8); c.fillRect(xi - 1, 4, 2, H - 8);
        return;
      } else {
        const a = row.c.has ? 3 + row.c.n * (H * 0.35) : 1;
        for (let x = 0; x < W; x++) { const y = H / 2 + Math.sin(x / 14 + now / 600 + row.c.id.length) * a * (0.6 + 0.4 * GZ.breathPhase()); x ? c.lineTo(x, y) : c.moveTo(x, y); }
      }
      c.stroke(); c.globalAlpha = 1;
    });
  }

  /* ================= dock: performance, keys, ADSR, master ================= */
  // scale: Auto follows the place; or pick key × mood
  const MODES = Object.entries(GZ.MODES);
  function fillScale() {
    const P = GZ.params, a = P.auto, ai = a ? GZ.ROOT_NAMES[[110, 116.54, 123.47, 130.81, 138.59, 146.83, 155.56, 164.81, 174.61, 185, 196].indexOf(a.root)] : null;
    const autoLbl = a ? `Auto · ${ai} ${GZ.MODES[a.mode]}` : 'Auto (from the place)';
    const cur = GZ.over.key != null && GZ.over.mode != null ? `${GZ.over.key}|${GZ.over.mode}` : 'auto';
    if (fillScale.lbl !== autoLbl) {
      fillScale.lbl = autoLbl;
      if (!$('scale').options.length) $('scale').innerHTML = '<option value="auto"></option>' + GZ.ROOT_NAMES.map((n, i) => MODES.map(([k, m]) => `<option value="${i}|${k}">${n} ${m}</option>`).join('')).join('');
      $('scale').options[0].textContent = autoLbl;
    }
    if ($('scale').value !== cur) $('scale').value = cur;
  }
  $('scale').addEventListener('change', e => {
    const v = e.target.value;
    if (v === 'auto') { GZ.setOver('key', null); GZ.setOver('mode', null); } else { const [i, m] = v.split('|'); GZ.setOver('key', +i); GZ.setOver('mode', m); }
    render();
  });
  const KB = $('keys'); let octave = 3;
  $('octDown').addEventListener('click', () => shiftOct(-1)); $('octUp').addEventListener('click', () => shiftOct(1));
  const SPAN = 25, BLACK = [1, 3, 6, 8, 10], keyEls = new Map(), MAP = 'awsedftgyhujkolp;\'';
  function buildKeys() {
    KB.replaceChildren(); keyEls.clear(); const base = 12 * (octave + 1); let white = 0;
    for (let i = 0; i < SPAN; i++) {
      const m = base + i, pc = m % 12, k = document.createElement('div'), isB = BLACK.includes(pc);
      k.className = 'k ' + (isB ? 'b' : 'w'); k.dataset.m = m;
      if (!isB) { k.style.setProperty('--i', white++); if (pc === 0) k.innerHTML = `<em>C${Math.floor(m / 12) - 1}</em>`; } else k.style.setProperty('--i', white);
      if (i < MAP.length) k.insertAdjacentHTML('beforeend', `<kbd>${MAP[i].toUpperCase()}</kbd>`);   // the computer key that plays it
      KB.append(k); keyEls.set(m, k);
    }
    KB.style.setProperty('--whites', white); $('octLbl').textContent = `C${octave}–C${octave + 2}`; markScale();
  }
  function markScale() { keyEls.forEach((k, m) => k.classList.toggle('sc', !!cur && !cur.ocean && GZ.inScale(m))); }
  function voiceText() {
    const mix = GZ.voiceMix().sort((a, b) => b[1] - a[1]).slice(0, 3);
    const nm = { glass: 'glass', canopy: 'warm saw', flow: 'water', bedrock: 'grit', grid: 'pluck', spark: 'bell' }, b = GZ.terrainCtl.blend, hasT = !!GZ.terrainState().wt;
    const parts = hasT && b > 0.97 ? [] : mix.map(([k, v]) => `${nm[k]} ${Math.round(v * 100)}%`);
    if (hasT && b > 0.03) parts.unshift(`terrain wave ${Math.round(b * 100)}%`);
    $('voice').textContent = !cur ? 'Keys: A W S E D F T G Y H U J K · pick a place to give them a voice' : cur.ocean ? 'Open ocean · the keys are silent' : 'Voice: ' + parts.join(' · ') + '   ·   play with the letters on the keys · Z / X octave';
  }
  const down = new Map();
  function press(src, m, vel = 0.8) { if (down.has(src)) return; down.set(src, m); const pm = GZ.noteOn(m, vel); keyEls.get(m)?.classList.add('on'); if (pm !== false && pm !== m) keyEls.get(pm)?.classList.add('snap'); if (pm === false) { const v = $('voice'); v.classList.remove('nope'); void v.offsetWidth; v.classList.add('nope'); } }
  function release(src) { const m = down.get(src); if (m == null) return; down.delete(src); GZ.noteOff(m); keyEls.get(m)?.classList.remove('on'); if (!down.size) keyEls.forEach(k => k.classList.remove('snap')); }
  KB.addEventListener('pointerdown', e => { const k = e.target.closest('.k'); if (!k) return; e.preventDefault(); const r = k.getBoundingClientRect(); press('p' + e.pointerId, +k.dataset.m, 0.45 + 0.55 * Math.min(1, (e.clientY - r.top) / r.height)); KB.setPointerCapture(e.pointerId); });
  KB.addEventListener('pointermove', e => { if (!down.has('p' + e.pointerId)) return; const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.k'); if (el && +el.dataset.m !== down.get('p' + e.pointerId)) { release('p' + e.pointerId); press('p' + e.pointerId, +el.dataset.m); } });
  ['pointerup', 'pointercancel'].forEach(ev => KB.addEventListener(ev, e => release('p' + e.pointerId)));
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const tag = e.target.tagName; if ((tag === 'INPUT' && !['range', 'checkbox'].includes(e.target.type)) || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'Escape') { pop.hidden = true; $('settings').hidden = true; return; }
    const k = e.key.toLowerCase();
    if (k === 'z') { shiftOct(-1); return; } if (k === 'x') { shiftOct(1); return; }
    const i = MAP.indexOf(k); if (i < 0) return; e.preventDefault(); press('k' + k, 12 * (octave + 1) + i, 0.8);
  });
  window.addEventListener('keyup', e => release('k' + e.key.toLowerCase()));
  window.addEventListener('blur', () => [...down.keys()].forEach(release));
  function shiftOct(d) { [...down.keys()].forEach(release); octave = Math.max(0, Math.min(7, octave + d)); buildKeys(); }
  const ms = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
  $('adsr').append(knob('A', 0.003, 1.5, GZ.keys.a, v => (GZ.keys.a = v), ms), knob('D', 0.05, 2, GZ.keys.d, v => (GZ.keys.d = v), ms), knob('S', 0, 1, GZ.keys.s, v => (GZ.keys.s = v), f2), knob('R', 0.05, 5, GZ.keys.r, v => (GZ.keys.r = v), ms));
  const spaceK = knob('Space', 0, 1, 0.45, v => GZ.setOver('space', v), v => (GZ.over.space == null ? 'auto' : Math.round(v * 100) + '%'), { reset: () => { GZ.setOver('space', null); spaceK.setVal(GZ.params.auto?.space ?? 0.45); } });
  const dbOf = g => (g <= 0.0001 ? '−∞' : (20 * Math.log10(g)).toFixed(1)) + ' dB';
  const masterK = knob('Master', 0, 1.4, GZ.masterGain, v => GZ.setMaster(v), dbOf);
  $('spaceK').append(spaceK); $('masterK').append(masterK);
  // MIDI
  $('midi').addEventListener('click', async () => {
    if (!navigator.requestMIDIAccess) { $('midi').textContent = 'Not in this browser'; return; }
    try { await GZ.ensure(); const acc = await navigator.requestMIDIAccess();
      const hook = () => { const ins = [...acc.inputs.values()]; ins.forEach(i => (i.onmidimessage = onMidi)); $('midi').textContent = ins.length ? ins.map(i => i.name).join(', ') : 'No device found'; $('midi').setAttribute('aria-pressed', ins.length > 0); };
      acc.onstatechange = hook; hook(); } catch (e) { $('midi').textContent = 'Permission declined'; }
  });
  let sustain = false; const sustained = new Set();
  function onMidi(ev) {
    const [st, d1, d2] = ev.data, cmd = st & 0xf0;
    if (cmd === 0x90 && d2 > 0) { sustained.delete('m' + d1); release('m' + d1); press('m' + d1, d1, 0.25 + 0.75 * d2 / 127); }
    else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) { if (sustain) sustained.add('m' + d1); else release('m' + d1); }
    else if (cmd === 0xb0 && d1 === 64) { sustain = d2 >= 64; if (!sustain) { sustained.forEach(release); sustained.clear(); } }
  }
  // meters
  let mbL = null, mbR = null;
  function meters() {
    if (!GZ.meterL) return; if (!mbL) { mbL = new Float32Array(GZ.meterL.fftSize); mbR = new Float32Array(GZ.meterR.fftSize); }
    [[GZ.meterL, mbL, 'mL'], [GZ.meterR, mbR, 'mR']].forEach(([an, b, id]) => { an.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; const db = 20 * Math.log10(Math.sqrt(s / b.length) + 1e-6); $(id).style.height = Math.max(0, Math.min(100, (db + 60) / 60 * 100)) + '%'; });
  }

  /* ================= settings ================= */
  $('gear').addEventListener('click', e => {
    e.stopPropagation(); const s = $('settings'); if (!s.hidden) { s.hidden = true; return; }
    s.innerHTML = `<h4>SETTINGS</h4>
      <div class="opts" style="margin:8px 0 12px"><button class="chip xs" id="sSnap" aria-pressed="${GZ.keys.snap}">Snap keys to scale</button>
        <button class="chip xs" data-sp="0.05" aria-pressed="${speed === 0.05}">Years: slow</button><button class="chip xs" data-sp="0.14" aria-pressed="${speed === 0.14}">medium</button><button class="chip xs" data-sp="0.4" aria-pressed="${speed === 0.4}">fast</button></div>
      <h4>HOW TO PLAY</h4><p>Click anywhere on the map (or the little globe) to play that place. Press PLAY to hear it, the keys always play: A W S E D F T G Y H U J K, Z / X for octave, or a MIDI keyboard. Hold a coloured dot in the table to hear one layer alone. Hover anything to see what it does up in the header.</p>
      <h4>DATA</h4><p class="credits">Imagery: Sentinel-2 cloudless © EOX IT Services GmbH (contains modified Copernicus Sentinel data). Elevation: AWS Terrain Tiles (Mapzen/Tilezen). Plant health: NASA MODIS MOD13Q1 via ORNL DAAC. Climate, air quality, waves, rivers: Open-Meteo (Copernicus CAMS, GloFAS). Earthquakes: USGS. Species: iNaturalist. Roads and rail: © OpenStreetMap contributors. Night lights: NASA Black Marble via GIBS. Labels © Esri. Ground types are estimated from visible colour, so clouds can read as ice and shadows as water.</p>
      <div class="pfoot"><button class="chip xs" id="sDone">Done</button></div>`;
    s.hidden = false;
    $('sSnap').addEventListener('click', ev => { GZ.keys.snap = !GZ.keys.snap; ev.currentTarget.setAttribute('aria-pressed', GZ.keys.snap); });
    s.querySelectorAll('[data-sp]').forEach(b => b.addEventListener('click', () => { speed = +b.dataset.sp; s.querySelectorAll('[data-sp]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
    $('sDone').addEventListener('click', () => (s.hidden = true));
  });

  /* ================= record + produce ================= */
  let rec = null, chunks = [], take = null;
  const pick = a => a[Math.floor(Math.random() * a.length)];
  function makeTitle() {
    const f = cur || {}, g = GZ.globalText(), E = GZ.earthData();
    const moodW = { Thriving: ['Bloom', 'Verdant', 'Radiant'], Steady: ['Drift', 'Amber', 'Slow'], Stressed: ['Ember', 'Thirst', 'Dusk'], Still: ['Hush', 'Quiet', 'Still'] }[g.mode] || ['Distant'];
    const cover = f.ocean ? 'water' : ['ice', 'water', 'veg', 'bare', 'urban'].reduce((a, k) => ((f[k] || 0) > (f[a] || 0) ? k : a), 'bare');
    const coverW = { ice: ['Glass', 'Frost', 'Glacier'], water: ['Tide', 'Current', 'Swell'], veg: ['Canopy', 'Moss', 'Fern'], bare: ['Stone', 'Ochre', 'Dust'], urban: ['Neon', 'Grid', 'Concrete'] }[cover];
    const place = (placeStr || 'Somewhere').split(',')[0].trim();
    return `${E.air?.aqi > 100 ? 'Haze' : pick(moodW)} ${pick(coverW)} ${pick(['over', 'of', 'at', 'above'])} ${place}`;
  }
  const stamp = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const clean = x => x.replace(/[\\/:*?"<>|]/g, '').trim();
  function toWav(ab) {
    const ch = Math.min(2, ab.numberOfChannels), n = ab.length, sr = ab.sampleRate, buf = new ArrayBuffer(44 + n * ch * 2), v = new DataView(buf);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * ch * 2, true);
    const data = [...Array(ch)].map((_, c) => ab.getChannelData(c)); let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = Math.max(-1, Math.min(1, data[c][i])); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
    return new Blob([buf], { type: 'audio/wav' });
  }
  const recLbl = on => { $('rec').setAttribute('aria-pressed', on); $('rec').querySelector('span').textContent = on ? 'STOP' : 'REC'; };
  function recStart() {
    if (rec) return;
    const stream = GZ.recordStream(), type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
    if (!type) return;
    chunks = []; rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 256000 });
    const started = new Date(), place = placeStr || 'Somewhere', title = makeTitle();
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      rec = null; recLbl(false);
      let blob = new Blob(chunks, { type }), ext = type.includes('mp4') ? 'm4a' : 'webm', dur = 0;
      try { const ab = await GZ.ctx().decodeAudioData(await blob.arrayBuffer()); blob = toWav(ab); ext = 'wav'; dur = ab.duration; } catch (e) { /* keep compressed */ }
      showTake({ blob, ext, dur, place, title, when: started });
    };
    rec.start(1000); recLbl(true);
  }
  const recStop = () => rec && rec.state !== 'inactive' && rec.stop();
  function showTake(tk) {
    if (take) URL.revokeObjectURL(take.url);
    take = { ...tk, url: URL.createObjectURL(tk.blob) };
    const mm = Math.floor(tk.dur / 60), ss = String(Math.round(tk.dur % 60)).padStart(2, '0');
    $('take').innerHTML = `<p class="kicker">NEW TAKE · ${tk.dur ? `${mm}:${ss}` : ''}</p><input id="takeTitle" value="${tk.title.replace(/"/g, '&quot;')}" aria-label="Title" spellcheck="false">
      <p class="meta">${tk.place} · ${tk.when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p><audio controls src="${take.url}"></audio>
      <div class="pfoot"><button class="chip sm" id="takeDl" aria-pressed="true">Download .${tk.ext}</button><button class="chip sm" id="takeNo">Discard</button></div>`;
    $('take').hidden = false;
    $('takeDl').addEventListener('click', () => { const a = document.createElement('a'); a.href = take.url; a.download = `Geoizer — ${clean($('takeTitle').value || tk.title)} — ${clean(tk.place)} — ${stamp(tk.when)}.${tk.ext}`; a.click(); $('take').hidden = true; });
    $('takeNo').addEventListener('click', () => { $('take').hidden = true; URL.revokeObjectURL(take.url); take = null; });
  }
  $('rec').addEventListener('click', async () => { await GZ.ensure(); rec ? recStop() : recStart(); });
  const SONG = [
    { at: 0, name: 'Intro', land: 1, life: 0, air: 0, water: 0, blend: 1, t: 0 }, { at: 18, name: 'Rise', land: 1, life: 0.5, air: 0, water: 0.6, blend: 0.75, t: 0.5 },
    { at: 45, name: 'Bloom', land: 1, life: 1.1, air: 0.25, water: 1, blend: 0.5, t: 2.5 }, { at: 80, name: 'The air turns', land: 0.9, life: 0.9, air: 1.3, water: 0.9, blend: 0.45, t: 5 },
    { at: 112, name: 'Return', land: 1, life: 0.5, air: 0.4, water: 0.5, blend: 0.8, t: 7 }, { at: 138, name: 'Fade', land: 0.8, life: 0, air: 0, water: 0.2, blend: 1, t: 7 }, { at: 152, name: 'End', land: 0, life: 0, air: 0, water: 0, blend: 1, t: 7 },
  ];
  let song = null;
  const setBlendUI = v => { GZ.setBlend(v); $('blend').value = v; };
  async function produce() {
    if (song) { endSong(true); return; }
    if (!cur) return;
    await GZ.ensure(); if (!GZ.isPlaying()) await togglePlay();
    drifting = false; $('drift').setAttribute('aria-pressed', 'false'); $('drift').textContent = '▶';
    song = { t0: performance.now(), saved: { ...GZ.MACROS, blend: GZ.terrainCtl.blend, t } };
    $('produce').setAttribute('aria-pressed', 'true'); $('produce').querySelector('span').textContent = 'STOP'; $('prog').hidden = false; recStart();
  }
  function endSong(cancel) {
    const s0 = song.saved; song = null;
    ['land', 'life', 'air', 'water'].forEach(k => GZ.setMacroUI(k, s0[k])); setBlendUI(s0.blend); t = s0.t; render();
    $('produce').setAttribute('aria-pressed', 'false'); $('produce').querySelector('span').textContent = 'PRODUCE'; $('prog').hidden = true;
    recStop(); if (!cancel && GZ.isPlaying()) togglePlay();
  }
  function songFrame() {
    if (!song) return;
    const el = (performance.now() - song.t0) / 1000, end = SONG[SONG.length - 1].at; if (el >= end) { endSong(false); return; }
    let i = 0; while (i < SONG.length - 2 && SONG[i + 1].at <= el) i++;
    const a = SONG[i], b = SONG[i + 1], f = (el - a.at) / (b.at - a.at), L = (x, y) => x + (y - x) * f;
    ['land', 'life', 'air', 'water'].forEach(k => { const v = L(a[k], b[k]); if (Math.abs(v - GZ.MACROS[k]) > 0.004) GZ.setMacroUI(k, v); });
    const bl = L(a.blend, b.blend); if (Math.abs(bl - GZ.terrainCtl.blend) > 0.004) setBlendUI(bl);
    const tt = L(a.t, b.t); if (Math.abs(tt - t) > 0.004) { t = tt; render(); }
    $('progLbl').textContent = a.name; $('progBar').style.width = (el / end * 100).toFixed(1) + '%';
  }
  $('produce').addEventListener('click', produce);

  /* ================= render ================= */
  function biome(f) {
    const cover = f.ocean ? 'Ocean' : { ice: 'Ice / Snow', water: 'Water', veg: (f.health ?? 0) > 0.55 ? 'Forest' : 'Grassland', bare: 'Barren / Rock', urban: 'Urban' }[['ice', 'water', 'veg', 'bare', 'urban'].reduce((a, k) => ((f[k] || 0) > (f[a] || 0) ? k : a), 'bare')];
    const T = f.temp, climate = T == null ? '' : (f.rain != null && f.rain < 250) ? 'Arid' : T < 0 ? 'Polar' : T < 8 ? (ter && ter.relief > 700 ? 'Alpine' : 'Boreal') : T < 18 ? 'Temperate' : T < 24 ? 'Subtropical' : 'Tropical';
    return climate ? `${cover} / ${climate}` : cover;
  }
  function render() {
    $('t').value = t; mapYear(t); $('yNow').textContent = YEARS[Math.round(t)];
    thumbs.forEach((c, i) => c.classList.toggle('on', i === Math.round(t)));
    dataLine();
    if (!pin) return;
    if (!feats.some(Boolean)) return;
    cur = featAt(t);
    GZ.setFeatures(cur);
    document.body.classList.toggle('ocean', !!cur.ocean);
    $('oceanNote').hidden = !cur.ocean;
    if (cur.ocean) $('oceanNote').querySelector('span').textContent = GZ.earthData().marine ? 'No land here, so only the waves play: wave height sets the swell depth, wave period its rate.' : 'No land to read here, so the machine is silent. Try a coast or an island.';
    const g = GZ.globalText();
    $('tBreath').textContent = cur.ocean ? '—' : g.breath; $('tBpm').textContent = cur.ocean ? '—' : g.tempo.toFixed ? g.tempo.toFixed(1) + ' BPM' : g.tempo + ' BPM';
    $('ovMeta').textContent = biome(cur) + (pinAlt != null ? ` · ${pinAlt.toLocaleString()} m` : '');
    if (GZ.over.space == null) spaceK.setVal(GZ.params.auto?.space ?? 0.45); spaceK.refresh();
    fillScale(); markScale(); voiceText(); rowText();
  }

  /* ================= play ================= */
  async function togglePlay() {
    const on = await GZ.toggle();
    $('play').setAttribute('aria-pressed', on); $('play').querySelector('.ico').textContent = on ? '❚❚' : '▶'; $('play').querySelector('span').textContent = on ? 'PAUSE' : 'PLAY';
    if (cur) GZ.setFeatures(cur);
  }
  $('play').addEventListener('click', togglePlay);

  /* ================= frame loop ================= */
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!reduce) root.style.setProperty('--b', GZ.breathPhase().toFixed(3));
    if (drifting) { t += dir * speed * dt; if (t >= 7) { if (loopMode) t = 0; else { t = 7; dir = -1; } } if (t <= 0) { t = 0; dir = 1; } render(); }
    songFrame();
    drawWt(); drawScope(); meters(); drawActivity(now); mapSlice(now);
    drawLocal();
    posKnob.live(GZ.terrainState().wt ? GZ.posNow() : null);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  setInterval(() => pin && rowText(), 500);

  /* ================= start ================= */
  const TRIES = [['Rhône Glacier', 46.6, 8.385], ['Shinjuku, Tokyo', 35.6895, 139.7031], ['Amazon rainforest', -2.6, -60.2], ['Nile at Aswan', 24.09, 32.9], ['Dubai coast', 25.11, 55.14], ['Vatnajökull edge', 64.05, -16.2]];
  $('tries').append(...TRIES.map(([n, la, lo]) => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = n; b.addEventListener('click', () => { map.flyTo({ center: [lo, la], zoom: 4.6, speed: 1.2 }); setPin(la, lo); }); return b; }));
  buildKeys(); layoutRows(); applyLayers(); render(); voiceText();
  const h = location.hash.slice(1).split(',').map(Number);
  if (h.length === 2 && h.every(Number.isFinite)) { map.jumpTo({ center: [h[1], h[0]], zoom: 4.6 }); setPin(h[0], h[1]); }
  window.geoizer = { setPin, map };
})();
