// Node regression tests for the long-term change models (evolve-core.js).
// Runs on the committed stage fields; no browser. Exit code 1 on any failure.
//   node tools/unified/test_evolve.mjs            core checks (Earth + Mars + Moon)
//   BODIES=all node ...                           + level 1 coast+ice on all 16 bodies
//   ERAS=all node ...                             + level 1 coast+ice on all 147 Earth eras
import fs from "node:fs";
import { loadBody, VIEWER } from "./evolve_harness.mjs";
import { runEnvironment, evolveIce, seedOf } from "../../anti-kytera/viewer/js/evolve-core.js";
const rules = JSON.parse(fs.readFileSync(`${VIEWER}/rules/response_rules.json`, "utf8"));
const fails = [], results = {};
const check = (ok, msg) => { if (!ok) fails.push(msg); console.log(ok ? "  ok  " : "  FAIL", msg); };
const hash = (a) => { if (!a) return "null"; let h = 2166136261; const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619); return (h >>> 0).toString(16); };
function input(id, { coast = 0, ice = 0, dT = 0, sea = 0, complexity = 1, bridge = 1 } = {}) {
  const { cfg, F } = loadBody(id), b = cfg.body;
  return { bed: F.bed, baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, dT, sea, radius: b.radiusMetres,
    gravity: b.assumedGravityMps2 || 9.80665, obliquity: b.axialTiltDegrees ?? 0, spin: b.rotationDirection ?? 1,
    cryo: rules.cryo, precipPerK: rules.physics.precipPerK, polarAmplification: rules.cryo.polarAmplification,
    coast: { level: coast, complexity, bridge }, ice: { level: ice }, seed: seedOf(id) };
}
const run = (id, o) => { const t = performance.now(); const r = runEnvironment(input(id, o)); r.wall = performance.now() - t; return r; };
const f = (x, d = 1) => (+x).toFixed(d);

console.log("1. OFF changes nothing");
{ const r = run("kasoku-sekai", {}); check(r.bed === null && r.iceH === null && r.dSea === 0 && r.dTfb === 0, "OFF returns no field and no offsets"); }

console.log("2. coast levels (Earth): mass balance, reproducibility, deterministic");
for (const L of [1, 3, 5]) {
  const r = run("kasoku-sekai", { coast: L }), k = r.stats.coast;
  results[`earth coast ${L}`] = { ms: Math.round(r.wall), gainedKm2: Math.round(k.landGainedKm2), lostKm2: Math.round(k.landLostKm2), coastKm: [Math.round(k.coastLengthBeforeKm), Math.round(k.coastLengthAfterKm)], balance: k.balanceRelative };
  console.log(`   L${L} ${f(r.wall / 1000)} s  +${f(k.landGainedKm2 / 1e6, 2)} / -${f(k.landLostKm2 / 1e6, 2)} M km2  coast ${Math.round(k.coastLengthBeforeKm)} -> ${Math.round(k.coastLengthAfterKm)} km  balance ${k.balanceRelative.toExponential(1)}`);
  check(Math.abs(k.balanceRelative) < 1e-6, `L${L} eroded = deposited (relative error ${k.balanceRelative.toExponential(1)})`);
  check(k.erodedM3 > 0 && k.landLostKm2 > 0 && k.landGainedKm2 > 0, `L${L} both erosion and deposition happen`);
  if (L === 3) {
    const again = run("kasoku-sekai", { coast: L });
    check(hash(again.bed) === hash(r.bed), "same settings twice give the identical bed (no accumulation)");
    // away from the sea only rivers act: high ground (>2000 m) is never built
    // up, most of it is untouched, and valleys are cut by tens of metres
    const { F } = loadBody("kasoku-sekai"); const d = [];
    for (let i = 0; i < F.bed.length; i++) if (F.bed[i] > 2000) d.push(r.bed[i] - F.bed[i]);
    d.sort((a, b) => a - b);
    console.log(`   high ground: deepest cut ${f(d[0])} m, median ${f(d[d.length >> 1], 2)} m, highest rise ${f(d.at(-1), 2)} m`);
    check(d.at(-1) <= 0.01 && d[d.length >> 1] === 0 && d[0] > -200, "high ground: only river valleys cut (no build-up, most untouched, cuts < 200 m)");
  }
}
{ const lo = run("kasoku-sekai", { coast: 3, bridge: 0.6 }).stats.coast, hi = run("kasoku-sekai", { coast: 3, bridge: 1.4 }).stats.coast;
  console.log(`   陸橋傾向 0.6 -> 1.4: land gained ${f(lo.landGainedKm2 / 1e6, 2)} -> ${f(hi.landGainedKm2 / 1e6, 2)} M km2`);
  check(hi.landGainedKm2 > lo.landGainedKm2, "stronger 陸橋傾向 builds more new land (spits, bridges, infill)");
  const c0 = run("kasoku-sekai", { coast: 3, complexity: 0.6 }).stats.coast, c1 = run("kasoku-sekai", { coast: 3, complexity: 1.4 }).stats.coast;
  console.log(`   入り組み 0.6 -> 1.4: coast length ${Math.round(c0.coastLengthAfterKm)} -> ${Math.round(c1.coastLengthAfterKm)} km`);
  check(c1.coastLengthAfterKm > c0.coastLengthAfterKm, "more 入り組み gives a longer (more indented) coastline");
  results["bridge/complexity"] = { gainedLow: lo.landGainedKm2, gainedHigh: hi.landGainedKm2, coastLow: c0.coastLengthAfterKm, coastHigh: c1.coastLengthAfterKm }; }

