// 長期環境変動 (long-term environmental change): the coastline-evolution model
// and the ice-sheet / sea-ice growth model. Pure functions -- no DOM, no
// three.js -- run in a Web Worker (evolve-worker.js) and in node for the tests
// (tools/unified/test_evolve.mjs). EVOLVE.md documents every formula, source,
// approximation and limit; the short version is in the comments below.
//
// Both models start from the body's ORIGINAL terrain (the committed bedrock)
// and the climate at the moment of applying, and return new arrays: nothing
// committed is written. The same inputs always give the same output (no
// random numbers; the rock-resistance field is a fixed function of position
// and the body id), so applying the same setting twice gives the same result
// and OFF simply means "use the original arrays".
//
// Grids are south-first lat/lng rasters like every stage field:
//   bedrock 1440 x 720 (0.25 deg), temperature/precipitation 180 x 90 (2 deg),
//   ice and sea-ice share 720 x 360 (0.5 deg).
// Nothing here knows any body, place, longitude or era name.

export const LEVEL_NAMES = ["OFF", "微", "弱", "中", "強", "極"];
// coastline and land smoothing ("ならし"): iterations of erode -> transport ->
// deposit, how much wave attack and river incision each iteration carries
// (rate), how often the shore is re-found (every; refresh = full wave-exposure
// and river pass), how far from the shore rivers cut (riverBand, cells) and
// how many land-smoothing sweeps (diffuse, at kappa) run spread over the
// iterations. Strength is measured on Mercury as the mean height change over
// the land against the previous engine's 極 (EVOLVE.md section 6): about
// 3x / 5x / 10x / 16x / 20x. Material is only moved, never made.
export const COAST_LEVELS = [null,
  { iterations: 40, rate: 1, every: 10, diffuse: 1, kappa: 0.02 },
  { iterations: 90, rate: 1, every: 10, diffuse: 3, kappa: 0.02 },
  { iterations: 160, rate: 1, every: 10, diffuse: 7, kappa: 0.02 },
  { iterations: 240, rate: 4, every: 4, refresh: 20, diffuse: 13, kappa: 0.02 },
  { iterations: 320, rate: 30, every: 3, refresh: 20, river: 2, diffuse: 20, kappa: 0.02 }];
// ice: model years of growth / melt / flow (50-year steps) and the ice grid
// (degrees; the 1-degree path exists but is unused: it made very cold ice
// thicker and was 4-5x slower). At a fixed temperature the ice reaches
// equilibrium by 中 (= the previous 極), so more years change nothing; 強 / 極
// add basal sliding (ice streams, `slide` = sliding factor) on grounded ice
// resting on land, which speeds flow and thins over-thick domes without
// growing ice in a warm climate (EVOLVE.md "Strength").
export const ICE_LEVELS = [null,
  { years: 5000, grid: 2 },
  { years: 30000, grid: 2 },
  { years: 80000, grid: 2 },
  { years: 80000, grid: 2, slide: 30 },
  { years: 80000, grid: 2, slide: 100 }];

const DEG = Math.PI / 180;
const RHO_I = 917, RHO_W = 1028, RHO_M = 3300;      // ice, sea water, mantle (kg/m3)
const SEC_YR = 3.156e7;

// ------------------------------------------------------------------ helpers
const rowLat = (j, h) => ((j + 0.5) / h - 0.5) * Math.PI;
function hash3(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
// smooth value noise in 3D, in [-1, 1]; seamless on the sphere because it is
// evaluated at the 3D point, not at lng/lat
function valueNoise(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const s = (t) => t * t * (3 - 2 * t);
  const u = s(fx), v = s(fy), w = s(fz);
  let r = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
    r += hash3(xi + dx, yi + dy, zi + dz, seed) * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
  }
  return r * 2 - 1;
}
export function seedOf(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
// bilinear sample of a south-first grid at fractional cell coordinates
function sampleGrid(a, w, h, fx, fy) {
  fy = Math.max(0, Math.min(h - 1, fy));
  const y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), wy = fy - y0;
  let x0 = Math.floor(fx); const wx = fx - x0;
  x0 = ((x0 % w) + w) % w; const x1 = (x0 + 1) % w;
  return (a[y0 * w + x0] * (1 - wx) + a[y0 * w + x1] * wx) * (1 - wy) + (a[y1 * w + x0] * (1 - wx) + a[y1 * w + x1] * wx) * wy;
}
// value of a coarse grid (cw x ch) at the centre of fine cell (i, j) of (fw x fh)
const coarseAt = (a, cw, ch, i, j, fw, fh) => sampleGrid(a, cw, ch, (i + 0.5) / fw * cw - 0.5, (j + 0.5) / fh * ch - 0.5);

// Mean of a sinusoidal year's positive excess over 0 (deg C):
// T(t) = mean + amp cos t  ->  (1/pi) (mean * th + amp * sin th), th = acos(-mean/amp)
export function positiveMean(mean, amp) {
  if (amp < 1e-6) return Math.max(0, mean);
  const th = Math.acos(Math.max(-1, Math.min(1, -mean / amp)));
  return (mean * th + amp * Math.sin(th)) / Math.PI;
}
// share of the year below `thr`
export function coldShare(mean, amp, thr = 0) {
  if (amp < 1e-6) return mean < thr ? 1 : 0;
  return Math.acos(Math.max(-1, Math.min(1, (mean - thr) / amp))) / Math.PI;
}

// Annual-mean and solstice daily-mean top-of-atmosphere insolation (W/m2)
// at a latitude for an obliquity -- the same geometry stage-respond.js uses.
function dailyInsolation(lat, dec) {
  const h0 = Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(dec))));
  return (1361 / Math.PI) * (h0 * Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.sin(h0));
}
function annualInsolation(lat, obl) {
  let s = 0;
  const n = 72;
  for (let k = 0; k < n; k++) s += dailyInsolation(lat, Math.asin(Math.sin(obl) * Math.sin((2 * Math.PI * (k + 0.5)) / n)));
  return s / n;
}

// Chamfer distance (m) from every cell to the nearest `target` cell, with
// east-west wrap; used for the distance to the sea.
function distanceTo(target, w, h, radius) {
  const d = new Float64Array(w * h), dy = (Math.PI * radius) / h, dx = new Float64Array(h);
  for (let j = 0; j < h; j++) dx[j] = Math.max(Math.cos(rowLat(j, h)), 0.02) * ((2 * Math.PI * radius) / w);
  for (let k = 0; k < d.length; k++) d[k] = target[k] ? 0 : Infinity;
  const relax = (j, i, jj, ii, wgt) => {
    if (jj < 0 || jj >= h) return;
    const o = d[jj * w + ((ii + w) % w)] + wgt;
    if (o < d[j * w + i]) d[j * w + i] = o;
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const dg = Math.hypot(dx[j], dy);
      relax(j, i, j, i - 1, dx[j]); relax(j, i, j - 1, i, dy); relax(j, i, j - 1, i - 1, dg); relax(j, i, j - 1, i + 1, dg);
    }
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
      const dg = Math.hypot(dx[j], dy);
      relax(j, i, j, i + 1, dx[j]); relax(j, i, j + 1, i, dy); relax(j, i, j + 1, i + 1, dg); relax(j, i, j + 1, i - 1, dg);
    }
  }
  for (let k = 0; k < d.length; k++) if (!Number.isFinite(d[k])) d[k] = 2e7;
  return d;
}

// Prevailing surface wind direction (unit east, north) the wind blows TOWARD,
// from the three-cell circulation every body in this app shares: easterlies
// within 30 deg of the equator and poleward of 60, westerlies between. A
// retrograde spin mirrors the zonal sense. No body or place names.
function windToward(latRad, spin) {
  const a = Math.abs(latRad) / DEG;
  const zonal = (a < 30 || a > 60 ? -1 : 1) * (spin < 0 ? -1 : 1);
  // the trades also blow toward the equator, the westerlies poleward
  const merid = (a < 30 ? -0.35 : a <= 60 ? 0.35 : -0.35) * Math.sign(latRad || 1);
  const l = Math.hypot(zonal, merid);
  return [zonal / l, merid / l];
}

