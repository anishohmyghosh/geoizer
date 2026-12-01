/* Geoizer data: everything here is free, keyless and readable from a browser (CORS).
   - EOX Sentinel-2 cloudless yearly mosaics (WMS) -> what the ground looks like each year
   - NASA MODIS NDVI via ORNL DAAC REST -> how green / healthy the vegetation is each year
   - Open-Meteo archive -> each year's mean temperature and total rainfall
   - BigDataCloud client reverse geocode -> a place name for the pin */
(function () {
  const GZ = (window.GZ = window.GZ || {});
  GZ.YEARS = [2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024];
  const layerOf = y => (y === 2016 ? 's2cloudless' : 's2cloudless-' + y);
  GZ.tileUrl = y => `https://tiles.maps.eox.at/wmts/1.0.0/${layerOf(y)}_3857/default/g/{z}/{y}/{x}.jpg`;
  GZ.HALF = 0.03; // degrees of latitude either side of the pin (~6.7 km box)

  GZ.box = (lat, lon) => {
    const dLat = GZ.HALF, dLon = GZ.HALF / Math.max(0.2, Math.cos(lat * Math.PI / 180));
    return { s: lat - dLat, n: lat + dLat, w: lon - dLon, e: lon + dLon };
  };

  GZ.image = (lat, lon, year, size = 512) => new Promise((ok, bad) => {
    const b = GZ.box(lat, lon);
    const url = `https://tiles.maps.eox.at/wms?service=WMS&request=GetMap&version=1.1.1&layers=${layerOf(year)}&styles=&srs=EPSG:4326` +
      `&bbox=${b.w.toFixed(5)},${b.s.toFixed(5)},${b.e.toFixed(5)},${b.n.toFixed(5)}&width=${size}&height=${size}&format=image/jpeg`;
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => ok(im); im.onerror = () => bad(new Error('image ' + year)); im.src = url;
  });

  /* Ground types from Sentinel-2 true colour. A visible-light estimate, not a land-cover product. */
  GZ.CLASSES = ['ice', 'water', 'veg', 'bare', 'urban'];
  /* Per-pixel colour class (no neighbourhood). */
  GZ.classify = (r, g, b) => {
    const v = Math.max(r, g, b), mn = Math.min(r, g, b), s = (v - mn) / (v + 1e-6);
    if (v > 0.62 && s < 0.2) return 0;                                   // ice / snow / cloud-white
    if ((b > r + 0.03 && b >= g - 0.05 && v < 0.55) || v < 0.08) return 1; // water (dark blue or very dark)
    if (g > r + 0.06 && b > r + 0.03 && s > 0.15 && v < 0.6) return 1;   // turquoise glacial / shallow water
    if (g > r + 0.012 && g >= b - 0.01 && s > 0.1) return 2;             // vegetation
    if (s < 0.13 && v > 0.28) return 4;                                  // plain grey: built surfaces
    return 3;                                                            // bare rock, soil, sand
  };
  /* Class map with neighbourhood: built-up ground is low-saturation AND busy (sharp light/dark
     changes between neighbours), which separates city blocks from flat grey rock or dull fields. */
  GZ.classMap = (d, W, H) => {
    const n = W * H, cls = new Uint8Array(n), lum = new Float32Array(n), sat = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = d[p] / 255, g = d[p + 1] / 255, b = d[p + 2] / 255, v = Math.max(r, g, b), mn = Math.min(r, g, b);
      lum[i] = (r + g + b) / 3; sat[i] = (v - mn) / (v + 1e-6); cls[i] = GZ.classify(r, g, b);
    }
    const R = Math.max(1, Math.round(W / 128));
    for (let y = R; y < H - R; y++) for (let x = R; x < W - R; x++) {
      const i = y * W + x, k = cls[i];
      if (k === 0 || k === 1 || sat[i] > 0.3 || lum[i] < 0.1) continue;
      let lo = 9, hi = -9;
      for (let dy = -R; dy <= R; dy += R) for (let dx = -R; dx <= R; dx += R) { const l = lum[i + dy * W + dx]; if (l < lo) lo = l; if (l > hi) hi = l; }
      const busy = hi - lo;
      if (busy > 0.13 && sat[i] < 0.26) cls[i] = 4;           // busy and dull: buildings, roads
      else if (k === 4 && busy < 0.05) cls[i] = 3;            // flat grey: rock, ash, dry riverbed
    }
    return cls;
  };
  const work = document.createElement('canvas'); work.width = work.height = 128;
  const wx = work.getContext('2d', { willReadFrequently: true });
  GZ.analyse = im => {
    wx.drawImage(im, 0, 0, 128, 128);
    const d = wx.getImageData(0, 0, 128, 128).data, n = 128 * 128, cls = GZ.classMap(d, 128, 128), c = [0, 0, 0, 0, 0];
    let vari = 0, nv = 0, tex = 0, bright = 0, cr = 0, cg = 0, cb = 0, cs = 0, nc = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = d[p] / 255, g = d[p + 1] / 255, b = d[p + 2] / 255; c[cls[i]]++; bright += Math.max(r, g, b);
      if (cls[i] === 4) { cr += r; cg += g; cb += b; const v = Math.max(r, g, b); cs += (v - Math.min(r, g, b)) / (v + 1e-6); nc++; }  // colour of the built-up pixels
      if (cls[i] === 2) { const den = g + r - b; if (Math.abs(den) > 0.02) { vari += Math.max(-1, Math.min(1, (g - r) / den)); nv++; } }
    }
    for (let y = 1; y < 127; y++) for (let x = 1; x < 127; x++) {
      const p = (y * 128 + x) * 4, l = d[p] + d[p + 1] + d[p + 2];
      tex += (Math.abs(l - (d[p - 4] + d[p - 3] + d[p - 2])) + Math.abs(l - (d[p - 512] + d[p - 511] + d[p - 510]))) / 765;
    }
    const f = { ice: c[0] / n, water: c[1] / n, veg: c[2] / n, bare: c[3] / n, urban: c[4] / n };
    f.tex = Math.min(1, (tex / (126 * 126)) * 4);
    f.green = nv ? Math.max(0, vari / nv) : 0;     // VARI greenness of vegetated pixels
    f.bright = bright / n;
    f.blank = bright / n < 0.02;                    // no imagery here
    // what the city looks like: brightness (pale concrete vs dark asphalt), warmth (terracotta vs blue-grey), colourfulness
    f.cLum = nc ? (cr + cg + cb) / (3 * nc) : 0.45; f.cWarm = nc ? (cr - cb) / nc : 0; f.cSat = nc ? cs / nc : 0.1;
    return f;
  };

  async function getJSON(url, tries = 2) {
    for (let t = 0; ; t++) {
      try { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return await r.json(); }
      catch (e) { if (t >= tries) throw e; await new Promise(r => setTimeout(r, 800 * (t + 1))); }
    }
  }

  /* Peak-season NDVI per year from MODIS (250 m, 16-day). Peak = mid-July north, mid-January south. */
  const MODIS = 'https://modis.ornl.gov/rst/api/v1/MOD13Q1';
  GZ.ndvi = async (lat, lon) => {
    const q = `latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`;
    const dates = (await getJSON(`${MODIS}/dates?${q}`)).dates.map(d => d.modis_date);
    const peak = lat >= 0 ? 193 : 17, out = {};
    const pick = y => {
      let best = null, bd = 1e9;
      for (const md of dates) if (+md.slice(1, 5) === y) { const dd = Math.abs(+md.slice(5) - peak); if (dd < bd) { bd = dd; best = md; } }
      return best;
    };
    await Promise.all(GZ.YEARS.map(async y => {
      const md = pick(y); if (!md) return;
      try {
        const r = await getJSON(`${MODIS}/subset?${q}&band=250m_16_days_NDVI&startDate=${md}&endDate=${md}&kmAboveBelow=1&kmLeftRight=1`);
        const px = (r.subset?.[0]?.data || []).filter(v => v > -2000).sort((a, b) => a - b);
        if (px.length) out[y] = px[px.length >> 1] * 1e-4;
      } catch (e) { /* leave the year empty */ }
    }));
    return out;
  };

  GZ.climate = async (lat, lon) => {
    const u = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}` +
      `&start_date=2016-01-01&end_date=2024-12-31&daily=temperature_2m_mean,precipitation_sum&timezone=GMT`;
    const j = await getJSON(u), out = {};
    j.daily.time.forEach((t, i) => {
      const y = +t.slice(0, 4), o = (out[y] = out[y] || { t: 0, n: 0, p: 0 });
      const tv = j.daily.temperature_2m_mean[i], pv = j.daily.precipitation_sum[i];
      if (tv != null) { o.t += tv; o.n++; } if (pv != null) o.p += pv;
    });
    for (const y in out) out[y] = { temp: out[y].n ? out[y].t / out[y].n : null, rain: out[y].p };
    return out;
  };

  GZ.place = async (lat, lon) => {
    try {
      const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`, 0);
      const bits = [j.locality || j.city, j.principalSubdivision, j.countryName].filter(Boolean);
      const uniq = bits.filter((b, i) => bits.indexOf(b) === i);
      return uniq.slice(0, 2).join(', ') || (j.localityInfo?.informative?.[0]?.name) || null;
    } catch (e) { return null; }
  };
})();
