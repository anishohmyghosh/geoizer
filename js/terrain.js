/* Geoizer terrain: the ground's actual shape, as sound.
   - Elevation: AWS Terrain Tiles (Terrarium PNG, keyless, CORS) sampled to a 128×128 height grid over the pin box.
   - Wavetable: every west→east elevation profile is one single-cycle waveform; north→south is the table
     position. Each frame is band-limited into mip levels so high notes don't alias.
   - Transients: each profile is treated like an audio signal and run through onset detection
     (slope envelope vs. an adaptive median + MAD threshold, peak-picked). Cliffs and ridges become hits. */
(function () {
  const GZ = (window.GZ = window.GZ || {});
  const Z = 12, G = 128;                       // tile zoom, grid size
  const TILE = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  const mercX = (lon, z) => (lon + 180) / 360 * 256 * 2 ** z;
  const mercY = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; };
  const img = url => new Promise((ok, bad) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = () => bad(new Error(url)); im.src = url; });

  /* ---------- elevation grid ---------- */
  GZ.terrain = async (lat, lon) => {
    const b = GZ.box(lat, lon);
    const x0 = mercX(b.w, Z), x1 = mercX(b.e, Z), y0 = mercY(b.n, Z), y1 = mercY(b.s, Z);
    const tx0 = Math.floor(x0 / 256), tx1 = Math.floor(x1 / 256), ty0 = Math.floor(y0 / 256), ty1 = Math.floor(y1 / 256);
    const cv = document.createElement('canvas'); cv.width = (tx1 - tx0 + 1) * 256; cv.height = (ty1 - ty0 + 1) * 256;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const jobs = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++)
      jobs.push(img(TILE(Z, tx, ty)).then(im => cx.drawImage(im, (tx - tx0) * 256, (ty - ty0) * 256)));
    await Promise.all(jobs);
    const d = cx.getImageData(0, 0, cv.width, cv.height).data, W = cv.width;
    const elev = (px, py) => { const p = (py * W + px) * 4; return d[p] * 256 + d[p + 1] + d[p + 2] / 256 - 32768; };
    const z = new Float32Array(G * G);
    for (let gy = 0; gy < G; gy++) {
      const lat_ = b.n + (b.s - b.n) * gy / (G - 1), py = mercY(lat_, Z) - ty0 * 256;
      for (let gx = 0; gx < G; gx++) {
        const lon_ = b.w + (b.e - b.w) * gx / (G - 1), px = mercX(lon_, Z) - tx0 * 256;
        const ix = Math.min(cv.width - 2, Math.max(0, Math.floor(px))), iy = Math.min(cv.height - 2, Math.max(0, Math.floor(py))), fx = px - ix, fy = py - iy;
        z[gy * G + gx] = (elev(ix, iy) * (1 - fx) + elev(ix + 1, iy) * fx) * (1 - fy) + (elev(ix, iy + 1) * (1 - fx) + elev(ix + 1, iy + 1) * fx) * fy;
      }
    }
    let lo = Infinity, hi = -Infinity; for (const v of z) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const pxm = (b.e - b.w) * 111320 * Math.cos(lat * Math.PI / 180) / (G - 1);   // metres per grid step
    return { G, z, lo, hi, relief: hi - lo, pxm };
  };

  /* ---------- wavetable ---------- */
  const F = 64, N = 256, HMAX = 128, LEVELS = 7;  // frames, samples per cycle, harmonics, mip levels (128 → 2 harmonics)
  GZ.WT_DIM = { F, N, LEVELS };
  const COS = new Float32Array(N), SIN = new Float32Array(N);
  for (let i = 0; i < N; i++) { COS[i] = Math.cos(2 * Math.PI * i / N); SIN[i] = Math.sin(2 * Math.PI * i / N); }
  const rowOf = fi => Math.round(fi / (F - 1) * (G - 1));
  GZ.rowOf = rowOf;

  GZ.buildWavetable = ter => {
    const data = new Float32Array(LEVELS * F * N), coef = [], p = new Float32Array(N), floorPk = ter.relief * 0.04;
    for (let fi = 0; fi < F; fi++) {
      const row = rowOf(fi) * G;
      for (let i = 0; i < N; i++) {                       // resample the 128-point profile to one 256-sample cycle
        const x = i / (N - 1) * (G - 1), k = Math.min(G - 2, Math.floor(x)), f = x - k;
        p[i] = ter.z[row + k] * (1 - f) + ter.z[row + k + 1] * f;
      }
      const a = p[0], e = p[N - 1]; let mean = 0;
      for (let i = 0; i < N; i++) { p[i] -= a + (e - a) * i / (N - 1); mean += p[i]; }   // tilt so the cycle loops without a step
      mean /= N; let pk = 0; for (let i = 0; i < N; i++) { p[i] -= mean; pk = Math.max(pk, Math.abs(p[i])); }
      const g = 1 / Math.max(pk, floorPk, 0.5);          // flat ground stays quiet instead of amplifying noise
      const re = new Float32Array(HMAX + 1), im = new Float32Array(HMAX + 1);
      for (let h = 1; h <= HMAX; h++) {
        let r = 0, s = 0;
        for (let i = 0; i < N; i++) { const j = (h * i) % N; r += p[i] * COS[j]; s += p[i] * SIN[j]; }
        re[h] = r * g * 2 / N; im[h] = s * g * 2 / N;
      }
      coef.push({ re, im });
      let norm = 1;
      for (let L = 0; L < LEVELS; L++) {
        const maxH = HMAX >> L, base = (L * F + fi) * N;
        for (let i = 0; i < N; i++) {
          let v = 0;
          for (let h = 1; h <= maxH; h++) { const j = (h * i) % N; v += re[h] * COS[j] + im[h] * SIN[j]; }
          data[base + i] = v;
        }
        if (L === 0) { let m = 0; for (let i = 0; i < N; i++) m = Math.max(m, Math.abs(data[base + i])); norm = m > 1 ? 1 / m : 1; }
        for (let i = 0; i < N; i++) data[base + i] *= norm;
      }
    }
    return { F, N, L: LEVELS, H: HMAX, data, coef };
  };

  /* ---------- transient detection on each profile ---------- */
  GZ.transients = (ter, sens = 0.5) => {
    const k = 4 - sens * 3.4, out = [], floorM = Math.max(0.4, ter.pxm * 0.02);  // ~1% grade minimum
    let gmax = 1e-6; const env = [];
    for (let fi = 0; fi < F; fi++) {
      const row = rowOf(fi) * G, s = new Float32Array(G), d = new Float32Array(G - 1);
      for (let x = 0; x < G; x++) s[x] = (ter.z[row + Math.max(0, x - 1)] + 2 * ter.z[row + x] + ter.z[row + Math.min(G - 1, x + 1)]) / 4;
      for (let x = 0; x < G - 1; x++) { d[x] = s[x + 1] - s[x]; gmax = Math.max(gmax, Math.abs(d[x])); }
      env.push({ s, d });
    }
    const R = 10, win = [];
    for (let fi = 0; fi < F; fi++) {
      const { s, d } = env[fi], n = d.length, o = d.map(Math.abs), hits = [];
      const thr = new Float32Array(n);
      for (let x = 0; x < n; x++) {
        win.length = 0; for (let j = Math.max(0, x - R); j <= Math.min(n - 1, x + R); j++) win.push(o[j]);
        win.sort((a, b) => a - b); const med = win[win.length >> 1];
        let mad = 0; for (const v of win) mad += Math.abs(v - med); mad /= win.length;
        thr[x] = med + k * mad + floorM;
      }
      for (let x = 1; x < n - 1; x++) {
        if (o[x] <= thr[x] || o[x] < o[x - 1] || o[x] < o[x + 1]) continue;
        const last = hits[hits.length - 1];
        const h = { x: x / (n - 1), s: Math.sqrt(o[x] / gmax), up: d[x] > 0, e: (s[x] - ter.lo) / Math.max(1, ter.relief) };
        if (last && x - last.i < 3) { if (o[x] > last.o) hits[hits.length - 1] = Object.assign(h, { i: x, o: o[x] }); }
        else hits.push(Object.assign(h, { i: x, o: o[x] }));
      }
      out.push(hits);
    }
    return out;
  };

  /* ---------- hillshade for the panel ---------- */
  GZ.hillshade = ter => {
    const cv = document.createElement('canvas'); cv.width = cv.height = G;
    const cx = cv.getContext('2d'), im = cx.createImageData(G, G), d = im.data, z = ter.z;
    const zs = 1 / Math.max(1, ter.pxm), L = [-0.6, -0.6, 0.55]; const ln = Math.hypot(...L); L.forEach((v, i) => (L[i] = v / ln));
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = y * G + x, dx = (z[y * G + Math.min(G - 1, x + 1)] - z[y * G + Math.max(0, x - 1)]) * zs * 0.5 * 2.2;
      const dy = (z[Math.min(G - 1, y + 1) * G + x] - z[Math.max(0, y - 1) * G + x]) * zs * 0.5 * 2.2;
      const nl = Math.hypot(dx, dy, 1), shade = Math.max(0, (-dx * L[0] - dy * L[1] + L[2]) / nl);
      const h = (z[i] - ter.lo) / Math.max(1, ter.relief);
      // ember ramp: low = deep brown, high = warm sand, lit by the hillshade
      const r = 40 + h * 150, g = 26 + h * 105, b = 20 + h * 60, m = 0.35 + shade * 0.9;
      d[i * 4] = Math.min(255, r * m); d[i * 4 + 1] = Math.min(255, g * m); d[i * 4 + 2] = Math.min(255, b * m); d[i * 4 + 3] = 255;
    }
    cx.putImageData(im, 0, 0);
    return cv;
  };

  /* ---------- AudioWorklet oscillator (inline module) ---------- */
  // data: URL, because blob: URLs from a file:// page have a null origin and Chrome refuses them as worklet modules
  GZ.WORKLET = 'data:application/javascript;charset=utf-8,' + encodeURIComponent(`
    let T = null;
    class GzWavetable extends AudioWorkletProcessor {
      static get parameterDescriptors() { return [
        { name: 'frequency', defaultValue: 220, minValue: 0, maxValue: 20000, automationRate: 'a-rate' },
        { name: 'position', defaultValue: 0, automationRate: 'k-rate' },
        { name: 'warp', defaultValue: 0, minValue: -1, maxValue: 1, automationRate: 'k-rate' },
        { name: 'smooth', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' } ]; }
      constructor() { super(); this.ph = Math.random(); this.alive = true;
        this.port.onmessage = e => { if (e.data.table) T = e.data.table; if (e.data.stop) this.alive = false; }; }
      process(_, outs, p) {
        const o = outs[0][0]; if (!o) return this.alive;
        if (!T) { o.fill(0); return this.alive; }
        const F = T.F, N = T.N, d = T.data, fr = p.frequency;
        let pos = p.position[0]; pos = pos - Math.floor(pos / 2) * 2; if (pos > 1) pos = 2 - pos;   // mirror past the ends
        const fp = pos * (F - 1), f0 = Math.floor(fp), f1 = Math.min(F - 1, f0 + 1), w = fp - f0;
        const maxH = sampleRate / 2 / Math.max(1, fr[0]); let lv = 0; while (lv < T.L - 1 && (T.H >> lv) > maxH) lv++;
        lv = Math.min(T.L - 1, lv + Math.round(Math.max(0, Math.min(1, p.smooth[0])) * 5));        // Smooth: drop upper harmonics
        const wp = Math.exp(-Math.max(-1, Math.min(1, p.warp[0])) * 1.6);                           // Warp: bend the phase
        const b0 = (lv * F + f0) * N, b1 = (lv * F + f1) * N;
        let ph = this.ph;
        for (let i = 0; i < o.length; i++) {
          const x = (wp === 1 ? ph : Math.pow(ph, wp)) * N, i0 = Math.min(N - 1, x | 0), i1 = (i0 + 1) % N, t = x - i0;
          const a = d[b0 + i0] + (d[b0 + i1] - d[b0 + i0]) * t, b = d[b1 + i0] + (d[b1 + i1] - d[b1 + i0]) * t;
          o[i] = a + (b - a) * w;
          ph += (fr.length > 1 ? fr[i] : fr[0]) / sampleRate; ph -= Math.floor(ph);
        }
        this.ph = ph;
        for (let c = 1; c < outs[0].length; c++) outs[0][c].set(o);
        return this.alive;
      }
    }
    registerProcessor('gz-wavetable', GzWavetable);
    // dust -> bit crush: fewer bits and sample-and-hold, i.e. coarser resolution
    class GzCrush extends AudioWorkletProcessor {
      static get parameterDescriptors() { return [
        { name: 'bits', defaultValue: 16, minValue: 2, maxValue: 16, automationRate: 'k-rate' },
        { name: 'hold', defaultValue: 1, minValue: 1, maxValue: 40, automationRate: 'k-rate' } ]; }
      constructor() { super(); this.h = [0, 0]; this.c = 0; }
      process(ins, outs, p) {
        const i = ins[0], o = outs[0]; if (!i || !i.length) return true;
        const bits = p.bits[0], q = Math.pow(2, bits - 1), hold = Math.max(1, Math.round(p.hold[0]));
        for (let n = 0; n < o[0].length; n++) {
          if (this.c++ % hold === 0) for (let ch = 0; ch < o.length; ch++) { const x = (i[ch] || i[0])[n]; this.h[ch] = bits >= 15.9 ? x : Math.round(x * q) / q; }
          for (let ch = 0; ch < o.length; ch++) o[ch][n] = this.h[ch];
        }
        return true;
      }
    }
    registerProcessor('gz-crush', GzCrush);
  `);
})();