// ================================================================== coastline
// Inputs: bed (Float32Array/Int16Array W x H, metres), sea level (m), radius (m),
// seaIce (Float32Array 720x360 share of the year, or null), temp/precip
// (180x90, C and mm/yr), level 1..5, seed (body id), spin (+1/-1).
//
// Per iteration (EVOLVE.md has the derivations):
//   exposure   fetch along 16 directions from each near-shore water cell,
//              weighted toward the prevailing wind (fetch-limited waves)
//   erosion    a land cell touching water retreats by a fraction
//                f = kE * E * liquid * (1 + 0.5 (wet sides - 1)) / (R (1 + h / 200 m))
//              of its height above the wave base (sea - 15 m), R the rock
//              resistance (relief + a fixed lithology field), h the cliff height
//              (Sunamura-type: retreat ~ wave force / rock strength, slower for
//              high cliffs that must shed more volume per metre)
//   transport  near-shore sediment moves along the shore toward the
//              down-drift side, Q ~ E sin 2theta (the CERC longshore form)
//   deposition shallow, sheltered water keeps sediment and builds up to 2 m
//              above sea level (beaches, spits, bay fills, tombolos); water
//              deeper than the closure depth takes it as a thin offshore layer
//   rivers     (every 10th iteration) flow routing over the land with
//              depressions filled, stream-power incision E ~ Q^0.5 S near the
//              coast only, the load delivered to the river mouth
//   smoothing  (spread over the iterations) weathering, frost and wind creep
//              as slope-dependent hillslope diffusion over the land and the
//              shallows: crater rims and scarps go first, crater floors and
//              lowlands fill; volume-exact exchange between neighbours
// Mass: every metre removed is put back somewhere; stats.balance reports it.
export function evolveCoast(opts) {
  const { bed: bed0, W, H, sea, radius, seaIce = null, temp = null, precip = null, level,
    seed = 1, spin = 1, onProgress = null, shouldStop = null } = opts;
  const plan = COAST_LEVELS[level] || null;
  const N = W * H;
  if (!plan) return { bed: Float32Array.from(bed0), stats: { iterations: 0 } };
  const iters = plan.iterations, rate = plan.rate, every = plan.every, refresh = plan.refresh || 10;
  const z = Float64Array.from(bed0);   // double precision so thin layers are not rounded away
  const dy = (Math.PI * radius) / H;
  const cosj = new Float64Array(H), dxj = new Float64Array(H), area = new Float64Array(H);
  for (let j = 0; j < H; j++) {
    cosj[j] = Math.cos(rowLat(j, H));
    dxj[j] = Math.max(cosj[j], 0.02) * ((2 * Math.PI * radius) / W);
    area[j] = dxj[j] * dy;
  }
  // ---- fixed fields: rock resistance and liquid-water share --------------
  const resist = new Float32Array(N);
  const lamb = [8, 16, 32].map((c) => c * dy);          // lithology wavelengths, in cells of this grid
  const amp = 0.9;
  for (let j = 0; j < H; j++) {
    const lat = rowLat(j, H), cl = Math.cos(lat), sl = Math.sin(lat);
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      // local relief over 3x3 (m): steep, high-relief ground (crater rims,
      // ridges) is taken as more resistant -- competent rock stands high
      let lo = Infinity, hi = -Infinity;
      for (let b = -1; b <= 1; b++) {
        const jj = Math.min(H - 1, Math.max(0, j + b));
        for (let a = -1; a <= 1; a++) { const v = bed0[jj * W + ((i + a + W) % W)]; if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      const relief = Math.min(1, (hi - lo) / 1500);
      const lng = ((i + 0.5) / W) * 2 * Math.PI;
      const px = cl * Math.cos(lng) * radius, py = cl * Math.sin(lng) * radius, pz = sl * radius;
      let n = 0, wsum = 0;
      for (let o = 0; o < lamb.length; o++) {
        const wt = 1 / (o + 1);
        n += wt * valueNoise(px / lamb[o], py / lamb[o], pz / lamb[o], seed + o * 7919);
        wsum += wt;
      }
      resist[k] = Math.exp(amp * (n / wsum) * 1.6) * (1 + 2.0 * relief);
    }
  }
  const W2 = 720, H2 = 360;
  const liq = new Float32Array(N).fill(1);
  if (seaIce) for (let j = 0; j < H; j++) {
    const row = Math.min(H2 - 1, Math.floor(((j + 0.5) / H) * H2)) * W2;
    for (let i = 0; i < W; i++) liq[j * W + i] = Math.max(0, 1 - seaIce[row + Math.floor(((i + 0.5) / W) * W2)]);
  }
  // runoff (m/yr of water) for the rivers: precipitation in the months above freezing
  const runoff = new Float32Array(N);
  let anyRunoff = false;
  if (precip && temp) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const P = coarseAt(precip, 180, 90, i, j, W, H), T = coarseAt(temp, 180, 90, i, j, W, H);
    const r = Math.max(0, P) / 1000 * (1 - coldShare(T, 12, 0)) * 0.5;
    runoff[j * W + i] = r; if (r > 0) anyRunoff = true;
  }

  const WAVE_BASE = 15, BERM = 2, CLIFF_REF = 200;
  const closure = 40;                    // depth (m) below which near-shore sediment is kept
  // `rate` is how much happens per iteration (EVOLVE.md "Strength"): wave
  // attack and river incision scale with it; transport and deposition are
  // fractions of what is in transit and need no scaling.
  const kE = 0.02 * rate, kQ = 0.6, kD = 0.12;
  const sed = new Float64Array(N);        // sediment in transit, metres over the cell
  const moved = new Float64Array(N);
  const E = new Float32Array(N);          // wave exposure of near-shore water cells
  const wet = new Uint8Array(N), near = new Uint8Array(N), mark = new Uint8Array(N), tmp = new Uint8Array(N);
  const landNear = new Uint8Array(N), wetNear = new Uint8Array(N);
  let band = new Int32Array(0);           // cells within 3 of the shore, raster order: the only place anything happens
  const frontTmp = new Int32Array(N); let front = frontTmp.subarray(0, 0);   // land cells with a water side
  const done = new Uint8Array(N);         // exposure computed since the last full pass
  const NB8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const nbIndex = (j, i, a, b) => { const jj = j + b; if (jj < 0 || jj >= H) return -1; return jj * W + ((i + a + W) % W); };
  // physical unit vector (east, north) of neighbour offset (a, b) at row j
  const nbDir = (j, a, b) => { const e = a * dxj[j], n = b * dy, l = Math.hypot(e, n); return [e / l, n / l, l]; };
  const DIRS = [];
  for (let j = 0; j < H; j++) DIRS.push(NB8.map(([a, b]) => nbDir(j, a, b)));
  const WIND = []; for (let j = 0; j < H; j++) WIND.push(windToward(rowLat(j, H), spin));

  let eroded = 0, depositedShore = 0, depositedDeep = 0, riverEroded = 0;
  const RAYS = 16, STEPS = 24;
  const fetchMax = Math.min(600e3, 0.25 * Math.PI * radius);
  const stepLen = fetchMax / STEPS;

  // Chebyshev dilation of `src` (0/1) by r cells (longitude wraps) into
  // `dst`, as two sliding-window counts
  function dilate(src, dst, r) {
    for (let j = 0; j < H; j++) {
      const o = j * W;
      let c = 0;
      for (let a = -r; a <= r; a++) c += src[o + ((a + W) % W)];
      for (let i = 0; i < W; i++) {
        tmp[o + i] = c > 0 ? 1 : 0;
        c += src[o + ((i + r + 1) % W)] - src[o + ((i - r + W) % W)];
      }
    }
    for (let i = 0; i < W; i++) {
      let c = 0;
      for (let b = 0; b <= r && b < H; b++) c += tmp[b * W + i];
      for (let j = 0; j < H; j++) {
        dst[j * W + i] = c > 0 ? 1 : 0;
        if (j + r + 1 < H) c += tmp[(j + r + 1) * W + i];
        if (j - r >= 0) c -= tmp[(j - r) * W + i];
      }
    }
  }
  function classify() {
    for (let k = 0; k < N; k++) { wet[k] = z[k] < sea ? 1 : 0; mark[k] = wet[k] ^ 1; }
    // near: water within 2 cells of land
    dilate(mark, near, 2);
    for (let k = 0; k < N; k++) near[k] &= wet[k];
    // band: within 3 cells of land and within 3 of water, plus anything carrying sediment
    dilate(mark, landNear, 3);
    dilate(wet, wetNear, 3);
    let n = 0;
    for (let k = 0; k < N; k++) if ((landNear[k] && wetNear[k]) || sed[k] > 0) n++;
    band = new Int32Array(n); n = 0;
    let nf = 0;
    for (let k = 0; k < N; k++) if ((landNear[k] && wetNear[k]) || sed[k] > 0) {
      band[n++] = k;
      if (!wet[k]) {
        const j = (k / W) | 0, i = k - j * W;
        if (wet[j * W + ((i + 1) % W)] || wet[j * W + ((i - 1 + W) % W)] || (j + 1 < H && wet[k + W]) || (j > 0 && wet[k - W])) frontTmp[nf++] = k;
      }
    }
    front = frontTmp.subarray(0, nf);
  }
  // per-ray constants (the same arithmetic as stepping with cos/sin each time)
  const RAY_E = new Float64Array(RAYS), RAY_N = new Float64Array(RAYS), RAY_UP = [];
  for (let r = 0; r < RAYS; r++) {
    const th = (2 * Math.PI * r) / RAYS;
    RAY_E[r] = Math.cos(th) * stepLen; RAY_N[r] = (Math.sin(th) * stepLen) / dy;
  }
  for (let j = 0; j < H; j++) {
    const wnd = WIND[j], wts = new Float64Array(RAYS);
    for (let r = 0; r < RAYS; r++) {
      const th = (2 * Math.PI * r) / RAYS;
      // waves reaching this cell travel opposite to the ray: they come from
      // the ray's far end; weight rays that look upwind
      const up = -(Math.cos(th) * wnd[0] + Math.sin(th) * wnd[1]);
      wts[r] = 0.35 + 0.65 * Math.max(0, up);
    }
    RAY_UP.push(wts);
  }
  function exposure(onlyMissing) {
    if (!onlyMissing) { E.fill(0); done.fill(0); }
    for (let q = 0; q < band.length; q++) {
      const k = band[q];
      if (!near[k] || done[k]) continue;
      done[k] = 1;
      const j = (k / W) | 0, i = k - j * W, wts = RAY_UP[j];
      let e = 0, wsum = 0;
      for (let r = 0; r < RAYS; r++) {
        const ceS = RAY_E[r], cnS = RAY_N[r], wgt = wts[r];
        let fi = i + 0.5, fj = j + 0.5, dist = 0;
        for (let s = 0; s < STEPS; s++) {
          const jr = Math.floor(fj);
          if (jr < 0 || jr >= H) { dist = fetchMax; break; }
          fi += ceS / dxj[jr]; fj += cnS;
          const jn = Math.floor(fj);
          if (jn < 0 || jn >= H) { dist = fetchMax; break; }
          let ii = Math.floor(fi) % W; if (ii < 0) ii += W;
          if (!wet[jn * W + ii]) break;
          dist += stepLen;
        }
        e += wgt * Math.sqrt(dist / fetchMax);
        wsum += wgt;
      }
      E[k] = (e / wsum) * liq[k];
    }
  }

  // ---- rivers: routing cache, refreshed with every reclassification -------
  const recv = new Int32Array(N), mouth = new Int32Array(N), qflow = new Float32Array(N), coastDist = new Uint16Array(N);
  const filled = new Float32Array(N), seen = new Uint8Array(N), heap = new Int32Array(N), orderAll = new Int32Array(N);
  let order = null;
  function route() {
    recv.fill(-1); mouth.fill(-1); qflow.fill(0); coastDist.fill(65535); seen.fill(0);
    let nOrder = 0, hn = 0;
    // binary heap keyed on filled height
    const push = (k) => {
      let c = hn++; const fk = filled[k];
      while (c > 0) { const p = (c - 1) >> 1, hp = heap[p]; if (filled[hp] <= fk) break; heap[c] = hp; c = p; }
      heap[c] = k;
    };
    const pop = () => {
      const top = heap[0], last = heap[--hn], fl = filled[last];
      let c = 0;
      for (;;) {
        const l = 2 * c + 1; if (l >= hn) break;
        const r = l + 1; const m = r < hn && filled[heap[r]] < filled[heap[l]] ? r : l;
        if (filled[heap[m]] >= fl) break;
        heap[c] = heap[m]; c = m;
      }
      if (hn > 0) heap[c] = last;
      return top;
    };
    for (let q = 0; q < band.length; q++) {
      const k = band[q];
      if (!wet[k]) continue;
      const j = (k / W) | 0, i = k - j * W;
      seen[k] = 1;
      for (let d = 0; d < 8; d++) { const n = nbIndex(j, i, NB8[d][0], NB8[d][1]); if (n >= 0 && !wet[n]) { filled[k] = sea; push(k); mouth[k] = k; coastDist[k] = 0; break; } }
    }
    while (hn) {
      const c = pop(), j = (c / W) | 0, i = c - j * W;
      if (!wet[c]) orderAll[nOrder++] = c;
      for (let d = 0; d < 8; d++) {
        const n = nbIndex(j, i, NB8[d][0], NB8[d][1]);
        if (n < 0 || seen[n] || wet[n]) continue;
        seen[n] = 1;
        filled[n] = Math.max(z[n], filled[c] + 1e-3);
        recv[n] = c; mouth[n] = mouth[c]; coastDist[n] = Math.min(65534, coastDist[c] + 1);
        push(n);
      }
    }
    for (let o = nOrder - 1; o >= 0; o--) {
      const c = orderAll[o], j = (c / W) | 0;
      qflow[c] += runoff[c] * area[j];
      if (recv[c] >= 0 && !wet[recv[c]]) qflow[recv[c]] += qflow[c];
    }
    // only cells near the coast with a real river are ever cut
    let n = 0;
    for (let o = 0; o < nOrder; o++) { const c = orderAll[o]; if (recv[c] >= 0 && coastDist[c] <= RIVER_BAND && qflow[c] >= QMIN) orderAll[n++] = c; }
    order = orderAll.subarray(0, n);
  }
  // Rivers gain only with the square root of `rate`: incision is limited by
  // carrying the load away and by the outlet's base level, and a linear gain
  // cut kilometre-deep gorges into steep coastal relief at the top levels.
  const riverRate = plan.river ?? Math.sqrt(rate);
  const RIVER_BAND = plan.riverBand || 14, kR = 8e-4 * riverRate, QMIN = 5e8, CUT_MAX = 10 * riverRate;    // m3/yr: only large rivers cut valleys
  function incise() {
    if (!order) return;
    for (let o = 0; o < order.length; o++) {
      const c = order[o], r = recv[c];
      const j = (c / W) | 0, i = c - j * W, jr = (r / W) | 0, ir = r - jr * W;
      const dist = Math.hypot((((ir - i + W + W / 2) % W) - W / 2) * dxj[j], (jr - j) * dy);
      const slope = Math.max(0, z[c] - Math.max(z[r], sea)) / dist;
      let cut = kR * Math.sqrt(qflow[c]) * slope * (coastDist[c] < 3 ? 1 : 0.7);
      cut = Math.min(cut, CUT_MAX, Math.max(0, z[c] - Math.max(z[r], sea) - 0.5));
      if (cut <= 0) continue;
      z[c] -= cut;
      const v = cut * area[j], m = mouth[c];
      riverEroded += v;
      if (m >= 0) sed[m] += v / area[(m / W) | 0];
      else z[c] += cut;   // no outlet: nothing moves
    }
  }

  // ---- land smoothing: weathering, frost and wind creep (hillslope diffusion)
  // A pair of neighbours exchanges q = kappa * dz of height, volume-exact
  // (what one cell loses the other gains, scaled by cell area), so this
  // moves material and never makes or destroys any. kappa grows with the
  // slope (nonlinear creep: rims and scarps go first) and with wetness and
  // freeze-thaw (precipitation; the share of the year near freezing), and is
  // set in grid cells, so a level smooths the same number of cells on every
  // body. Only ground above the wave base takes part: the deep sea floor is
  // left as it is, and what creeps off a shore settles in the shallows.
  const sweeps = plan.diffuse || 0, kap0 = plan.kappa || 0, SLOPE_C = 0.05, KMAX = 0.2;
  let crept = 0;
  const climF = new Float32Array(N).fill(1);
  if (sweeps && precip && temp) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const P = coarseAt(precip, 180, 90, i, j, W, H), T = coarseAt(temp, 180, 90, i, j, W, H);
    const frost = coldShare(T, 12, 0) * (1 - coldShare(T, 12, -15));     // share of the year freezing but not deep-frozen
    climF[j * W + i] = 0.45 + 0.4 * Math.min(1, Math.max(0, P) / 800) + 0.6 * frost;
  }
  const ewK = new Float64Array(H);
  for (let j = 0; j < H; j++) ewK[j] = (dy / dxj[j]) ** 2;
  const dzs = sweeps ? new Float64Array(N) : null;
  const floorZ = sea - WAVE_BASE;
  function diffuse(n) {
    for (let s = 0; s < n; s++) {
      dzs.fill(0);
      for (let j = 0; j < H; j++) {
        const o = j * W, aj = area[j], kew = kap0 * ewK[j], dx = dxj[j];
        const hasN = j + 1 < H, an = hasN ? area[j + 1] : 0, amin = Math.min(aj, an);
        for (let i = 0; i < W; i++) {
          const k = o + i, zk = z[k];
          // east neighbour (same row, same area)
          const e = o + (i + 1 === W ? 0 : i + 1), ze = z[e];
          if (zk >= floorZ || ze >= floorZ) {
            const d = zk - ze, sl = Math.abs(d) / dx;
            const kk = Math.min(KMAX, kew * (1 + (sl / SLOPE_C) ** 2) * 0.5 * (climF[k] + climF[e]));
            const q = kk * d; dzs[k] -= q; dzs[e] += q; crept += Math.abs(q) * aj;
          }
          if (hasN) {
            const nI = k + W, zn = z[nI];
            if (zk >= floorZ || zn >= floorZ) {
              const d = zk - zn, sl = Math.abs(d) / dy;
              const kk = Math.min(KMAX, kap0 * (1 + (sl / SLOPE_C) ** 2) * 0.5 * (climF[k] + climF[nI]));
              const v = kk * d * amin; dzs[k] -= v / aj; dzs[nI] += v / an; crept += Math.abs(v);
            }
          }
        }
      }
      for (let k = 0; k < N; k++) z[k] += dzs[k];
    }
  }
  let sweepDebt = 0;

  classify(); exposure(false);
  for (let it = 0; it < iters; it++) {
    if (sweeps) {
      sweepDebt += sweeps / iters;
      const nd = Math.floor(sweepDebt);
      if (nd > 0) { diffuse(nd); sweepDebt -= nd; }
    }
    if (shouldStop && shouldStop()) return null;
    if (it > 0 && it % every === 0) { classify(); exposure(it % refresh !== 0); }
    if (it % refresh === 0 && anyRunoff) route();
    // ---- erosion of land touching water
    for (let q = 0; q < front.length; q++) {
      const k = front[q];
      const j = (k / W) | 0, i = k - j * W;
      let eMax = 0, wetSides = 0, best = -1;
      for (let n4 = 0; n4 < 4; n4++) {
        const n = nbIndex(j, i, NB8[n4][0], NB8[n4][1]);
        if (n < 0 || !wet[n]) continue;
        wetSides++;
        if (E[n] >= eMax) { eMax = E[n]; best = n; }
      }
      if (!wetSides || eMax <= 0) continue;
      const h = Math.max(0, z[k] - sea);
      const f = Math.min(0.5, (kE * eMax * (1 + 0.5 * (wetSides - 1))) / (resist[k] * (1 + h / CLIFF_REF)));
      const drop = f * (z[k] - (sea - WAVE_BASE));
      if (drop <= 0) continue;
      z[k] -= drop;
      const v = drop * area[j];
      eroded += v;
      sed[best] += v / area[(best / W) | 0];
    }
    incise();
    // ---- alongshore transport, then deposition (sediment never leaves the band)
    for (let q = 0; q < band.length; q++) moved[band[q]] = 0;
    for (let q = 0; q < band.length; q++) {
      const k = band[q];
      if (sed[k] <= 0) continue;
      if (!wet[k]) { moved[k] += sed[k]; continue; }
      const j = (k / W) | 0, i = k - j * W, dirs = DIRS[j];
      // shore normal (toward land) from the land around the cell
      let ne = 0, nn = 0;
      for (let d = 0; d < 8; d++) { const n = nbIndex(j, i, NB8[d][0], NB8[d][1]); if (n >= 0 && !wet[n]) { ne += dirs[d][0]; nn += dirs[d][1]; } }
      const nl = Math.hypot(ne, nn);
      if (nl < 1e-6 || E[k] <= 0) { moved[k] += sed[k]; continue; }
      ne /= nl; nn /= nl;
      const wnd = WIND[j];
      const cosT = wnd[0] * ne + wnd[1] * nn;          // waves heading onto the shore
      const sinT = wnd[0] * -nn + wnd[1] * ne;          // along the tangent (-nn, ne)
      const frac = cosT > 0 ? Math.min(0.85, kQ * E[k] * 2 * Math.abs(sinT) * cosT) : 0;
      if (frac <= 0.01) { moved[k] += sed[k]; continue; }
      const te = Math.sign(sinT) * -nn, tn = Math.sign(sinT) * ne;
      let target = -1, bestDot = 0.3;
      for (let d = 0; d < 8; d++) {
        const n = nbIndex(j, i, NB8[d][0], NB8[d][1]);
        if (n < 0 || !wet[n]) continue;
        const dot = dirs[d][0] * te + dirs[d][1] * tn;
        if (dot > bestDot) { bestDot = dot; target = n; }
      }
      if (target < 0) { moved[k] += sed[k]; continue; }
      const go = sed[k] * frac;
      moved[target] += go * (area[j] / area[(target / W) | 0]);
      moved[k] += sed[k] - go;
    }
    for (let q = 0; q < band.length; q++) {
      const k = band[q]; sed[k] = moved[k];
      if (sed[k] <= 0) continue;
      const j = (k / W) | 0;
      const depth = sea - z[k];
      if (depth > closure) {
        // beyond the closure depth: a share settles as a thin offshore layer
        const d = sed[k] * 0.3; z[k] += d; sed[k] -= d; depositedDeep += d * area[j];
        continue;
      }
      // sediment builds above the sea only where it rests against land
      // (beaches, spits, tombolos grow out from the shore); a detached shoal
      // stays at least 1 m under water instead of popping up as an islet
      let top = sea - 1;
      { const j2 = j, i2 = k - j * W;
        for (let d = 0; d < 8; d++) { const n = nbIndex(j2, i2, NB8[d][0], NB8[d][1]); if (n >= 0 && z[n] >= sea) { top = sea + BERM; break; } } }
      const room = Math.max(0, top - z[k]);
      if (room <= 0) continue;
      const shelter = 1 - 0.75 * Math.min(1, E[k] * 1.5);
      const d = Math.min(room, sed[k] * Math.min(1, kD * (0.4 + shelter) * (1 + Math.max(0, closure - depth) / closure)));
      z[k] += d; sed[k] -= d; depositedShore += d * area[j];
    }
    if (onProgress) onProgress((it + 1) / iters);
  }
  // Whatever is still in transit settles: in place where the water is deep
  // enough to stay water (down to 5 m below sea level), and the remainder as
  // an even layer over the sea floor beyond the closure depth -- the
  // suspended load carried offshore. Mass is kept either way.
  let rest = 0, carry = 0, deepArea = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    if (sed[k] <= 0) continue;
    const d = Math.min(sed[k], Math.max(0, sea - 5 - z[k]));
    z[k] += d; rest += d * area[j];
    carry += (sed[k] - d) * area[j];
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (bed0[k] < sea - closure && z[k] < sea - closure) deepArea += area[j]; }
  if (carry > 0 && deepArea > 0) {
    const layer = carry / deepArea;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (bed0[k] < sea - closure && z[k] < sea - closure) z[k] += layer; }
    depositedDeep += carry;
  }
  // volume balance and how the coast changed
  let dv = 0, landGained = 0, landLost = 0, coast0 = 0, coast1 = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, a = area[j];
    dv += (z[k] - bed0[k]) * a;
    const l0 = bed0[k] >= sea, l1 = z[k] >= sea;
    if (l1 && !l0) landGained += a; if (l0 && !l1) landLost += a;
    const e = (j * W + ((i + 1) % W));
    if (l0 !== (bed0[e] >= sea)) coast0 += dy; if (l1 !== (z[e] >= sea)) coast1 += dy;
    if (j + 1 < H) { const nI = (j + 1) * W + i; if (l0 !== (bed0[nI] >= sea)) coast0 += dxj[j]; if (l1 !== (z[nI] >= sea)) coast1 += dxj[j]; }
  }
  const totalOut = eroded + riverEroded;
  return {
    bed: Float32Array.from(z),
    stats: {
      iterations: iters,
      erodedM3: totalOut, coastErodedM3: eroded, riverErodedM3: riverEroded, creptM3: crept,
      depositedShoreM3: depositedShore, depositedOffshoreM3: depositedDeep, settledInTransitM3: rest,
      balanceErrorM3: dv, balanceRelative: totalOut > 0 ? Math.abs(dv) / totalOut : 0,
      landGainedKm2: landGained / 1e6, landLostKm2: landLost / 1e6,
      coastLengthBeforeKm: coast0 / 1e3, coastLengthAfterKm: coast1 / 1e3,
    },
  };
}

