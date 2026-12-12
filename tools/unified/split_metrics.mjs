// Change measures for the coast / land comparison (EVOLVE.md section 8).
// All area-weighted (cos latitude) on the 1440 x 720 south-first bed, sea 0 m.
//   landMeanAbsDz   mean |dz| over the ORIGINAL land: the yardstick of PR #37 /
//                   #38 (divided by the PR #36 極's value = "old 極" factor)
//   bandMeanAbsDz   mean |dz| over the coastal band: cells within BAND cells
//                   (Chebyshev, ~8 cells = 85 km on Mercury) of the original
//                   shoreline, land and water side: the coast yardstick
//   interiorMeanAbsDz mean |dz| over original land OUTSIDE the band
//   shoreMovedKm2   area that changed between land and sea
//   coastLenRatio   coastline length after / before (cell-edge count)
//   rough           land roughness (5x5 high-pass rms) after / before
export const BAND = 8;
const W = 1440, H = 720;
export function bandMask(b0, sea = 0) {
  const shore = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, l = b0[k] >= sea, e = j * W + ((i + 1) % W);
    if ((b0[e] >= sea) !== l) { shore[k] = 1; shore[e] = 1; }
    if (j + 1 < H && (b0[k + W] >= sea) !== l) { shore[k] = 1; shore[k + W] = 1; }
  }
  // Chebyshev dilation by BAND (rows, then columns)
  const t = new Uint8Array(W * H), m = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let s = 0; for (let a = -BAND; a <= BAND && !s; a++) s = shore[j * W + ((i + a + W) % W)];
    t[j * W + i] = s;
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let s = 0; for (let b = -BAND; b <= BAND && !s; b++) { const jj = j + b; if (jj >= 0 && jj < H) s = t[jj * W + i]; }
    m[j * W + i] = s;
  }
  return m;
}
export function measureSplit(b0, b1, R, mask = bandMask(b0)) {
  let A = 0, sd = 0, bA = 0, bd = 0, iA = 0, id = 0, r0 = 0, r1 = 0, moved = 0, tot = 0, c0 = 0, c1 = 0, land1 = 0, peak = -1e9;
  const hp = (z, j, i) => { let s = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) s += z[(j + y) * W + ((i + x + W) % W)]; return z[j * W + i] - s / 25; };
  for (let j = 0; j < H; j++) {
    const a = Math.cos(((j + 0.5) / H - 0.5) * Math.PI);
    for (let i = 0; i < W; i++) {
      const k = j * W + i, l0 = b0[k] >= 0, l1 = b1[k] >= 0, d = Math.abs(b1[k] - b0[k]);
      tot += a; if (l0 !== l1) moved += a; if (l1) land1 += a; if (b1[k] > peak) peak = b1[k];
      const e = j * W + ((i + 1) % W);
      if ((b0[e] >= 0) !== l0) c0++; if ((b1[e] >= 0) !== l1) c1++;
      if (j + 1 < H) { if ((b0[k + W] >= 0) !== l0) c0++; if ((b1[k + W] >= 0) !== l1) c1++; }
      if (mask[k]) { bA += a; bd += a * d; }
      if (!l0 || j < 2 || j >= H - 2) continue;
      A += a; sd += a * d;
      if (!mask[k]) { iA += a; id += a * d; }
      if ((i + j) % 3 === 0) { const h0 = hp(b0, j, i), h1 = hp(b1, j, i); r0 += a * h0 * h0; r1 += a * h1 * h1; }
    }
  }
  const s = 4 * Math.PI * R * R / 1e6 / tot;
  return { landMeanAbsDz: sd / A, bandMeanAbsDz: bd / bA, interiorMeanAbsDz: iA ? id / iA : 0, shoreMovedKm2: moved * s,
    coastLenRatio: c1 / c0, rough: Math.sqrt(r1 / r0), landKm2: land1 * s, peakM: peak };
}
