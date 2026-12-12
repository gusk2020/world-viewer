// Runs the coast / land split comparison (EVOLVE.md section 8) for one body
// at sea 0 m, base temperature (the viewer's 14 C), ice OFF, and writes
// <out>/<body>_<run>.f32 (1440x720 float32 south-first) and
// <out>/<body>_<run>.json (settings, measured change, mass balance, time,
// sha256 of the evolve-core.js that ran).
// Runs: s<n>l<m> = shore level n with land level m (0 = OFF) via splitPlan;
//       p<n>     = PR #38's single model at level n (COAST_LEVELS, unchanged).
//       g<n>l<m> = the game's coast level n with land level m (gamePlan, EVOLVE.md section 9).
// usage: node tools/unified/split_compare.mjs <out-dir> <body> <run> [...]
import fs from "node:fs";
import crypto from "node:crypto";
import { loadBody, VIEWER } from "./evolve_harness.mjs";
import { measureSplit, bandMask } from "./split_metrics.mjs";
const corePath = `${VIEWER}/js/evolve-core.js`;
const core = await import(corePath);
const engineSha = crypto.createHash("sha256").update(fs.readFileSync(corePath)).digest("hex");
const rules = JSON.parse(fs.readFileSync(`${VIEWER}/rules/response_rules.json`, "utf8"));
// PR #35's 極 (= PR #36's 中) measured with split_metrics.mjs at sea 0 m
const OLD = JSON.parse(fs.readFileSync(new URL("./split_oldkyoku.json", import.meta.url), "utf8"));
const [out, id, ...runs] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const { cfg, F } = loadBody(id), b = cfg.body, mask = bandMask(F.bed);
for (const run of runs) {
  let plan = null, level = 1, shore = 0, land = 0, pr38 = 0, game = false;
  const ms = /^s(\d)l(\d)$/.exec(run), mp = /^p(\d)$/.exec(run), mg = /^g(\d)l(\d)$/.exec(run);
  if (ms) { shore = +ms[1]; land = +ms[2]; plan = core.splitPlan(shore, land); }
  else if (mg) { shore = +mg[1]; land = +mg[2]; plan = core.gamePlan(shore, land); game = true; }
  else if (mp) { pr38 = +mp[1]; level = pr38; }
  else throw new Error(`bad run ${run}`);
  const input = { bed: F.bed, baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, dT: 0, sea: 0, radius: b.radiusMetres,
    gravity: b.assumedGravityMps2 || 9.80665, obliquity: b.axialTiltDegrees ?? 0, spin: b.rotationDirection ?? 1, cryo: rules.cryo,
    precipPerK: rules.physics.precipPerK, polarAmplification: rules.cryo.polarAmplification,
    coast: { level: plan || pr38 ? level : 0, plan }, ice: { level: 0 }, seed: core.seedOf(id) };
  const t = Date.now();
  const r = plan || pr38 ? core.runEnvironment(input) : { bed: Float32Array.from(F.bed), stats: {} };
  const sec = (Date.now() - t) / 1000;
  fs.writeFileSync(`${out}/${id}_${run}.f32`, Buffer.from(r.bed.buffer));
  const m = measureSplit(F.bed, r.bed, b.radiusMetres, mask), o = OLD[id], st = r.stats.coast || {};
  const rec = { body: id, name: cfg.name || id, radiusMetres: b.radiusMetres, run, shore, land, pr38, game,
    shoreTarget: (game ? core.GAME_SHORE_TARGETS : core.SHORE_TARGETS)[shore], landTarget: core.LAND_TARGETS[land], bedHash: core.bedHash(r.bed), pr38Target: pr38 ? core.STRENGTH_TARGETS[pr38] : 0,
    plan, ...m,
    factorLand: m.landMeanAbsDz / o.landMeanAbsDz, factorBand: m.bandMeanAbsDz / o.bandMeanAbsDz, factorShoreArea: m.shoreMovedKm2 / o.shoreMovedKm2,
    balanceRelative: st.balanceRelative || 0, balanceErrorM3: st.balanceErrorM3 || 0,
    movedKm3: ((st.erodedM3 || 0) + (st.creptM3 || 0) + (st.zoneMovedM3 || 0)) / 1e9, seconds: sec, engineSha256: engineSha };
  fs.writeFileSync(`${out}/${id}_${run}.json`, JSON.stringify(rec, null, 1));
  console.log(id, run, `land x${rec.factorLand.toFixed(1)} band x${rec.factorBand.toFixed(1)} shoreArea x${rec.factorShoreArea.toFixed(1)} interior ${m.interiorMeanAbsDz.toFixed(1)} m bal ${rec.balanceRelative.toExponential(1)} ${sec.toFixed(1)} s`);
}