// ================================================================== ice
// Inputs: bed (W x H, metres; the coastline result or the original),
// sea (manual sea level, m), temp/precip (180x90 at the current conditions,
// C and mm/yr), iceStart (720x360 thickness, m: the ice the stages show now),
// radius, gravity, obliquity (deg), cryo (rules.cryo: seasonal-range
// constants), level 1..5.
//
// On the 2-degree grid, every 50 model years:
//   surface temperature  T + dT_albedo * polar amplification
//                        - 6.5 K/km x (surface rise over the starting surface)
//   land / ice balance   snowfall (precipitation x share of the year below
//                        +1 C, reduced 5 %/K where colder -- less moisture)
//                        minus melt = 6 mm/(C day) x positive degree days of a
//                        sinusoidal year (degree-day model)
//   sea ice              conduction through the ice k (Tf - Ts)/h against the
//                        ocean heat flux (geothermal 0.087 W/m2 plus open-ocean
//                        heat that vanishes as the ocean freezes over); this is
//                        what limits a snowball's sea glaciers to ~1 km
//   flow                 shallow-ice approximation, n = 3, A = 1e-16 /Pa3/yr,
//                        q = -D grad(s), D = 2A(rho g)^3 H^5 |grad s|^2 / 5
//                        (diffusivity capped for stability on this grid)
//   grounding            floating where (sea - bed) rho_w > H rho_i
//   pack ice / shelves   pack ice drifts away within ~6 yr (longer as the
//                        ocean closes); shelves only over water < 1000 m
//   sea level            the liquid ocean holds the starting water less the
//                        ice above flotation (x rho_i/rho_w), solved over the
//                        real basin shape by bisection: water is conserved
//   isostasy             bed sinks toward rho_i/rho_m x grounded thickness,
//                        smoothed, e-folding 3000 yr; rises again as it melts
//   albedo feedback      dT = -dF / lambda, dF from the change in ice-covered
//                        area weighted by annual insolation (surface contrast
//                        land 0.30 / sea 0.35, half of it reaching the top of
//                        the atmosphere), lambda 1.9 W/m2/K
export function evolveIce(opts) {
  const { bed, W, H, sea, temp, precip, iceStart, seaIceShare = null, radius, gravity = 9.80665, obliquity = 23.44, cryo,
    level, onProgress = null, shouldStop = null } = opts;
  const plan = opts.plan ?? ICE_LEVELS[level] ?? { years: 0, grid: 2 };
  const years = opts.years ?? plan.years;
  const GW = Math.round(360 / plan.grid), GH = GW / 2, G = GW * GH, f8 = W / GW, fI = 720 / GW;
  const dt = plan.dt || 50, steps = Math.round(years / dt);
  const dy = (Math.PI * radius) / GH;
  const dx = new Float64Array(GH), area = new Float64Array(GH), amp = new Float64Array(GH), qw = new Float64Array(GH);
  const obl = Math.min(obliquity, 180 - obliquity) * DEG;
  let qMean = 0, aSum = 0;
  for (let j = 0; j < GH; j++) {
    const lat = rowLat(j, GH), c = Math.cos(lat);
    dx[j] = Math.max(c, 0.02) * ((2 * Math.PI * radius) / GW);
    area[j] = Math.cos(lat) * ((2 * Math.PI * radius) / GW) * dy;
    amp[j] = 1 + (cryo.polarAmplification ?? 0.8) * (Math.sin(lat) ** 2 - 1 / 3);
    qw[j] = annualInsolation(lat, obl);
    qMean += qw[j] * area[j]; aSum += area[j];
  }
  qMean /= aSum;
  aSum *= GW;                                         // whole-globe area
  // bedrock and starting ice on the 2-degree grid
  const b0 = new Float64Array(G), Hs = new Float64Array(G);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    let s = 0;
    for (let b = 0; b < f8; b++) for (let a = 0; a < f8; a++) s += bed[(j * f8 + b) * W + i * f8 + a];
    b0[j * GW + i] = s / (f8 * f8);
    let h = 0;
    for (let b = 0; b < fI; b++) for (let a = 0; a < fI; a++) h += iceStart[(j * fI + b) * 720 + i * fI + a];
    Hs[j * GW + i] = h / (fI * fI);
  }
  // Climate on the ice grid. The stage fields are 2-degree; on the 2-degree
  // grid they are used as they are. On a finer grid they are interpolated and
  // the temperature is moved to each cell's own surface height with the
  // lapse rate (6.5 K/km), so a range the 2-degree mean flattened is as cold
  // on its crests as its height says. Precipitation is only interpolated.
  const onGrid = (src, base) => {
    if (GW === 180) return src;
    const out = new Float64Array(G);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const k = j * GW + i;
      out[k] = coarseAt(src, 180, 90, i, j, GW, GH) + (base ? -0.0065 * (surfFine[k] - coarseAt(surfCoarse, 180, 90, i, j, GW, GH)) : 0);
    }
    return out;
  };
  let surfFine = null, surfCoarse = null;
  if (GW !== 180) {
    surfFine = new Float64Array(G); surfCoarse = new Float32Array(180 * 90);
    for (let k = 0; k < G; k++) surfFine[k] = Math.max(b0[k], sea) + Hs[k];
    const g2 = W / 180, f2 = 720 / 180;
    for (let j = 0; j < 90; j++) for (let i = 0; i < 180; i++) {
      let sb = 0, sh = 0;
      for (let b = 0; b < g2; b++) for (let a = 0; a < g2; a++) sb += Math.max(bed[(j * g2 + b) * W + i * g2 + a], sea);
      for (let b = 0; b < f2; b++) for (let a = 0; a < f2; a++) sh += iceStart[(j * f2 + b) * 720 + i * f2 + a];
      surfCoarse[j * 180 + i] = sb / (g2 * g2) + sh / (f2 * f2);
    }
  }
  const Tg = onGrid(temp, true), Pg = onGrid(precip, false);
  // seasonal half-range from the cryosphere rules (insolation contrast and distance to sea)
  const land0 = new Uint8Array(G); for (let k = 0; k < G; k++) land0[k] = b0[k] >= sea ? 1 : 0;
  const dSeaDist = distanceTo(land0.map((v) => 1 - v), GW, GH, radius);
  const half = new Float64Array(G);
  for (let j = 0; j < GH; j++) {
    const lat = rowLat(j, GH);
    const dQ = Math.abs(dailyInsolation(lat, obl) - dailyInsolation(lat, -obl));
    for (let i = 0; i < GW; i++) {
      const k = j * GW + i, d = dSeaDist[k];
      const r = land0[k]
        ? cryo.rangePerWm2 * dQ * (cryo.rangeCoastShare + (1 - cryo.rangeCoastShare) * (1 - Math.exp(-d / (cryo.rangeCoastKm * 1000))))
        : cryo.rangeSeaPerWm2 * dQ;
      half[k] = r / 2;
    }
  }
  const smooth = (src, out, passes = 2) => {
    let a = src, b = out;
    for (let p = 0; p < passes; p++) {
      const t = new Float64Array(G);
      for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
        let s = 0, n = 0;
        for (let bb = -1; bb <= 1; bb++) { const jj = j + bb; if (jj < 0 || jj >= GH) continue; for (let aa = -1; aa <= 1; aa++) { s += a[jj * GW + ((i + aa + GW) % GW)]; n++; } }
        t[j * GW + i] = s / n;
      }
      a = t;
    }
    b.set(a); return b;
  };
  const Hc = Float64Array.from(Hs);
  const groundedThick = (k, bk, s) => (bk >= s || (s - bk) * RHO_W < Hc[k] * RHO_I ? Hc[k] : 0);
  // starting isostatic state: today's bedrock already carries today's ice
  const w0 = smooth(Float64Array.from({ length: G }, (_, k) => (RHO_I / RHO_M) * (b0[k] >= sea || (sea - b0[k]) * RHO_W < Hs[k] * RHO_I ? Hs[k] : 0)), new Float64Array(G));
  const w = Float64Array.from(w0);
  const bk = (k) => b0[k] + w0[k] - w[k];
  let s = sea;
  const surface = (k) => { const b = bk(k); return b >= s || (s - b) * RHO_W < Hc[k] * RHO_I ? b + Hc[k] : s + Hc[k] * (1 - RHO_I / RHO_W); };
  const surf0 = Float64Array.from({ length: G }, (_, k) => Math.max(b0[k], sea) + (b0[k] >= sea ? Hs[k] : 0));
  // the ice-covered state at the start, for the albedo feedback and sea level
  const iceCover = (k) => (Hc[k] > 1 ? 1 : 0);
  const aboveFlotation = (k) => { const b = bk(k); return b >= s ? Hc[k] : Math.max(0, Hc[k] - ((s - b) * RHO_W) / RHO_I); };
  let vAF0 = 0, landIce0 = 0, seaIce0 = 0;
  for (let k = 0; k < G; k++) {
    const j = Math.floor(k / GW);
    vAF0 += aboveFlotation(k) * area[j];
    if (Hc[k] > 1) { if (b0[k] >= sea) landIce0 += area[j] * qw[j]; else seaIce0 += area[j] * qw[j]; }
  }
  // the liquid water there is to start with (for the bisection above and to
  // limit accumulation: snow can only come from water the ocean still has)
  let minBed = Infinity, water0 = 0, waterLeft = 1;
  for (let k = 0; k < G; k++) { minBed = Math.min(minBed, b0[k]); if (b0[k] < sea) water0 += (sea - b0[k]) * area[Math.floor(k / GW)]; }
  // Ice-albedo feedback. DALPHA_* are surface albedo contrasts (ice/snow vs
  // bare ground or open water); only part of a surface change reaches the top
  // of the atmosphere because clouds and the air above already reflect much
  // of the sunlight (surface albedo kernels give roughly 0.4-0.6 of the
  // surface change; Donohoe & Battisti 2011, Soden et al. 2008), so
  // ATMOS_PASS = 0.5. LAMBDA: the restoring feedback without the albedo term
  // (Planck + water vapour + lapse rate, about 1.9 W/m2/K).
  const PACK_RESIDENCE_YR = 6, SHELF_MAX_DEPTH_M = 1000, NB4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const LAMBDA = 1.9, DALPHA_LAND = 0.30, DALPHA_SEA = 0.35, ATMOS_PASS = globalThis.__AK_PASS ?? 0.5;
  const A_GLEN = 1e-16, rhoG = RHO_I * gravity, C_D = (2 * A_GLEN * rhoG ** 3) / 5;
  // basal sliding (Weertman, m = 3): u_b = C_S tau_b^3 where the bed is at the
  // melting point, taken as thick ice (insulated base) ramping in over
  // 1000-2000 m; flux u_b H gives a diffusivity C_S (rho g)^3 H^4 |grad s|^2.
  // Only between cells whose bed is above the sea (marine margins would
  // otherwise advance and ground), and never in the base-climate bias
  // measurement below (slideOn), so sliding is a real change of the ice,
  // not something the anomaly correction pays back as extra snow.
  const SLIDE = plan.slide || 0, C_S = SLIDE * (2 * A_GLEN * 2000) / 5;
  const C_SR = C_S * rhoG ** 3;
  let slideOn = true;
  const slideD = (h) => { if (!SLIDE || !slideOn || h <= 1000) return 0; const h2 = h * h; return C_SR * h2 * h2 * Math.min(1, (h - 1000) / 1000); };
  const K_ICE = 2.2, L_F = 3.34e5, TF = -1.8, F_GEO = 0.087, F_OCEAN = 8, LAPSE = 0.0065, DDF = 0.006;
  let dTfb = 0, oceanArea = 0, seaIceFrac = 0, openOcean = 1, openOcean0 = -1;
  const fluxE = new Float64Array(G), fluxN = new Float64Array(G), outSum = new Float64Array(G);
  const sv = new Float64Array(G);

  function feedbackAndSea() {
    let land = 0, seaI = 0, vAF = 0, ocean = 0, oceanIce = 0;
    for (let k = 0; k < G; k++) {
      const j = Math.floor(k / GW), b = bk(k), a = area[j];
      const grounded = b >= s || (s - b) * RHO_W < Hc[k] * RHO_I;
      if (Hc[k] > 1) { if (b >= s) land += a * qw[j]; else seaI += a * qw[j]; }
      vAF += aboveFlotation(k) * a;
      if (b < s && !grounded) { ocean += a; if (Hc[k] > 0.5) oceanIce += a; }
      else if (b < s) ocean += a;
    }
    oceanArea = ocean; seaIceFrac = ocean > 0 ? oceanIce / ocean : 1;
    openOcean = Math.max(0, ocean - oceanIce);
    if (openOcean0 < 0) openOcean0 = Math.max(1, openOcean);
    const dF = -ATMOS_PASS * ((land - landIce0) * DALPHA_LAND + (seaI - seaIce0) * DALPHA_SEA) / aSum;   // W/m2 (qw already W/m2)
    const target = dF / LAMBDA;
    dTfb += (target - dTfb) * 0.25;
    // Sea level: the liquid ocean must hold the starting water less what the
    // ice above flotation has taken out of it. Solved by bisection over the
    // real basin shape (so a large drop accounts for the shrinking ocean and
    // the ocean can at most run dry -- water is conserved, never created).
    const want = water0 - ((vAF - vAF0) * RHO_I) / RHO_W;
    const held = (lvl) => { let v = 0; for (let kk = 0; kk < G; kk++) { const d = lvl - bk(kk); if (d > 0) v += d * area[Math.floor(kk / GW)]; } return v; };
    if (want <= 0) { s = minBed; waterLeft = 0; }
    else {
      let lo = minBed, hi = sea + 2000;
      for (let it = 0; it < 32; it++) { const mid = 0.5 * (lo + hi); if (held(mid) > want) hi = mid; else lo = mid; }
      s = 0.5 * (lo + hi); waterLeft = want / water0;
    }
    if (opts.debug) opts.debug({ land: land / aSum, seaI: seaI / aSum, land0: landIce0 / aSum, sea0: seaIce0 / aSum, vAF, vAF0, s, dTfb, ocean });
  }

  // ---- one cell's surface (and, if floating, basal) mass balance, m ice / yr
  function balance(k, j, T0, P0, dTf, b, floating) {
    const lapse = -LAPSE * (sv[k] - surf0[k]);
    const dLocal = dTf * amp[j] + lapse;
    const T = T0 + dLocal, A = half[k];
    // colder air holds less water (about 5 %/K); warmer, a little more
    const P = Math.max(0, P0) * Math.exp(0.05 * Math.min(0, dLocal)) * (dLocal > 0 ? Math.min(1.5, Math.exp(0.02 * dLocal)) : 1);
    // Snowfall needs open water to evaporate from: it scales with the open
    // share of the ocean (1 at the start, falling to a 5 % floor of
    // sublimation-fed snow when the ocean is iced over) and stops if the
    // ocean itself is running out.
    const supply = openOcean0 > 0 ? (0.05 + 0.95 * Math.min(1, openOcean / openOcean0)) * Math.min(1, waterLeft / 0.2) : 1;
    const snow = (P / 1000) * coldShare(T, A, 1) * (RHO_W / RHO_I) * supply;
    const melt = DDF * 365 * positiveMean(T, A) * (RHO_W / RHO_I);
    let dh = snow - melt;
    if (b < s && floating) {
      // floating ice: conduction through the ice (year-mean of a sinusoidal
      // year, so winter growth counts) against the ocean heat flux
      // The conductive part is c / h (m/yr); it is returned in condC and
      // integrated implicitly by the caller (an explicit step would overshoot
      // thin ice by metres per step).
      const Fo = F_GEO + F_OCEAN * (1 - seaIceFrac) ** 2;
      condC = ((K_ICE * positiveMean(TF - T, A)) / (RHO_I * L_F)) * SEC_YR;
      dh -= (Fo / (RHO_I * L_F)) * SEC_YR;
    } else condC = 0;
    return dh;
  }
  let condC = 0;
  // h' = h + dt (m + c / h') solved exactly for h' >= 0
  const growImplicit = (h, m, c, step) => {
    const p = h + step * m;
    if (c <= 0) return Math.max(0, p);
    return (p + Math.sqrt(p * p + 4 * step * c)) / 2;
  };
  const isFloating = (k, b) => b < s && (s - b) * RHO_W >= Hc[k] * RHO_I;
  // ---- the shallow-ice flow: net volume change per cell (m3/yr) into `net`
  const net = new Float64Array(G), speed = new Float64Array(G);
  let wantSpeed = false;
  function flow(limitDt) {
    for (let k = 0; k < G; k++) sv[k] = surface(k);
    fluxE.fill(0); fluxN.fill(0);
    for (let j = 0; j < GH; j++) {
      // stability: the diffusivity a face may carry is limited by the narrower
      // real cell width it feeds (polar cells are narrow), not by the grid step
      const dxe = Math.max(dx[j], 0.5 * dy), dmaxE = (0.2 * dxe * (area[j] / dy)) / dt;
      for (let i = 0; i < GW; i++) {
        const k = j * GW + i, e = j * GW + ((i + 1) % GW);
        const He = 0.5 * (Hc[k] + Hc[e]);
        if (He > 1) {
          const g = (sv[e] - sv[k]) / dxe;
          const D = Math.min(dmaxE, (C_D * He ** 5 + (bk(k) >= s && bk(e) >= s ? slideD(He) : 0)) * g * g);
          fluxE[k] = -D * g * dy;                           // m3/yr through the east face
        }
        if (j + 1 < GH) {
          const n = (j + 1) * GW + i, Hn = 0.5 * (Hc[k] + Hc[n]);
          if (Hn > 1) {
            const g = (sv[n] - sv[k]) / dy;
            const face = 0.5 * (dx[j] + dx[j + 1]);
            const dmaxN = (0.2 * dy * Math.min(area[j], area[j + 1])) / face / dt;
            const D = Math.min(dmaxN, (C_D * Hn ** 5 + (bk(k) >= s && bk(n) >= s ? slideD(Hn) : 0)) * g * g);
            fluxN[k] = -D * g * face;
          }
        }
      }
    }
    if (limitDt) {
      // limit outflow so no cell goes below zero
      for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
        const k = j * GW + i, wI = j * GW + ((i - 1 + GW) % GW), sI = (j - 1) * GW + i;
        let o = Math.max(0, fluxE[k]) + Math.max(0, -fluxE[wI]) + Math.max(0, fluxN[k]);
        if (j > 0) o += Math.max(0, -fluxN[sI]);
        outSum[k] = o;
      }
      const scale = (k) => { const avail = Hc[k] * area[Math.floor(k / GW)]; const o = outSum[k] * limitDt; return o > avail && o > 0 ? avail / o : 1; };
      for (let k = 0; k < G; k++) {
        const e = Math.floor(k / GW) * GW + (((k % GW) + 1) % GW);
        fluxE[k] *= fluxE[k] > 0 ? scale(k) : scale(e);
        if (Math.floor(k / GW) + 1 < GH) { const n = k + GW; fluxN[k] *= fluxN[k] > 0 ? scale(k) : scale(n); }
      }
    }
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const k = j * GW + i, wI = j * GW + ((i - 1 + GW) % GW);
      let v = fluxE[wI] - fluxE[k] - fluxN[k];
      if (j > 0) v += fluxN[(j - 1) * GW + i];
      net[k] = v;
    }
    if (wantSpeed) {
      // depth-mean ice speed (m/yr) of each cell from its four face fluxes
      for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
        const k = j * GW + i;
        if (Hc[k] <= 1) { speed[k] = 0; continue; }
        const wI = j * GW + ((i - 1 + GW) % GW);
        const ue = 0.5 * (fluxE[k] + fluxE[wI]) / (Hc[k] * dy);
        const fN = j + 1 < GH ? fluxN[k] : 0, fS = j > 0 ? fluxN[(j - 1) * GW + i] : 0;
        const un = 0.5 * (fN + fS) / (Hc[k] * dx[j]);
        speed[k] = Math.hypot(ue, un);
      }
    }
  }
  // ---- calving: floating ice next to open water breaks off (e-folding 500 yr)
  const CALVE_YR = 500;
  const calving = (k, j, i) => {
    for (const [a, bb] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jj = j + bb; if (jj < 0 || jj >= GH) continue;
      const n = jj * GW + ((i + a + GW) % GW);
      if (Hc[n] <= 1 && bk(n) < s) return Hc[k] / CALVE_YR;
    }
    return 0;
  };

  // ---- bias removal ("anomaly forcing"). A 2-degree ice model cannot hold a
  // real ice sheet exactly steady: its slopes are smoothed, so it gains or
  // loses ice even in the climate that made it. The tendency of the starting
  // ice in the body's BASE climate (the adopted stage fields at sea 0 m and
  // the base mean temperature) is measured once and subtracted wherever that
  // ice still stands, so only the departure from the base climate changes it.
  // Computed from this body's own fields; no place or body is named.
  const corr = new Float64Array(G), corrIceFree = new Uint8Array(G);
  {
    const Tb = onGrid(opts.baseTemp || temp, true), Pb = onGrid(opts.basePrecip || precip, false), Ib = opts.baseIce || iceStart;
    const keep = Float64Array.from(Hc);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      let h = 0;
      for (let b = 0; b < fI; b++) for (let a = 0; a < fI; a++) h += Ib[(j * fI + b) * 720 + i * fI + a];
      Hc[j * GW + i] = h / (fI * fI);
    }
    for (let k = 0; k < G; k++) sv[k] = surface(k);
    const s0 = s; s = 0;
    slideOn = false; flow(0); slideOn = true;
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const k = j * GW + i, b = b0[k];
      // (open sea is included: sea ice that grounds on a shallow shelf and is
      // fed by snow is the same base-climate bias; it only applies once grounded)
      if (Hc[k] > 1 && isFloating(k, b)) continue;
      const t = balance(k, j, Tb[k], Pb[k], 0, b, false) + (Hc[k] > 1 ? net[k] / area[j] : 0);
      // ice-free ground only carries a correction where the base climate would
      // (wrongly) grow ice on it
      corr[k] = Hc[k] > 1 ? Math.max(-3, Math.min(3, t)) : Math.max(0, Math.min(3, t));
      corrIceFree[k] = Hc[k] > 1 ? 0 : 1;
    }
    // sea ice: 300 years in the base climate so the seasonal pack exists
    // before anything is measured
    for (let st = 0; st < 6; st++) for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const k = j * GW + i;
      if (b0[k] >= 0 || Hs[k] > 1) continue;
      const m = balance(k, j, Tb[k], Pb[k], 0, b0[k], true);
      Hc[k] = growImplicit(Hc[k], m, condC, dt);
    }
    // the albedo baseline is the base climate's own ice
    landIce0 = 0; seaIce0 = 0;
    for (let k = 0; k < G; k++) {
      const j = Math.floor(k / GW);
      if (Hc[k] > 1) { if (b0[k] >= 0) landIce0 += area[j] * qw[j]; else seaIce0 += area[j] * qw[j]; }
    }
    const seaIceSpun = Float64Array.from(Hc);
    s = s0; Hc.set(keep);
    for (let k = 0; k < G; k++) if (b0[k] < sea && Hs[k] <= 1) Hc[k] = seaIceSpun[k];
  }

  for (let step = 0; step < steps; step++) {
    if (shouldStop && step % 20 === 0 && shouldStop()) return null;
    if (step % 10 === 0) {
      feedbackAndSea();
      // isostasy toward the smoothed equilibrium of the grounded load
      const eq = new Float64Array(G);
      for (let k = 0; k < G; k++) eq[k] = (RHO_I / RHO_M) * groundedThick(k, bk(k), s);
      smooth(eq, eq);
      const r = Math.min(1, (10 * dt) / 3000);
      for (let k = 0; k < G; k++) w[k] += (eq[k] - w[k]) * r;
    }
    for (let k = 0; k < G; k++) sv[k] = surface(k);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const k = j * GW + i, b = bk(k), fl = isFloating(k, b);
      let dh = balance(k, j, Tg[k], Pg[k], dTfb, b, fl);
      if ((Hc[k] > 1 || corrIceFree[k]) && !fl) dh -= corr[k];
      if (fl && Hc[k] > 1) dh -= calving(k, j, i);
      Hc[k] = fl ? growImplicit(Hc[k], dh, condC, dt) : Math.max(0, Hc[k] + dh * dt);
      // Pack ice drifts: winds and currents carry it out of where it formed
      // within a few years (Arctic residence ~3-7 yr; Rigor & Wallace 2004),
      // so floating ice not held by grounded ice cannot thicken for
      // millennia. It is held to what grows in one residence time. With the
      // ocean closing over there is nowhere to drift to, and the residence
      // time lengthens with the shrinking open share (a snowball's sea
      // glaciers then thicken by snow and flow, as they should).
      if (fl && Hc[k] > 0) {
        let held = false;
        for (const [di, dj] of NB4) {
          const jj = j + dj; if (jj < 0 || jj >= GH) continue;
          const kk = jj * GW + ((i + di + GW) % GW);
          if (Hc[kk] > 1 && !isFloating(kk, bk(kk))) { held = true; break; }
        }
        // Ice shelves (floating ice fed by grounded ice) survive only over
        // shallow water: over the deep ocean they thin by basal melt and break
        // up at the front within one grid cell (real shelves rest over
        // continental shelves, rarely deeper than ~1 km of water). Ice that
        // flows past that edge calves away; it never grounds in the abyss.
        if (held && s - b > SHELF_MAX_DEPTH_M) held = false;
        if (!held) {
          const open = openOcean0 > 0 ? Math.max(0.01, Math.min(1, openOcean / openOcean0)) : 1;
          const cap = growImplicit(0, Math.max(0, dh), condC, PACK_RESIDENCE_YR / open);
          if (Hc[k] > cap) Hc[k] = cap;
        }
      }
      if (opts.probe === k && step % 4 === 0) opts.debug?.({ step, H: Hc[k], dh, condC, fl, b, s, sv: sv[k], seaIceFrac, net: net[k] / area[j] });
    }
    flow(dt);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { const k = j * GW + i; Hc[k] = Math.max(0, Hc[k] + (net[k] * dt) / area[j]); }
    if (onProgress && step % 20 === 0) onProgress((step + 1) / steps);
  }
  feedbackAndSea();
  // ice speed at the end state (one flow evaluation, no time step)
  wantSpeed = true; flow(0); wantSpeed = false;
  let vMax = 0, vSum = 0, vArea = 0, fastArea = 0;
  for (let k = 0; k < G; k++) {
    if (Hc[k] <= 100 || isFloating(k, bk(k))) continue;
    const a = area[Math.floor(k / GW)];
    vMax = Math.max(vMax, speed[k]); vSum += speed[k] * a; vArea += a;
    if (speed[k] > 100) fastArea += a;
  }

  // ---- back to the display grids
  const iceH = new Float32Array(720 * 360), iceKind = new Uint8Array(720 * 360);
  const depression = new Float32Array(W * H);
  const wd = Float64Array.from({ length: G }, (_, k) => w[k] - w0[k]);   // extra sinking (+) or rebound (-)
  const Hf = new Float32Array(G); for (let k = 0; k < G; k++) Hf[k] = Hc[k];
  if (opts.debug && opts.probe !== undefined) { const pj = Math.floor(opts.probe / GW), pi = opts.probe % GW; for (let b = -2; b <= 2; b++) opts.debug({ row: pj + b, H: [-2, -1, 0, 1, 2].map((a) => Math.round(Hc[(pj + b) * GW + pi + a])), bed: [-2, -1, 0, 1, 2].map((a) => Math.round(b0[(pj + b) * GW + pi + a])), corr: [-2, -1, 0, 1, 2].map((a) => +corr[(pj + b) * GW + pi + a].toFixed(2)) }); }
  const wdf = new Float32Array(wd);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) depression[j * W + i] = coarseAt(wdf, GW, GH, i, j, W, H);
  let maxH = 0, landIceArea = 0, marineArea = 0, floatArea = 0, oceanA = 0, frozenToBottom = 0, liquidOceanArea = 0;
  for (let j = 0; j < 360; j++) {
    const cell = Math.cos(rowLat(j, 360)) * ((2 * Math.PI * radius) / 720) * ((Math.PI * radius) / 360);
    for (let i = 0; i < 720; i++) {
      const k = j * 720 + i;
      let b = 0;
      for (let bb = 0; bb < 2; bb++) for (let aa = 0; aa < 2; aa++) { const q = (j * 2 + bb) * W + i * 2 + aa; b += bed[q] - depression[q]; }
      b /= 4;
      const h = Math.max(0, coarseAt(Hf, GW, GH, i, j, 720, 360));
      if (b < s) oceanA += cell;
      if (h < 1) { if (b < s) liquidOceanArea += cell; continue; }
      iceH[k] = h;
      if (b >= s) { iceKind[k] = 1; landIceArea += cell; }
      else if ((s - b) * RHO_W < h * RHO_I) { iceKind[k] = 2; marineArea += cell; if (h >= (s - b) - 1) frozenToBottom += cell; }
      else { iceKind[k] = 3; floatArea += cell; liquidOceanArea += cell; }   // water stays liquid under floating ice
      if (h > maxH) maxH = h;
    }
  }
  let vol = 0; for (let k = 0; k < G; k++) vol += Hc[k] * area[Math.floor(k / GW)];
  return {
    iceH, iceKind, depression, seaLevel: s, dSea: s - sea, dTfb,
    stats: {
      years, dTfb, dSea: s - sea, iceVolumeKm3: vol / 1e9, maxThicknessM: maxH,
      // grounded ice thicker than 100 m: mean and fastest depth-mean speed, and
      // the area flowing faster than 100 m/yr (ice streams)
      meanSpeedMYr: vArea > 0 ? vSum / vArea : 0, maxSpeedMYr: vMax, fastFlowKm2: fastArea / 1e6,
      landIceKm2: landIceArea / 1e6, groundedMarineKm2: marineArea / 1e6, floatingKm2: floatArea / 1e6,
      oceanKm2: oceanA / 1e6, oceanIceShare: oceanA > 0 ? (floatArea + marineArea) / oceanA : 0,
      // ice resting on the sea floor where the sea was shallow; the rest of the ocean is liquid beneath its ice
      frozenToBottomShareOfOcean: oceanA > 0 ? frozenToBottom / oceanA : 0,
      liquidUnderIceOrOpenShare: oceanA > 0 ? liquidOceanArea / oceanA : 0,
      snowball: oceanA > 0 && (floatArea + marineArea) / oceanA > 0.97,
    },
  };
}

