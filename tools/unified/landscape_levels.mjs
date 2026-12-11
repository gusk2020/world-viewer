// Runs OFF + the five terrain-smoothing levels on the given bodies at sea
// 0 m and the base temperature and writes <out>/<body>_L<n>.f32 plus
// <out>/levels.json (strength factor against the previous engine's 極, mean
// height change, roughness, coast change, land area, peak, mass balance,
// time). Used for the gallery and EVOLVE.md section 7.
// usage: node tools/unified/landscape_levels.mjs <out-dir> [body ...]
import fs from "node:fs";
import { loadBody, VIEWER } from "./evolve_harness.mjs";
const core = await import(`${VIEWER}/js/evolve-core.js`);
const rules = JSON.parse(fs.readFileSync(`${VIEWER}/rules/response_rules.json`, "utf8"));
// the previous engine's 極 (PR #36), mean |dz| over the land at sea 0 m: the yardstick
const OLD_KYOKU = { mercury: 4.9257, moon: 6.3567, mars: 2.4654, "kasoku-sekai": 3.6187 };
const out = process.argv[2], bodies = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(OLD_KYOKU);
fs.mkdirSync(out, { recursive: true });
const metaPath = `${out}/levels.json`, meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : {};
const W = 1440, H = 720;
function measure(b0, b1, R) {
  let A = 0, sd = 0, r0 = 0, r1 = 0, land0 = 0, land1 = 0, gain = 0, lost = 0, tot = 0, peak = -1e9;
  const hp = (z, j, i) => { let s = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) s += z[(j + y) * W + ((i + x + W) % W)]; return z[j * W + i] - s / 25; };
  for (let j = 0; j < H; j++) { const a = Math.cos(((j + 0.5) / H - 0.5) * Math.PI);
    for (let i = 0; i < W; i++) { const k = j * W + i, l0 = b0[k] >= 0, l1 = b1[k] >= 0;
      tot += a; if (l0) land0 += a; if (l1) land1 += a; if (l1 && !l0) gain += a; if (l0 && !l1) lost += a; if (b1[k] > peak) peak = b1[k];
      if (!l0 || j < 2 || j >= H - 2) continue;
      A += a; sd += a * Math.abs(b1[k] - b0[k]);
      if ((i + j) % 3 === 0) { const h0 = hp(b0, j, i), h1 = hp(b1, j, i); r0 += a * h0 * h0; r1 += a * h1 * h1; } } }
  const s = 4 * Math.PI * R * R / 1e6 / tot;
  return { meanAbsDz: sd / A, rough: Math.sqrt(r1 / r0), landKm2: land1 * s, landBeforeKm2: land0 * s, gainedKm2: gain * s, lostKm2: lost * s, peakM: peak };
}
for (const id of bodies) {
  const { cfg, F } = loadBody(id), b = cfg.body;
  const levels = [];
  for (let L = 0; L <= 5; L++) {
    const input = { bed: F.bed, baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, dT: 0, sea: 0, radius: b.radiusMetres,
      gravity: b.assumedGravityMps2 || 9.80665, obliquity: b.axialTiltDegrees ?? 0, spin: b.rotationDirection ?? 1, cryo: rules.cryo,
      precipPerK: rules.physics.precipPerK, polarAmplification: rules.cryo.polarAmplification, coast: { level: L }, ice: { level: 0 }, seed: core.seedOf(id) };
    const t = Date.now(), r = L ? core.runEnvironment(input) : { bed: Float32Array.from(F.bed), stats: {} }, ms = Date.now() - t;
    fs.writeFileSync(`${out}/${id}_L${L}.f32`, Buffer.from(r.bed.buffer));
    const m = measure(F.bed, r.bed, b.radiusMetres), k = r.stats.coast || {};
    levels.push({ level: L, target: core.STRENGTH_TARGETS[L], factor: m.meanAbsDz / OLD_KYOKU[id], ...m, balance: k.balanceRelative || 0,
      drainedKm3: (k.drainedToSeaM3 || 0) / 1e9, seconds: ms / 1000 });
    console.log(id, L, "x" + (m.meanAbsDz / OLD_KYOKU[id]).toFixed(1), (ms / 1000).toFixed(1) + " s");
  }
  meta[id] = { name: cfg.name || id, radiusMetres: b.radiusMetres, oldKyokuMeanAbsDzM: OLD_KYOKU[id], levels };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 1));
}
