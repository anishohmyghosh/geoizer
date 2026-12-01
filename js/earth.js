/* Geoizer earth data: everything beyond the satellite image and terrain, all free, keyless, CORS-open.
   Each source arrives on its own; onPart(key, value) fires as soon as one lands so the synth can react.
   - Open-Meteo Air Quality (CAMS): methane, CO2, PM2.5, NO2, dust, ozone, UV, US AQI (last 30 days)
   - Open-Meteo Marine: wave height and period (last 30 days)
   - Open-Meteo Flood (GloFAS): river discharge (last 30 days)
   - USGS: earthquakes M2.5+ within 150 km over the last year
   - iNaturalist: species counts within 5 km for birds, insects, amphibians
   - OpenStreetMap (Overpass): roads, railways, buildings in a ~2 km box
   - NASA GIBS VIIRS Black Marble: night-light brightness */
(function () {
  const GZ = (window.GZ = window.GZ || {});
  const mean = a => { const v = a.filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const get = async url => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return r.json(); };
  const ll = (lat, lon) => `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}`;

  const air = async (lat, lon) => {
    const vars = ['methane', 'carbon_dioxide', 'pm2_5', 'nitrogen_dioxide', 'dust', 'ozone', 'uv_index', 'us_aqi'];
    const j = await get(`https://air-quality-api.open-meteo.com/v1/air-quality?${ll(lat, lon)}&hourly=${vars.join(',')}&past_days=30&forecast_days=1`);
    const h = j.hourly, o = {};
    vars.forEach(v => (o[v] = mean(h[v] || [])));
    return { ch4: o.methane, co2: o.carbon_dioxide, pm25: o.pm2_5, no2: o.nitrogen_dioxide, dust: o.dust, o3: o.ozone, uv: o.uv_index, aqi: o.us_aqi };
  };
  const marine = async (lat, lon) => {
    const j = await get(`https://marine-api.open-meteo.com/v1/marine?${ll(lat, lon)}&hourly=wave_height,wave_period&past_days=30&forecast_days=1`);
    const h = mean(j.hourly.wave_height || []), p = mean(j.hourly.wave_period || []);
    return h == null || p == null ? null : { h, p };
  };
  const river = async (lat, lon) => {
    const j = await get(`https://flood-api.open-meteo.com/v1/flood?${ll(lat, lon)}&daily=river_discharge&past_days=30&forecast_days=1`);
    const q = mean(j.daily.river_discharge || []);
    return q == null ? null : { q };
  };
  const quakes = async (lat, lon) => {
    const start = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
    const j = await get(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${lat}&longitude=${lon}&maxradiuskm=150&minmagnitude=2.5&starttime=${start}&limit=300&orderby=time-asc`);
    return j.features.map(f => ({ mag: f.properties.mag, depth: f.geometry.coordinates[2], t: f.properties.time, place: f.properties.place }));
  };
  const life = async (lat, lon) => {
    const n = async taxa => (await get(`https://api.inaturalist.org/v1/observations/species_counts?lat=${lat}&lng=${lon}&radius=5&iconic_taxa=${taxa}&per_page=0`)).total_results;
    const [birds, insects, frogs] = await Promise.all([n('Aves'), n('Insecta'), n('Amphibia')]);
    return { birds, insects, frogs };
  };
  const osm = async (lat, lon) => {
    const d = 0.009, b = `${(lat - d).toFixed(4)},${(lon - d).toFixed(4)},${(lat + d).toFixed(4)},${(lon + d).toFixed(4)}`;
    const q = encodeURIComponent(`[out:json][timeout:25];way["highway"](${b});out count;way["railway"~"rail|subway|light_rail|tram"](${b});out count;`);
    // two public Overpass servers, first answer wins (the main one can take ~50 s under load)
    const j = await Promise.any(['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'].map(u => get(`${u}?data=${q}`)));
    const c = j.elements.map(e => +(e.tags?.ways ?? e.tags?.total ?? 0));
    return { roads: c[0] || 0, rail: c[1] || 0 };
  };
  const lights = (lat, lon) => new Promise((ok, bad) => {
    const z = 8, n = 2 ** z, X = (lon + 180) / 360 * n * 256, s = Math.sin(lat * Math.PI / 180), Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n * 256;
    const tx = Math.floor(X / 256), ty = Math.floor(Y / 256), px = Math.floor(X - tx * 256), py = Math.floor(Y - ty * 256);
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
      const R = 5, d = x.getImageData(Math.max(0, px - R), Math.max(0, py - R), 2 * R + 1, 2 * R + 1).data; let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 765;
      ok({ glow: sum / (d.length / 4) });
    };
    im.onerror = () => bad(new Error('lights'));
    im.src = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/${z}/${ty}/${tx}.png`;
  });

  GZ.earth = (lat, lon, onPart) => {
    const jobs = { air, marine, river, quakes, life, osm, lights };
    return Promise.all(Object.entries(jobs).map(([k, fn]) => fn(lat, lon).then(v => onPart(k, v)).catch(() => onPart(k, null))));
  };
})();