console.log("3. ice (Earth, level 3/5): warm, cold, very cold, snowball, rewarm, water");
const ice = {};
for (const [name, dT, L] of [["warm +4", 4, 3], ["present", 0, 3], ["cold -8", -8, 5], ["very cold -16", -16, 5], ["extreme -24", -24, 5]]) {
  const r = run("kasoku-sekai", { ice: L, dT }), s = r.stats.ice;
  ice[name] = r;
  results[`earth ice ${name}`] = { ms: Math.round(r.wall), dSea: +f(r.dSea), dTfb: +f(r.dTfb, 2), oceanIce: +f(s.oceanIceShare, 3), snowball: s.snowball, maxH: Math.round(s.maxThicknessM) };
  console.log(`   ${name.padEnd(14)} L${L} ${f(r.wall / 1000)} s  dSea ${f(r.dSea)} m  dTfb ${f(r.dTfb, 2)}  ocean ice ${f(100 * s.oceanIceShare)}%  snowball ${s.snowball}  max ${Math.round(s.maxThicknessM)} m`);
}
check(!ice["warm +4"].stats.ice.snowball && !ice["present"].stats.ice.snowball, "warm and present do not freeze, at the strongest level used");
check(ice["cold -8"].dSea < -40, `cold (-8 K) stores water in ice: sea falls (${f(ice["cold -8"].dSea)} m)`);
check(ice["very cold -16"].dSea < ice["cold -8"].dSea, "colder stores more");
check(ice["extreme -24"].stats.ice.snowball, "extreme cold (-24 K, mean -10 C) reaches a snowball");
check(ice["cold -8"].dTfb < 0 && ice["extreme -24"].dTfb < ice["cold -8"].dTfb, "ice-albedo feedback cools, more with more ice");
check(ice["extreme -24"].stats.ice.liquidUnderIceOrOpenShare > 0, "a snowball still keeps liquid water under the ice");
{ // rewarm: start from the snowball's ice and run at the present temperature
  const { cfg, F } = loadBody("kasoku-sekai"), b = cfg.body, sb = ice["extreme -24"];
  const r = evolveIce({ bed: F.bed, W: 1440, H: 720, sea: 0, temp: F.T_fit, precip: F.P_fit, iceStart: sb.iceH,
    baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, radius: b.radiusMetres, gravity: 9.80665, obliquity: b.axialTiltDegrees, cryo: rules.cryo, level: 5 });
  console.log(`   rewarm from snowball: volume ${f(sb.stats.ice.iceVolumeKm3 / 1e6, 1)} -> ${f(r.stats.iceVolumeKm3 / 1e6, 1)} M km3, ocean ice ${f(100 * r.stats.oceanIceShare)}%`);
  check(r.stats.iceVolumeKm3 < sb.stats.ice.iceVolumeKm3, "rewarming melts ice back");
  results["rewarm"] = { fromKm3: sb.stats.ice.iceVolumeKm3, toKm3: r.stats.iceVolumeKm3, oceanIce: r.stats.oceanIceShare };
}
{ const r = run("kasoku-sekai", { ice: 3, dT: 0 }), a = run("kasoku-sekai", { ice: 3, dT: 0 });
  check(hash(r.iceH) === hash(a.iceH) && r.dSea === a.dSea, "ice runs are reproducible"); }

console.log("4. coast + ice together");
{ const r = run("kasoku-sekai", { coast: 2, ice: 3, dT: -8 });
  check(r.bed && r.iceH && Math.abs(r.stats.coast.balanceRelative) < 1e-6 && r.dSea < 0, `both on: bed and ice returned, coast balanced, sea ${f(r.dSea)} m`);
  results["both"] = { ms: Math.round(r.wall), dSea: r.dSea }; }

console.log("5. other bodies");
const bodies = process.env.BODIES === "all" ? JSON.parse(fs.readFileSync(`${VIEWER}/worlds/index.json`)).worlds.map((w) => w.id).filter((x) => x !== "kasoku-sekai") : ["mars", "moon"];
for (const id of bodies) {
  try {
    const r = run(id, { coast: 1, ice: 1, dT: 0 });
    const ok = r.bed && r.bed.every(Number.isFinite) && r.iceH.every(Number.isFinite) && Math.abs(r.stats.coast.balanceRelative) < 1e-6;
    console.log(`   ${id.padEnd(10)} ${f(r.wall / 1000)} s  dSea ${f(r.dSea)}  balance ${r.stats.coast.balanceRelative.toExponential(1)}`);
    check(ok, `${id}: finite fields, balanced coast`);
    results[`body ${id}`] = { ms: Math.round(r.wall), dSea: r.dSea };
  } catch (e) { check(false, `${id}: ${e.message}`); }
}
if (process.env.ERAS === "all") {
  console.log("6. all Earth eras (level 1 coast + ice)");
  const idx = JSON.parse(fs.readFileSync(`${VIEWER}/worlds/earth-eras/index.json`));
  const eras = [...idx.past, ...idx.future.flatMap((s) => [...s.eras, ...s.published])];
  let n = 0, worst = 0;
  for (const e of eras) {
    try {
      const r = run(e.id, { coast: 1, ice: 1, dT: 0 });
      const ok = r.bed.every(Number.isFinite) && Math.abs(r.stats.coast.balanceRelative) < 1e-6;
      worst = Math.max(worst, r.wall); if (ok) n++; else check(false, `${e.id}: not finite or unbalanced`);
    } catch (err) { check(false, `${e.id}: ${err.message}`); }
  }
  check(n === eras.length, `${n}/${eras.length} eras ran (slowest ${f(worst / 1000)} s)`);
  results.eras = { ran: n, total: eras.length, slowestMs: Math.round(worst) };
}
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