// ================================================================== driver
// Share of the year the air over the sea is below the sea-ice threshold, as
// stage-respond.js computes it (0.5-degree grid). Used for the waves' liquid
// share and nothing else.
export function seaIceShareFrom(temp, bed, W, cryo, obliquity, sea) {
  const obl = Math.min(obliquity, 180 - obliquity) * DEG, out = new Float32Array(720 * 360), f = W / 720;
  for (let j = 0; j < 360; j++) {
    const lat = rowLat(j, 360), rng = cryo.rangeSeaPerWm2 * Math.abs(dailyInsolation(lat, obl) - dailyInsolation(lat, -obl));
    for (let i = 0; i < 720; i++) {
      if (bed[(j * f) * W + i * f] >= sea) continue;
      const t = coarseAt(temp, 180, 90, i, j, 720, 360);
      out[j * 720 + i] = coldShare(t, rng / 2, cryo.seaIceAirC);
    }
  }
  return out;
}

// One request: the coastline first (on the original bedrock), then the ice
// on the coastline's result. Everything the result depends on is in `input`,
// so the same input always gives the same result.
//   input: { bed (Int16Array 1440x720, the body's original bedrock),
//     baseTemp, basePrecip (180x90 at the base conditions), baseIce (720x360),
//     dT (mean-temperature offset, K), sea (manual sea level, m),
//     radius, gravity, obliquity, spin, cryo, precipPerK, polarAmplification,
//     coast: { level }, ice: { level }, seed }
export function runEnvironment(input, onProgress = null, shouldStop = null) {
  const W = 1440, H = 720, t0 = Date.now();
  const amp = (j) => 1 + (input.polarAmplification ?? 0.8) * (Math.sin(rowLat(j, 90)) ** 2 - 1 / 3);
  const temp = Float32Array.from(input.baseTemp, (v, k) => v + input.dT * amp(Math.floor(k / 180)));
  const precip = Float32Array.from(input.basePrecip, (v) => v * Math.exp((input.precipPerK ?? 0.02) * input.dT));
  const cL = input.coast?.level || 0, iL = input.ice?.level || 0;
  const share = (cL ? 1 : 0) + (iL ? 1 : 0) || 1;
  let done = 0;
  const prog = (f) => onProgress && onProgress((done + f) / share);
  let bed = input.bed, coastStats = null;
  if (cL) {
    const seaIce = seaIceShareFrom(temp, input.bed, W, input.cryo, input.obliquity, input.sea);
    const r = evolveCoast({ bed: input.bed, W, H, sea: input.sea, radius: input.radius, seaIce, temp, precip,
      level: cL,
      seed: input.seed ?? 1, spin: input.spin ?? 1, onProgress: prog, shouldStop });
    if (!r) return null;
    bed = r.bed; coastStats = r.stats; done++;
  }
  let ice = null;
  if (iL) {
    ice = evolveIce({ bed, W, H, sea: input.sea, temp, precip, iceStart: input.baseIce,
      baseTemp: input.baseTemp, basePrecip: input.basePrecip, baseIce: input.baseIce,
      radius: input.radius, gravity: input.gravity, obliquity: input.obliquity, cryo: input.cryo,
      level: iL, onProgress: prog, shouldStop });
    if (!ice) return null;
  }
  // final bedrock: the coastline's result, pressed down (or lifted) by the ice load
  const outBed = Float32Array.from(bed);
  if (ice) for (let k = 0; k < outBed.length; k++) outBed[k] -= ice.depression[k];
  return {
    bed: cL || iL ? outBed : null,
    iceH: ice ? ice.iceH : null, iceKind: ice ? ice.iceKind : null,
    dSea: ice ? ice.dSea : 0, dTfb: ice ? ice.dTfb : 0,
    stats: { coast: coastStats, ice: ice ? ice.stats : null, ms: Date.now() - t0 },
  };
}
