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
// and river pass), how strongly rivers cut (river), and the land-smoothing
// amount (smooth: kappa x time in grid cells^2, spent in `steps` implicit
// steps that grow geometrically). Strength is the mean height change over the
// land against the 極 of the engine before the smoothing redesign (PR #36),
// on Mercury (EVOLVE.md section 7): targets 20x / 50x / 100x / 200x / 500x.
// Mercury reaches 20x / 50x / 100x. It cannot reach 200x or 500x: planing all
// of its land flat at sea level (and filling its shallow seas with the
// debris) is ~169x, so 強 (~136x) approaches and 極 reaches that ceiling.
// Bodies with more relief go further (Mars 極 ~790x). Nothing is made or lost.
export const STRENGTH_TARGETS = [0, 20, 50, 100, 200, 500];
export const COAST_LEVELS = [null,
  { iterations: 100, rate: 4, every: 4, refresh: 20, river: 2, smooth: 0.6, steps: 12 },
  { iterations: 110, rate: 6, every: 4, refresh: 20, river: 2, smooth: 9, steps: 16 },
  { iterations: 120, rate: 8, every: 4, refresh: 20, river: 2, smooth: 1e3, steps: 14 },
  { iterations: 120, rate: 10, every: 4, refresh: 20, river: 2, smooth: 1e4, steps: 16 },
  { iterations: 120, rate: 10, every: 4, refresh: 20, river: 2, smooth: 1e7, steps: 18 }];
// ---- split comparison (EVOLVE.md section 8; images only, not yet in the UI).
// Two independent models, each OFF + five levels, either or both applied:
//   SHORE  waves (attack, longshore drift, deposition) + coastal-zone
//          smoothing of the active shore profile; no hillslope smoothing, no
//          rivers. Strength: mean |dz| over the coastal band (8 cells either
//          side of the original shore) against the old 極's value there.
//   LAND   hillslope smoothing (weathering, frost, wind and rain creep),
//          rivers, sediment filling lowlands and river mouths; no waves and
//          no coastal-zone smoothing. Strength: mean |dz| over the original
//          land against the old 極 (the yardstick of PR #37 / #38).
// "Old 極" is PR #35's 極 (= PR #36's 中) in both cases.
export const SHORE_TARGETS = [0, 5, 10, 20, 50, 100];
export const LAND_TARGETS = [0, 5, 10, 20, 35, 50];
export const SHORE_LEVELS = [null,
  { rate: 4, zone: { amount: 40, radius: 6, depth: 300, height: 300, steps: 8 } },
  { rate: 6, zone: { amount: 150, radius: 8, depth: 450, height: 450, steps: 8 } },
  { rate: 8, zone: { amount: 450, radius: 8, depth: 700, height: 700, steps: 10 } },
  { rate: 10, zone: { amount: 1000, radius: 10, depth: 2000, height: 2000, steps: 10 } },
  { rate: 10, zone: { amount: 1e5, radius: 12, depth: 5000, height: 5000, steps: 14 } }];
export const LAND_LEVELS = [null,
  { smooth: 0.06, steps: 12 }, { smooth: 0.16, steps: 12 }, { smooth: 0.55, steps: 12 },
  { smooth: 2.3, steps: 12 }, { smooth: 10, steps: 12 }];
// ---- the game's settings (EVOLVE.md section 9): the split models with the
// coast ladder the user chose after the comparison images. Coast targets
// 20/40/60/80/100x the old 極 on the coastal-band yardstick (Mercury); land
// targets 5/10/20/35/50x on the land yardstick (= LAND_LEVELS above, the
// levels in the comparison gallery, unchanged). Measured on Mercury: coast
// 19.9 / 40.6 / 60.0 / 79.5 / 87.3x -- 100x cannot be reached with the
// sediment kept (planing the whole band exactly to sea level is ~101x and
// diffusion only levels it to the local mean), so 極 is the strongest
// setting the model has (its zone reaching ~64 cells inland), not a lowered one.
// 中..極 reach only 3000 m below sea level: with the abyss in the zone, Earth's
// continents were mixed with the deep ocean and sank (tried and rejected);
// 強 / 極 also correct the zone's distances (exactDistance), or the wide zones
// drew straight edges again (the PR #39 octagon problem at 32-64 cells).
export const GAME_SHORE_TARGETS = [0, 20, 40, 60, 80, 100];
export const GAME_LAND_TARGETS = LAND_TARGETS;
export const GAME_SHORE_LEVELS = [null,
  SHORE_LEVELS[3],
  { rate: 10, zone: { amount: 400, radius: 10, depth: 1500, height: 1500, steps: 10 } },
  { rate: 10, zone: { amount: 1e4, radius: 12, depth: 3000, height: 4000, steps: 12 } },
  { rate: 10, zone: { amount: 1e5, radius: 32, depth: 3000, height: 8000, steps: 14, distanceTaper: 4, exactDistance: true } },
  { rate: 10, zone: { amount: 1e5, radius: 64, depth: 3000, height: 12000, steps: 14, distanceTaper: 8, profileTaper: 4, exactDistance: true } }];
export const GAME_LAND_LEVELS = LAND_LEVELS;
export function gamePlan(shore, land) { return splitPlan(shore, land, GAME_SHORE_LEVELS, GAME_LAND_LEVELS); }
export function splitPlan(shore, land, shoreLevels = SHORE_LEVELS, landLevels = LAND_LEVELS) {
  const s = shoreLevels[shore] || null, l = landLevels[land] || null;
  if (!s && !l) return null;
  return { iterations: 120, every: 4, refresh: 20, rate: s ? s.rate : 0, waves: !!s, river: l ? 2 : 0,
    smooth: l ? l.smooth : 0, steps: l ? l.steps : 0, zone: s ? s.zone : null };
}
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
// FNV-1a over the float bits of a result bed: lets a test compare the
// browser's (or the live preview's) result with node's, cell for cell
export function bedHash(bed) {
  const u = new Uint32Array(bed.buffer, bed.byteOffset, bed.length);
  let h = 0x811c9dc5;
  for (let k = 0; k < u.length; k++) { h ^= u[k]; h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, "0");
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
  const plan = opts.plan || COAST_LEVELS[level] || null;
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
  // plan.waves === false (the land-only model of the split comparison,
  // EVOLVE.md section 8): no wave attack and no wave-driven longshore drift
  const waves = plan.waves !== false;
  const kE = waves ? 0.02 * rate : 0, kQ = 0.6, kD = 0.12;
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
  const RAYS = 16, STEPS = 24, SHOAL = 30, SHOAL_LOSS = 0.8;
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
    if (!waves) return;
    if (!onlyMissing) { E.fill(0); done.fill(0); }
    for (let q = 0; q < band.length; q++) {
      const k = band[q];
      if (!near[k] || done[k]) continue;
      done[k] = 1;
      const j = (k / W) | 0, i = k - j * W, wts = RAY_UP[j];
      let e = 0, wsum = 0;
      for (let r = 0; r < RAYS; r++) {
        const ceS = RAY_E[r], cnS = RAY_N[r], wgt = wts[r];
        let fi = i + 0.5, fj = j + 0.5, dist = 0, att = 1;
        for (let s = 0; s < STEPS; s++) {
          const jr = Math.floor(fj);
          if (jr < 0 || jr >= H) { dist = fetchMax; break; }
          fi += ceS / dxj[jr]; fj += cnS;
          const jn = Math.floor(fj);
          if (jn < 0 || jn >= H) { dist = fetchMax; break; }
          let ii = Math.floor(fi) % W; if (ii < 0) ii += W;
          const wk = jn * W + ii;
          if (!wet[wk]) break;
          // waves crossing water shallower than SHOAL lose energy to the bed:
          // a wide platform or shelf in front of a coast shields it
          if (z[wk] > sea - SHOAL) att *= SHOAL_LOSS;
          dist += stepLen;
        }
        e += wgt * Math.sqrt(dist / fetchMax) * att;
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
    if (!order || !(kR > 0)) return;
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

  // ---- land smoothing: weathering, frost and wind creep, rain wash and
  // slope transport (hillslope diffusion, the Culling / transport-limited
  // denudation law). Height moves between neighbours as a flux
  // q = kappa * dz, volume-exact (what one cell loses the other gains,
  // scaled by cell area), so material is only moved, never made or lost.
  // kappa grows with the slope (nonlinear creep: rims and scarps go first)
  // and with wetness and freeze-thaw (precipitation; the share of the year
  // near freezing), and is set in grid cells, so a level smooths the same
  // number of cells on every body. Only ground above the wave base takes
  // part: the deep sea floor is left as it is, and what creeps off a shore
  // builds out from it (a prograding fill), so the sea fills from its edges.
  //
  // The step is IMPLICIT (backward Euler, split into an east-west and a
  // north-south pass, each a tridiagonal solve; east-west is cyclic): it is
  // stable for any step, makes no new highs or lows (each solve is an
  // M-matrix), and so a level can carry thousands of times the smoothing of
  // an explicit sweep in a few dozen steps. Steps grow geometrically
  // (adaptive): small first while the steep rims are still there and the
  // slope factor matters, large once the ground is gentle. kappa is taken
  // from the slope at the start of each step.
  const smoothTotal = plan.smooth || 0, smoothSteps = smoothTotal > 0 ? Math.max(1, plan.steps || 20) : 0;
  const SLOPE_C = 0.05, SLOPE_MAX = 50, FC_MAX = 1e6;   // beyond FC_MAX a face is fully mixed anyway; the cap keeps the solves well conditioned
  let crept = 0;
  const climF = new Float32Array(N).fill(1);
  if (smoothSteps && precip && temp) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const P = coarseAt(precip, 180, 90, i, j, W, H), T = coarseAt(temp, 180, 90, i, j, W, H);
    const frost = coldShare(T, 12, 0) * (1 - coldShare(T, 12, -15));     // share of the year freezing but not deep-frozen
    climF[j * W + i] = 0.45 + 0.4 * Math.min(1, Math.max(0, P) / 800) + 0.6 * frost;
  }
  const ewK = new Float64Array(H);
  for (let j = 0; j < H; j++) ewK[j] = (dy / dxj[j]) ** 2;
  // step amounts: geometric, ratio GROW, summing to smoothTotal
  // step amounts: the first is FIRST (or an equal share if that is larger),
  // then each grows by the ratio that makes them sum to smoothTotal
  const FIRST = 0.05, stepAmt = new Float64Array(smoothSteps);
  if (smoothSteps) {
    const sumOf = (r) => { let a = FIRST, t = 0; for (let k = 0; k < smoothSteps; k++) { t += a; a *= r; } return t; };
    let grow = 1;
    if (smoothTotal > FIRST * smoothSteps) { let lo = 1, hi = 4; for (let it = 0; it < 60; it++) { const m = (lo + hi) / 2; if (sumOf(m) < smoothTotal) lo = m; else hi = m; } grow = (lo + hi) / 2; }
    let a = grow === 1 ? smoothTotal / smoothSteps : FIRST, t = 0;
    for (let k = 0; k < smoothSteps; k++) { stepAmt[k] = a; t += a; a *= grow; }
    for (let k = 0; k < smoothSteps; k++) stepAmt[k] *= smoothTotal / t;
  }
  const L = Math.max(W, H);
  const ta = new Float64Array(L), tb = new Float64Array(L), tc = new Float64Array(L), tr = new Float64Array(L),
    tx = new Float64Array(L), tz = new Float64Array(L), tu = new Float64Array(L), tg = new Float64Array(L), fc = new Float64Array(L);
  // Thomas algorithm: a sub, b diag, c super (a[0], c[n-1] unused); writes x
  function tridag(a, b, c, r, x, n) {
    let bet = b[0]; x[0] = r[0] / bet;
    for (let i = 1; i < n; i++) { tg[i] = c[i - 1] / bet; bet = b[i] - a[i] * tg[i]; x[i] = (r[i] - a[i] * x[i - 1]) / bet; }
    for (let i = n - 2; i >= 0; i--) x[i] -= tg[i + 1] * x[i + 1];
  }
  const slopeF = (d, len) => Math.min(SLOPE_MAX, 1 + (Math.abs(d) / len / SLOPE_C) ** 2);
  // One face of a 1-D implicit solve, between cells p and q (indices in the
  // line) at grid cells kp, kq, with conductance c (1-D cell units, or
  // area-weighted for north-south). Land-land faces are ordinary symmetric
  // exchange. A land-sea face drains what the land holds above sea level,
  // q = c (z_land - sea), out of the land: sea level is the base level of
  // the rain, frost and creep that move it, so land is planed down TO the
  // sea and never pulled under it. What drains is collected for the water
  // cell (inflow) and settled after the step by fillSea(): it fills the
  // water nearest the outlet up to sea level, so the shore builds out as a
  // delta / coastal plain and depressions fill. Volume is only moved.
  let alphaC = 0, betaC = 0, nOut = 0;   // cyclic corners: A[n-1][0] and A[0][n-1]
  const outP = new Int32Array(2 * L), outK = new Int32Array(2 * L), outC = new Float64Array(2 * L), outB = new Float64Array(2 * L);
  // The drainage base is BASE above the sea (a coastal plain or delta top
  // stands a little above the water), or the cell's own height if it is
  // lower; deposits fill the water up to the same level, so planed and filled
  // ground is land without doubt. A land-sea face only ever drains: if a
  // solve would make one run backwards (the sea feeding the land), that face
  // is switched off and the line solved again.
  const BASE = 1, fillTop = sea + BASE;
  const baseOf = (k) => sea + Math.min(BASE, Math.max(0, z[k] - sea));
  const faceOff = new Uint8Array(L), outF = new Int32Array(2 * L);
  function face(p, q, kp, kq, c, n, f) {
    const lp = z[kp] >= sea, lq = z[kq] >= sea;
    if (lp === lq) {
      tb[p] += c; tb[q] += c;
      if (q === 0 && p === n - 1) { betaC -= c; alphaC -= c; } else { tc[p] -= c; ta[q] -= c; }
      return;
    }
    if (faceOff[f]) return;
    const [l, kl, kw] = lp ? [p, kp, kq] : [q, kq, kp];
    const b = baseOf(kl);
    tb[l] += c; tr[l] += c * b;
    outP[nOut] = l; outK[nOut] = kw; outB[nOut] = b; outC[nOut] = c; outF[nOut++] = f;
  }
  // after a solve: switch off draining faces that ran backwards; true if any
  function reversed() {
    let any = false;
    for (let f = 0; f < nOut; f++) if (tx[outP[f]] < outB[f] - 1e-9) { faceOff[outF[f]] = 1; any = true; }
    return any;
  }
  // conductance of a pair (0: no exchange): land with land, or land with
  // water (draining); the sea floor itself is moved only by fillSea()
  function pairC(k, e, len) {
    const zk = z[k], ze = z[e];
    if (zk < sea && ze < sea) return 0;
    return slopeF(Math.max(zk, sea) - Math.max(ze, sea), len) * 0.5 * (climF[k] + climF[e]);
  }
  // Settle the drained volume. Each connected body of water pools what its
  // shores drained and fills itself from the shore outward, one ring of
  // cells at a time (ring = steps from the nearest shore), every cell of a
  // ring by the same share of what it needs to reach BASE above the sea; the
  // last ring reached is filled part-way, evenly. So the shore builds out as
  // an even fringe all round the basin -- an outlet does not claim a strip of
  // sea of its own, which drew comb-like teeth along the coast. What is left
  // (the water within FILL_R rings is all filled) stays in suspension and
  // goes out as an even layer over the deep floor at the end. Never above
  // sea level, so nothing piles up.
  const inflow = new Float64Array(N), owner = new Int32Array(N), bfs = new Int32Array(N), FILL_R = 80;
  const srcV = new Float64Array(N), fdist = new Uint16Array(N);
  // per water body: volume, ring being summed, need of the closed rings, need
  // of the open ring, and the ring where the volume runs out (with the need
  // before it and in it)
  const bV = new Float64Array(N), bRing = new Int32Array(N), bCum = new Float64Array(N), bNeed = new Float64Array(N),
    bCut = new Int32Array(N), bCutCum = new Float64Array(N), bCutNeed = new Float64Array(N),
    bLo = new Float64Array(N), bHi = new Float64Array(N), bSum = new Float64Array(N), ringQ = new Int32Array(N);
  let settled = 0, pending = 0;
  function fillSea() {
    let any = false;
    for (let k = 0; k < N; k++) {
      const v = inflow[k];
      if (v > 0) { srcV[k] = v; any = true; }
      else { srcV[k] = 0; if (v < 0) z[k] += v / area[(k / W) | 0]; }   // the rare reverse case
      inflow[k] = 0;
    }
    if (!any) return;
    owner.fill(-1);
    // 1. the water bodies that received anything (a source standing at or
    //    just above the base joins the water it drained into)
    let nb = 0, ns = 0;
    for (let k = 0; k < N; k++) {
      if (!(srcV[k] > 0) || owner[k] >= 0) continue;
      const c = nb++; let q = ns; owner[k] = c; bfs[ns++] = k; bV[c] = 0;
      while (q < ns) {
        const cc = bfs[q++], j = (cc / W) | 0, i = cc - j * W;
        bV[c] += srcV[cc];
        for (let d = 0; d < 4; d++) {
          const n = nbIndex(j, i, NB8[d][0], NB8[d][1]);
          if (n < 0 || owner[n] >= 0 || (z[n] >= fillTop && !(srcV[n] > 0))) continue;
          owner[n] = c; bfs[ns++] = n;
        }
      }
    }
    // 2. rings from the shore: cells of a body with a neighbour at or above the base
    let nq = 0;
    for (let h = 0; h < ns; h++) {
      const c = bfs[h], j = (c / W) | 0, i = c - j * W;
      let shore = z[c] >= fillTop;
      for (let d = 0; d < 4 && !shore; d++) { const n = nbIndex(j, i, NB8[d][0], NB8[d][1]); if (n >= 0 && owner[n] < 0) shore = true; }
      fdist[c] = shore ? 0 : 65535;
    }
    for (let h = 0; h < ns; h++) { const c = bfs[h]; if (fdist[c] === 0) srcV[nq++] = c; }   // srcV reused as the ring queue
    for (let h = 0; h < nq; h++) {
      const c = srcV[h]; if (fdist[c] >= FILL_R) continue;
      const j = (c / W) | 0, i = c - j * W;
      for (let d = 0; d < 4; d++) {
        const n = nbIndex(j, i, NB8[d][0], NB8[d][1]);
        if (n < 0 || owner[n] !== owner[c] || fdist[n] !== 65535) continue;
        fdist[n] = fdist[c] + 1; srcV[nq++] = n;
      }
    }
    // 3. where each body's volume runs out (the queue is in ring order)
    for (let c = 0; c < nb; c++) { bRing[c] = 0; bCum[c] = 0; bNeed[c] = 0; bCut[c] = -1; }
    for (let h = 0; h < nq; h++) {
      const k = srcV[h], c = owner[k];
      if (bCut[c] >= 0) continue;
      const d = fdist[k];
      if (d > bRing[c]) {
        if (bCum[c] + bNeed[c] >= bV[c]) { bCut[c] = bRing[c]; bCutCum[c] = bCum[c]; bCutNeed[c] = bNeed[c]; continue; }
        bCum[c] += bNeed[c]; bNeed[c] = 0; bRing[c] = d;
      }
      bNeed[c] += Math.max(0, fillTop - z[k]) * area[(k / W) | 0];
    }
    for (let c = 0; c < nb; c++) if (bCut[c] < 0 && bCum[c] + bNeed[c] >= bV[c]) { bCut[c] = bRing[c]; bCutCum[c] = bCum[c]; bCutNeed[c] = bNeed[c]; }
    // 4. fill: rings before the cut to the base; the cut ring to one common
    //    level (deeper cells take more), so it is either all under water or
    //    all dry -- an even share of each cell's need left a dashed rim
    let nr = 0;
    for (let c = 0; c < nb; c++) { bLo[c] = fillTop; bHi[c] = fillTop; }
    for (let h = 0; h < nq; h++) {
      const k = srcV[h], c = owner[k], d = fdist[k], need = fillTop - z[k];
      const cut = bCut[c];
      if (cut >= 0 && d > cut) continue;
      if (cut >= 0 && d === cut) { ringQ[nr++] = k; if (z[k] < bLo[c]) bLo[c] = z[k]; continue; }
      if (need <= 0) continue;
      z[k] = fillTop; settled += need * area[(k / W) | 0];
    }
    if (nr) {
      for (let it = 0; it < 40; it++) {
        for (let c = 0; c < nb; c++) bSum[c] = 0;
        for (let r = 0; r < nr; r++) { const k = ringQ[r], c = owner[k], lv = 0.5 * (bLo[c] + bHi[c]); if (lv > z[k]) bSum[c] += (lv - z[k]) * area[(k / W) | 0]; }
        for (let c = 0; c < nb; c++) if (bCut[c] >= 0) { if (bSum[c] > bV[c] - bCutCum[c]) bHi[c] = 0.5 * (bLo[c] + bHi[c]); else bLo[c] = 0.5 * (bLo[c] + bHi[c]); }
      }
      for (let c = 0; c < nb; c++) bSum[c] = 0;
      for (let r = 0; r < nr; r++) { const k = ringQ[r], c = owner[k], lv = 0.5 * (bLo[c] + bHi[c]); if (lv > z[k]) bSum[c] += (lv - z[k]) * area[(k / W) | 0]; }
      for (let r = 0; r < nr; r++) {
        const k = ringQ[r], c = owner[k], lv = 0.5 * (bLo[c] + bHi[c]);
        if (!(lv > z[k]) || !(bSum[c] > 0)) continue;
        const add = (lv - z[k]) * Math.min(1, (bV[c] - bCutCum[c]) / bSum[c]);
        z[k] += add; settled += add * area[(k / W) | 0];
      }
    }
    // 5. a body whose water within FILL_R rings is all filled keeps the rest in suspension
    for (let c = 0; c < nb; c++) if (bCut[c] < 0) { const left = bV[c] - bCum[c] - bNeed[c]; if (left > 0) pending += left; }
  }
  let record = true;   // false: a predictor pass, whose drainage is recomputed by refineFinish()
  function smoothEW(amt) {
    const n = W;
    for (let j = 0; j < H; j++) {
      const o = j * W, kew = amt * ewK[j], dx = dxj[j];
      let any = false;
      for (let i = 0; i < n; i++) {        // fc[i]: face between i and i+1 (wrapping)
        const e = o + (i + 1 === n ? 0 : i + 1);
        fc[i] = Math.min(FC_MAX, kew * pairC(o + i, e, dx));
        if (fc[i] > 0) any = true;
      }
      if (!any) continue;
      faceOff.fill(0, 0, n);
      for (let attempt = 0; attempt < 4; attempt++) {
        for (let i = 0; i < n; i++) { ta[i] = 0; tc[i] = 0; tb[i] = 1; tr[i] = z[o + i]; }
        alphaC = 0; betaC = 0; nOut = 0;
        for (let i = 0; i < n; i++) if (fc[i] > 0) { const q = i + 1 === n ? 0 : i + 1; face(i, q, o + i, o + q, fc[i], n, i); }
        // cyclic system (Sherman-Morrison) with corners alphaC (lower left), betaC (upper right)
        if (alphaC === 0 && betaC === 0) tridag(ta, tb, tc, tr, tx, n);
        else {
          const gamma = -tb[0], alpha = alphaC, beta = betaC;
          tb[0] -= gamma; tb[n - 1] -= (alpha * beta) / gamma;
          tridag(ta, tb, tc, tr, tx, n);
          tu.fill(0, 0, n); tu[0] = gamma; tu[n - 1] = alpha;
          tridag(ta, tb, tc, tu, tz, n);
          const fact = (tx[0] + (beta * tx[n - 1]) / gamma) / (1 + tz[0] + (beta * tz[n - 1]) / gamma);
          for (let i = 0; i < n; i++) tx[i] -= fact * tz[i];
        }
        if (!reversed()) break;
      }
      // round-off guard: the row keeps exactly the volume it had
      // (what drained to the sea has left it)
      let s0 = 0, s1 = 0, out = 0;
      for (let f = 0; f < nOut; f++) { const v = outC[f] * Math.max(0, tx[outP[f]] - outB[f]); out += v; if (record) inflow[outK[f]] += v * area[j]; }
      for (let i = 0; i < n; i++) { s0 += z[o + i]; s1 += tx[i]; }
      const fix = (s0 - out - s1) / n;
      for (let i = 0; i < n; i++) { const v = tx[i] + fix; crept += Math.abs(v - z[o + i]) * area[j]; z[o + i] = v; }
    }
  }
  function smoothNS(amt) {
    const n = H;
    for (let i = 0; i < W; i++) {
      let any = false;
      for (let j = 0; j + 1 < n; j++) {    // fc[j]: face between j and j+1, in area units
        const k = j * W + i, amin = Math.min(area[j], area[j + 1]);
        fc[j] = Math.min(FC_MAX, amt * pairC(k, k + W, dy)) * amin;
        if (fc[j] > 0) any = true;
      }
      if (!any) continue;
      faceOff.fill(0, 0, n);
      for (let attempt = 0; attempt < 4; attempt++) {
        for (let j = 0; j < n; j++) { ta[j] = 0; tc[j] = 0; tb[j] = area[j]; tr[j] = area[j] * z[j * W + i]; }
        nOut = 0;
        for (let j = 0; j + 1 < n; j++) if (fc[j] > 0) face(j, j + 1, j * W + i, (j + 1) * W + i, fc[j], n, j);
        tridag(ta, tb, tc, tr, tx, n);
        if (!reversed()) break;
      }
      let s0 = 0, s1 = 0, at = 0, out = 0;
      for (let f = 0; f < nOut; f++) { const v = outC[f] * Math.max(0, tx[outP[f]] - outB[f]); out += v; if (record) inflow[outK[f]] += v; }
      for (let j = 0; j < n; j++) { s0 += area[j] * z[j * W + i]; s1 += area[j] * tx[j]; at += area[j]; }
      const fix = (s0 - out - s1) / at;
      for (let j = 0; j < n; j++) { const k = j * W + i, v = tx[j] + fix; crept += Math.abs(v - z[k]) * area[j]; z[k] = v; }
    }
  }
  // ---- the 2-D correction. The east-west / north-south split above is a
  // good predictor of the large-scale draining but, with steps far longer
  // than a cell, it leaves row and column stripes (each 1-D solve levels its
  // own line). solvePCG() takes that result as the starting guess and solves
  // the full 2-D implicit system of the step (classification and
  // conductances fixed at the start of the step), which removes the stripes;
  // then the drainage to the sea is taken from the corrected heights and the
  // volume balance is made exact.
  const zOld = smoothSteps ? new Float64Array(N) : null, CE = smoothSteps ? new Float64Array(N) : null,
    CN = smoothSteps ? new Float64Array(N) : null, land0 = smoothSteps ? new Uint8Array(N) : null, drainB = smoothSteps ? new Uint8Array(N) : null;
  function refineSetup(amt) {
    zOld.set(z);
    for (let k = 0; k < N; k++) { land0[k] = z[k] >= sea ? 1 : 0; drainB[k] = z[k] >= fillTop ? 1 : 0; }
    for (let j = 0; j < H; j++) {
      const o = j * W, kew = amt * ewK[j], amin = j + 1 < H ? Math.min(area[j], area[j + 1]) : 0;
      for (let i = 0; i < W; i++) {
        const k = o + i, e = o + (i + 1 === W ? 0 : i + 1);
        CE[k] = Math.min(FC_MAX, kew * pairC(k, e, dxj[j])) * area[j];
        CN[k] = j + 1 < H ? Math.min(FC_MAX, amt * pairC(k, k + W, dy)) * amin : 0;
      }
    }
  }
  function refineFinish() {
    // drainage from the corrected heights, scaled so the land's loss is
    // exactly what reaches the water
    let lost = 0, flux = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (land0[k]) lost += (zOld[k] - z[k]) * area[j]; else z[k] = zOld[k]; }
    const drainOf = (k, m, c) => (land0[k] && !land0[m] && drainB[k] && c ? c * Math.max(0, z[k] - fillTop) : 0);
    for (let pass = 0; pass < 2; pass++) {
      const sc = pass && flux > 0 ? lost / flux : 0;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const k = j * W + i, e = j * W + (i + 1 === W ? 0 : i + 1);
        const f1 = drainOf(k, e, CE[k]), f2 = drainOf(e, k, CE[k]);
        let f3 = 0, f4 = 0;
        if (j + 1 < H) { f3 = drainOf(k, k + W, CN[k]); f4 = drainOf(k + W, k, CN[k]); }
        if (!pass) { flux += f1 + f2 + f3 + f4; continue; }
        if (f1) inflow[e] += f1 * sc; if (f2) inflow[k] += f2 * sc;
        if (f3) inflow[k + W] += f3 * sc; if (f4) inflow[k] += f4 * sc;
      }
      if (!pass && flux <= 0) {
        // nothing drains: whatever the land lost or gained is a round-off; put it back evenly
        let la = 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (land0[j * W + i]) la += area[j];
        if (la > 0) for (let k = 0; k < N; k++) if (land0[k]) z[k] += lost / la;
        break;
      }
    }
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; crept += Math.abs(z[k] - zOld[k]) * area[j]; }
  }

  // ---- multigrid-preconditioned conjugate gradients for the 2-D step.
  // Line Gauss-Seidel alone converges slowly once a step spreads material
  // over many cells, and what it leaves are row/column tails. The system
  // (mass + land-land exchange + drain to a fixed base) is symmetric and
  // positive definite, so CG converges quickly when preconditioned by a
  // V-cycle: piecewise-constant 4x4 aggregation (Galerkin coarse operators,
  // exact sums of the fine faces), symmetric line Gauss-Seidel smoothing.
  function mkLevel(w, h) {
    const n = w * h;
    return { W: w, H: h, N: n, act: new Uint8Array(n), M: new Float64Array(n), LE: new Float64Array(n), LN: new Float64Array(n),
      Dg: new Float64Array(n), x: new Float64Array(n), b: new Float64Array(n), r: new Float64Array(n), child: null, map: null,
      // east-west line factorisation, fixed for the step: sub-diagonal, 1/pivot,
      // forward factor, and the Sherman-Morrison vector of the wrap-around
      fa: new Float64Array(n), fi: new Float64Array(n), fg: new Float64Array(n), fz: new Float64Array(n),
      rowKind: new Uint8Array(h), rowBeta: new Float64Array(h), rowGam: new Float64Array(h), rowDen: new Float64Array(h) };
  }
  let levels = null;
  function buildLevels() {
    const out = [mkLevel(W, H)];
    let lv = out[0];
    while (lv.W > 24 && lv.H > 12 && out.length < 4) {
      const cw = Math.ceil(lv.W / 4), ch = Math.ceil(lv.H / 4), c = mkLevel(cw, ch), map = new Int32Array(lv.N);
      for (let j = 0; j < lv.H; j++) for (let i = 0; i < lv.W; i++) map[j * lv.W + i] = (j >> 2) * cw + (i >> 2);
      lv.child = c; lv.map = map; out.push(c); lv = c;
    }
    return out;
  }
  // Galerkin coarse operators of a level stack whose finest level is filled
  function coarsen(lvs) {
    for (let l = 0; l + 1 < lvs.length; l++) {
      const a = lvs[l], c = a.child, map = a.map;
      c.M.fill(0); c.LE.fill(0); c.LN.fill(0); c.Dg.fill(0);
      for (let j = 0; j < a.H; j++) for (let i = 0; i < a.W; i++) {
        const k = j * a.W + i; if (!a.act[k]) continue;
        const K = map[k]; c.M[K] += a.M[k]; c.Dg[K] += a.Dg[k];
        if (a.LE[k]) { const Ke = map[j * a.W + (i + 1 === a.W ? 0 : i + 1)]; if (Ke !== K) c.LE[K] += a.LE[k]; }
        if (a.LN[k]) { const Kn = map[k + a.W]; if (Kn !== K) c.LN[K] += a.LN[k]; }
      }
      for (let K = 0; K < c.N; K++) c.act[K] = c.M[K] > 0 ? 1 : 0;
    }
    for (const v of lvs) factorRows(v);
  }
  function assemble() {
    const f = levels[0];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, e = j * W + (i + 1 === W ? 0 : i + 1), nn = k + W;
      f.act[k] = land0[k]; f.M[k] = land0[k] ? area[j] : 0;
      f.LE[k] = land0[k] && land0[e] ? CE[k] : 0;
      f.LN[k] = j + 1 < H && land0[k] && land0[nn] ? CN[k] : 0;
    }
    f.Dg.fill(0);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, e = j * W + (i + 1 === W ? 0 : i + 1);
      if (land0[k] !== land0[e]) { const L = land0[k] ? k : e; if (drainB[L]) f.Dg[L] += CE[k]; }
      if (j + 1 < H && land0[k] !== land0[k + W]) { const L = land0[k] ? k : k + W; if (drainB[L]) f.Dg[L] += CN[k]; }
    }
    coarsen(levels);
  }
  function factorRows(v) {
    const n = v.W;
    for (let j = 0; j < v.H; j++) {
      const o = j * n; let anyAct = false;
      alphaC = 0; betaC = 0;
      for (let i = 0; i < n; i++) {
        const k = o + i; ta[i] = 0; tc[i] = 0;
        if (!v.act[k]) { tb[i] = 1; continue; }
        anyAct = true;
        const w = o + (i === 0 ? n - 1 : i - 1);
        let d = v.M[k] + v.Dg[k] + v.LE[k] + v.LE[w];
        if (j > 0) d += v.LN[k - n];
        if (j + 1 < v.H) d += v.LN[k];
        tb[i] = d;
        if (v.LE[w]) { if (i === 0) betaC = -v.LE[w]; else ta[i] = -v.LE[w]; }
        if (v.LE[k]) { if (i + 1 === n) alphaC = -v.LE[k]; else tc[i] = -v.LE[k]; }
      }
      if (!anyAct) { v.rowKind[j] = 0; continue; }
      const cyc = alphaC !== 0 || betaC !== 0;
      let gamma = 0;
      if (cyc) { gamma = -tb[0]; tb[0] -= gamma; tb[n - 1] -= (alphaC * betaC) / gamma; }
      let bet = tb[0]; v.fi[o] = 1 / bet; v.fa[o] = 0; v.fg[o] = 0;
      for (let i = 1; i < n; i++) { const g = tc[i - 1] / bet; v.fg[o + i] = g; bet = tb[i] - ta[i] * g; v.fa[o + i] = ta[i]; v.fi[o + i] = 1 / bet; }
      v.rowKind[j] = cyc ? 2 : 1;
      if (cyc) {
        tu.fill(0, 0, n); tu[0] = gamma; tu[n - 1] = alphaC;
        subst(v, o, n, tu, tz);
        for (let i = 0; i < n; i++) v.fz[o + i] = tz[i];
        v.rowBeta[j] = betaC; v.rowGam[j] = gamma; v.rowDen[j] = 1 + tz[0] + (betaC * tz[n - 1]) / gamma;
      }
    }
  }
  function subst(v, o, n, r, x) {
    const fa = v.fa, fi = v.fi, fg = v.fg;
    x[0] = r[0] * fi[o];
    for (let i = 1; i < n; i++) x[i] = (r[i] - fa[o + i] * x[i - 1]) * fi[o + i];
    for (let i = n - 2; i >= 0; i--) x[i] -= fg[o + i + 1] * x[i + 1];
  }
  function lineEW(v, j) {
    const kind = v.rowKind[j]; if (!kind) return;
    const n = v.W, o = j * n, x = v.x, act = v.act, LN = v.LN, bb = v.b, hasS = j > 0, hasN = j + 1 < v.H;
    for (let i = 0; i < n; i++) {
      const k = o + i;
      if (!act[k]) { tr[i] = x[k]; continue; }
      let rhs = bb[k];
      if (hasS) rhs += LN[k - n] * x[k - n];
      if (hasN) rhs += LN[k] * x[k + n];
      tr[i] = rhs;
    }
    subst(v, o, n, tr, tx);
    if (kind === 2) {
      const fact = (tx[0] + (v.rowBeta[j] * tx[n - 1]) / v.rowGam[j]) / v.rowDen[j], fz = v.fz;
      for (let i = 0; i < n; i++) tx[i] -= fact * fz[o + i];
    }
    for (let i = 0; i < n; i++) if (act[o + i]) x[o + i] = tx[i];
  }
  // symmetric smoothing: east-west lines forward, then backward (the
  // north-south coupling is carried by the coarse levels and by CG)
  function smoothLv(v, fwd) {
    if (fwd) for (let j = 0; j < v.H; j++) lineEW(v, j); else for (let j = v.H - 1; j >= 0; j--) lineEW(v, j);
  }
  function applyA(v, x, y) {
    const w0 = v.W;
    for (let k = 0; k < v.N; k++) y[k] = v.act[k] ? (v.M[k] + v.Dg[k]) * x[k] : 0;
    for (let j = 0; j < v.H; j++) for (let i = 0; i < w0; i++) {
      const k = j * w0 + i;
      const c = v.LE[k]; if (c) { const e = j * w0 + (i + 1 === w0 ? 0 : i + 1), d = c * (x[k] - x[e]); y[k] += d; y[e] -= d; }
      const cn = v.LN[k]; if (cn) { const d = cn * (x[k] - x[k + w0]); y[k] += d; y[k + w0] -= d; }
    }
  }
  function vcycle(l, lvs = levels) {
    const v = lvs[l];
    v.x.fill(0);
    if (!v.child) { for (let s = 0; s < 6; s++) { smoothLv(v, true); smoothLv(v, false); } return; }
    smoothLv(v, true);
    applyA(v, v.x, v.r);
    for (let k = 0; k < v.N; k++) v.r[k] = v.act[k] ? v.b[k] - v.r[k] : 0;
    const c = v.child; c.b.fill(0);
    for (let k = 0; k < v.N; k++) if (v.act[k]) c.b[v.map[k]] += v.r[k];
    vcycle(l + 1, lvs);
    for (let k = 0; k < v.N; k++) if (v.act[k]) v.x[k] += c.x[v.map[k]];
    smoothLv(v, false);
  }
  const pcR = smoothSteps ? new Float64Array(N) : null, pcP = smoothSteps ? new Float64Array(N) : null,
    pcQ = smoothSteps ? new Float64Array(N) : null, pcZ = smoothSteps ? new Float64Array(N) : null;
  const PCG_MAX = 40, PCG_TOL = 1e-3;
  let pcgIters = 0;
  function solvePCG() {
    if (!levels) levels = buildLevels();
    assemble();
    const f = levels[0];
    // right-hand side: mass x old height + drain toward the fixed base
    let bn = 0;
    for (let k = 0; k < N; k++) {
      if (!land0[k]) { pcR[k] = 0; continue; }
      const bk = f.M[k] * zOld[k] + f.Dg[k] * fillTop;
      pcZ[k] = bk; bn += bk * bk;
    }
    applyA(f, z, pcQ);
    for (let k = 0; k < N; k++) pcR[k] = land0[k] ? pcZ[k] - pcQ[k] : 0;
    const prec = () => { f.b.set(pcR); vcycle(0); };
    prec();
    let rz = 0; for (let k = 0; k < N; k++) { pcP[k] = f.x[k]; rz += pcR[k] * f.x[k]; }
    const stop = PCG_TOL * PCG_TOL * bn;
    for (let it = 0; it < PCG_MAX; it++) {
      let rr = 0; for (let k = 0; k < N; k++) rr += pcR[k] * pcR[k];
      if (rr <= stop) break;
      pcgIters++;
      applyA(f, pcP, pcQ);
      let pq = 0; for (let k = 0; k < N; k++) pq += pcP[k] * pcQ[k];
      if (!(pq > 0)) break;
      const a = rz / pq;
      for (let k = 0; k < N; k++) if (land0[k]) { z[k] += a * pcP[k]; pcR[k] -= a * pcQ[k]; }
      prec();
      let rz2 = 0; for (let k = 0; k < N; k++) rz2 += pcR[k] * f.x[k];
      const bta = rz2 / rz; rz = rz2;
      for (let k = 0; k < N; k++) pcP[k] = f.x[k] + bta * pcP[k];
    }
  }
  // ---- coastal-zone smoothing (the shore-only model of the split
  // comparison, EVOLVE.md section 8). The one-line shoreline model's
  // longshore transport makes the shoreline position obey a diffusion
  // equation (Pelnard-Considere): headlands are cut back, bays and crater
  // lakes fill, the shore rounds out. Done in 2-D as an implicit diffusion
  // of height confined to the active shore profile: cells within `radius`
  // cells of the current shoreline AND between `depth` below and `height`
  // above the sea, with weights that taper to zero at both limits (no step
  // at the edge of the zone). Inland mountains and craters beyond the zone
  // are not touched; perennial sea ice (no liquid share) stops it. Faces only
  // exchange volume between two zone cells, so nothing is made or lost; the
  // conjugate-gradient residual (<= 1e-6 relative) is put back evenly over
  // the zone so the balance is exact to rounding.
  const zone = plan.zone || null, zoneSteps = zone ? Math.max(1, zone.steps || 8) : 0;
  const zAmt = new Float64Array(zoneSteps);
  if (zoneSteps) {
    // geometric: the first step FIRST, growing to sum to zone.amount
    const sumOf = (r) => { let a = FIRST, t = 0; for (let k = 0; k < zoneSteps; k++) { t += a; a *= r; } return t; };
    let grow = 1;
    if (zone.amount > FIRST * zoneSteps) { let lo = 1, hi = 8; for (let it = 0; it < 60; it++) { const m = (lo + hi) / 2; if (sumOf(m) < zone.amount) lo = m; else hi = m; } grow = (lo + hi) / 2; }
    let a = grow === 1 ? zone.amount / zoneSteps : FIRST, t = 0;
    for (let k = 0; k < zoneSteps; k++) { zAmt[k] = a; t += a; a *= grow; }
    for (let k = 0; k < zoneSteps; k++) zAmt[k] *= zone.amount / t;
  }
  const ZONE_TOL = 1e-6;
  let zLv = null;
  let zoneMoved = 0, zoneIters = 0, zoneDone = 0;
  const zD = zoneSteps ? new Uint8Array(N) : null, zW = zoneSteps ? new Float64Array(N) : null,
    zE = zoneSteps ? new Float64Array(N) : null, zN = zoneSteps ? new Float64Array(N) : null,
    zQ = zoneSteps ? new Int32Array(N) : null, zU = zoneSteps ? new Int32Array(N) : null,
    zX = zoneSteps ? new Float64Array(N) : null, zR = zoneSteps ? new Float64Array(N) : null,
    zP = zoneSteps ? new Float64Array(N) : null, zA = zoneSteps ? new Float64Array(N) : null;
  const zDist = zoneSteps ? new Float32Array(N) : null, zSrc = zoneSteps ? new Int32Array(N) : null;
  function zoneStep(amt) {
    const R = zone.radius, depth = zone.depth, height = zone.height;
    // taper exponents: 2 = the smooth (1 - x^2)^2 bell; larger keeps the
    // weight near 1 further out, so the band is planed more evenly
    const dp = zone.distanceTaper || 2, sp = zone.profileTaper || 2;
    // distance from the shoreline, out to R, in equator-sized cells
    // (east-west steps scaled by the row's cell width): each cell keeps the
    // shore cell it was reached from and takes the straight-line distance to
    // it, so the zone's edge is round, not an octagon drawn by grid steps
    zD.fill(255); let nq = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, l = z[k] >= sea;
      if ((z[j * W + ((i + 1) % W)] >= sea) !== l || (z[j * W + ((i - 1 + W) % W)] >= sea) !== l ||
        (j + 1 < H && (z[k + W] >= sea) !== l) || (j > 0 && (z[k - W] >= sea) !== l)) { zD[k] = 0; zDist[k] = 0; zSrc[k] = k; zQ[nq++] = k; }
    }
    const eqDx = dxj[H >> 1];
    const dOf = (n, src) => {
      const j = (n / W) | 0, i = n - j * W, sj = (src / W) | 0, si = src - sj * W;
      let di = Math.abs(i - si); if (di > W / 2) di = W - di;
      return Math.hypot(di * 0.5 * (dxj[j] + dxj[sj]) / eqDx, (j - sj) * dy / eqDx);
    };
    for (let h = 0; h < nq; h++) {
      const c = zQ[h]; if (zDist[c] > R) continue;
      const j = (c / W) | 0, i = c - j * W, src = zSrc[c];
      for (let n8 = 0; n8 < 8; n8++) {
        const n = nbIndex(j, i, NB8[n8][0], NB8[n8][1]); if (n < 0) continue;
        const dn = dOf(n, src);
        if (zD[n] === 255) { zD[n] = 1; zDist[n] = dn; zSrc[n] = src; zQ[nq++] = n; }
        else if (zD[n] === 1 && dn < zDist[n]) { zDist[n] = dn; zSrc[n] = src; }
      }
    }
    // wide zones: a cell's nearest shore cell is not always the one the
    // breadth-first front reached it from (the front advances in grid steps,
    // so over tens of cells its errors draw straight edges and corners).
    // Correct by passing neighbours' shore cells back and forth until no
    // distance shrinks. Off for the narrow zones (unchanged from PR #39).
    if (zone.exactDistance) for (let pass = 0; pass < 4; pass++) {
      let changed = 0;
      for (let hh = 0; hh < nq; hh++) {
        const h = pass & 1 ? nq - 1 - hh : hh, c = zQ[h], j = (c / W) | 0, i = c - j * W;
        for (let n8 = 0; n8 < 8; n8++) {
          const n = nbIndex(j, i, NB8[n8][0], NB8[n8][1]); if (n < 0 || zD[n] === 255) continue;
          const dn = dOf(c, zSrc[n]);
          if (dn < zDist[c] - 1e-6) { zDist[c] = dn; zSrc[c] = zSrc[n]; changed++; }
        }
      }
      if (!changed) break;
    }
    // cell weights: distance taper x profile taper x liquid share
    for (let h = 0; h < nq; h++) {
      const k = zQ[h], s = z[k] >= sea ? (z[k] - sea) / height : (sea - z[k]) / depth, sd = Math.min(1, zDist[k] / (R + 1));
      zW[k] = s < 1 ? (1 - s ** sp) ** 2 * (1 - sd ** dp) ** 2 * liq[k] : 0;
    }
    // faces and the unknowns (cells with at least one live face)
    let nu = 0;
    for (let h = 0; h < nq; h++) {
      const k = zQ[h], j = (k / W) | 0, i = k - j * W, wk = zW[k];
      zE[k] = 0; zN[k] = 0;
      if (!(wk > 0)) continue;
      const e = j * W + ((i + 1) % W);
      if (zD[e] !== 255 && zW[e] > 0) zE[k] = amt * Math.min(wk, zW[e]) * dy / dxj[j];
      if (j + 1 < H && zD[k + W] !== 255 && zW[k + W] > 0) zN[k] = amt * Math.min(wk, zW[k + W]) * 0.5 * (dxj[j] + dxj[j + 1]) / dy;
    }
    for (let h = 0; h < nq; h++) {
      const k = zQ[h], j = (k / W) | 0, i = k - j * W;
      const w = j * W + ((i - 1 + W) % W);
      const live = zE[k] > 0 || zN[k] > 0 || (zD[w] !== 255 && zE[w] > 0) || (j > 0 && zD[k - W] !== 255 && zN[k - W] > 0);
      if (live) zU[nu++] = k;
    }
    if (!nu) return;
    // conjugate gradients on (a + amt L) x = a z, warm-started at z and
    // preconditioned by the same aggregation V-cycle the land solve uses
    if (!zLv) zLv = buildLevels();
    const f = zLv[0], d2 = dy * dy;
    f.act.fill(0); f.M.fill(0); f.LE.fill(0); f.LN.fill(0); f.Dg.fill(0);
    for (let u = 0; u < nu; u++) {
      const k = zU[u], j = (k / W) | 0;
      f.act[k] = 1; f.M[k] = area[j]; f.LE[k] = zE[k] * d2; f.LN[k] = zN[k] * d2;
    }
    coarsen(zLv);
    let bn = 0;
    for (let k = 0; k < N; k++) { zX[k] = f.act[k] ? z[k] : 0; if (f.act[k]) bn += (f.M[k] * z[k]) ** 2; }
    applyA(f, zX, zA);
    for (let k = 0; k < N; k++) zR[k] = f.act[k] ? f.M[k] * z[k] - zA[k] : 0;
    const prec = () => { f.b.set(zR); vcycle(0, zLv); };
    prec();
    let rz = 0; for (let k = 0; k < N; k++) { zP[k] = f.x[k]; rz += zR[k] * f.x[k]; }
    const stop = ZONE_TOL * ZONE_TOL * bn;
    for (let it = 0; it < 80; it++) {
      let rr = 0; for (let k = 0; k < N; k++) rr += zR[k] * zR[k];
      if (rr <= stop) break;
      zoneIters++;
      applyA(f, zP, zA);
      let pq = 0; for (let k = 0; k < N; k++) pq += zP[k] * zA[k];
      if (!(pq > 0)) break;
      const al = rz / pq;
      for (let k = 0; k < N; k++) if (f.act[k]) { zX[k] += al * zP[k]; zR[k] -= al * zA[k]; }
      prec();
      let rz2 = 0; for (let k = 0; k < N; k++) rz2 += zR[k] * f.x[k];
      const bt = rz2 / rz; rz = rz2;
      for (let k = 0; k < N; k++) zP[k] = f.x[k] + bt * zP[k];
    }
    // exact volume: put the solver's residual back evenly over the zone
    let dv = 0, am = 0;
    for (let u = 0; u < nu; u++) { const k = zU[u], j = (k / W) | 0; dv += area[j] * (zX[k] - z[k]); am += area[j]; }
    for (let u = 0; u < nu; u++) { const k = zU[u], j = (k / W) | 0, x = zX[k] - dv / am; zoneMoved += 0.5 * Math.abs(x - z[k]) * area[j]; z[k] = x; }
  }
  function zoneTo(target) { while (zoneDone < target) { zoneStep(zAmt[zoneDone]); zoneDone++; } }
  let smoothDone = 0;
  function smoothTo(target) {
    while (smoothDone < target) {
      const amt = stepAmt[smoothDone];
      refineSetup(amt);
      record = false;
      if (smoothDone & 1) { smoothNS(amt); smoothEW(amt); } else { smoothEW(amt); smoothNS(amt); }
      record = true;
      solvePCG();
      refineFinish();
      fillSea();
      smoothDone++;
    }
  }
  classify(); exposure(false);
  for (let it = 0; it < iters; it++) {
    if (smoothSteps) smoothTo(Math.floor(((it + 1) * smoothSteps) / iters));
    if (shouldStop && shouldStop()) return null;
    if (it > 0 && it % every === 0) { classify(); exposure(it % refresh !== 0); }
    if (it % refresh === 0 && anyRunoff && kR > 0) route();
    if (zoneSteps) zoneTo(Math.floor(((it + 1) * zoneSteps) / iters));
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
      // the fringe the drained sediment built (up to BASE above the sea) is a
      // beach, not a cliff: cutting it back under water cell by cell drew a
      // dashed rim of pits around every filled basin
      if (smoothSteps && z[k] - sea <= BASE + 1e-3) continue;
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
      if (z[k] >= sea) {
        // the shore has built (or been smoothed) out over this cell: its load settles here
        z[k] += sed[k]; depositedShore += sed[k] * area[j]; sed[k] = 0; continue;
      }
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
  let rest = 0, carry = pending, deepArea = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; if (z[k] < sea - closure) deepArea += area[j]; }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    if (sed[k] <= 0) continue;
    // with no deep sea left (it has all been filled) everything settles where it is
    const d = deepArea > 0 ? Math.min(sed[k], Math.max(0, sea - 5 - z[k])) : sed[k];
    z[k] += d; rest += d * area[j];
    carry += (sed[k] - d) * area[j];
  }
  // the suspended load settles as an even layer, deepest water first in the
  // sense that no cell is raised above `top`: the layer t solves
  // sum(area * min(t, top - z)) = volume (bisection). Deep floor first
  // (top = closure depth), then any water (top = BASE above the sea), then
  // whatever is left lies evenly over everything.
  const spread = (vol, top) => {
    let room = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const r = top - z[j * W + i]; if (r > 0) room += r * area[j]; }
    if (room <= 0) return vol;
    let t;
    if (vol >= room) t = Infinity;
    else {
      let lo = 0, hi = 1;
      const put = (x) => { let v = 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const r = top - z[j * W + i]; if (r > 0) v += Math.min(x, r) * area[j]; } return v; };
      while (put(hi) < vol) hi *= 2;
      for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (put(m) < vol) lo = m; else hi = m; }
      t = hi;
    }
    let used = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i, r = top - z[k]; if (r > 0) { const d = Math.min(t, r); z[k] += d; used += d * area[j]; } }
    return Math.max(0, vol - used);
  };
  if (carry > 0) {
    depositedDeep += carry;
    let left = spread(carry, sea - closure);
    if (left > 0) left = spread(left, fillTop);
    if (left > 0) {
      let at = 0; for (let j = 0; j < H; j++) at += area[j] * W;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) z[j * W + i] += left / at;
    }
  }
  // volume balance and how the coast changed
  let dv = 0, landGained = 0, landLost = 0, coast0 = 0, coast1 = 0, landA = 0, landDz = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, a = area[j];
    dv += (z[k] - bed0[k]) * a;
    const l0 = bed0[k] >= sea, l1 = z[k] >= sea;
    if (l0) { landA += a; landDz += Math.abs(z[k] - bed0[k]) * a; }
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
      pcgIterations: pcgIters, drainedToSeaM3: settled + pending, suspendedM3: pending, meanAbsDzLandM: landA > 0 ? landDz / landA : 0,
      depositedShoreM3: depositedShore, depositedOffshoreM3: depositedDeep, settledInTransitM3: rest,
      zoneMovedM3: zoneMoved, zoneCgIterations: zoneIters,
      balanceErrorM3: dv, balanceRelative: totalOut + crept + zoneMoved > 0 ? Math.abs(dv) / (totalOut + crept + zoneMoved) : 0,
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
  // coast: { shore, land } (the game: gamePlan), or { level, plan } (PR #38's
  // single model / the comparison harness)
  const gp = input.coast && (input.coast.shore || input.coast.land) ? gamePlan(input.coast.shore || 0, input.coast.land || 0) : null;
  const cL = gp ? 1 : input.coast?.level || 0, iL = input.ice?.level || 0;
  const share = (cL ? 1 : 0) + (iL ? 1 : 0) || 1;
  let done = 0;
  const prog = (f) => onProgress && onProgress((done + f) / share);
  let bed = input.bed, coastStats = null;
  if (cL) {
    const seaIce = seaIceShareFrom(temp, input.bed, W, input.cryo, input.obliquity, input.sea);
    const r = evolveCoast({ bed: input.bed, W, H, sea: input.sea, radius: input.radius, seaIce, temp, precip,
      level: cL, plan: gp || input.coast?.plan || null,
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
