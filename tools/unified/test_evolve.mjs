// Node regression tests for the long-term change models (evolve-core.js).
// Runs on the committed stage fields; no browser. Exit code 1 on any failure.
//   node tools/unified/test_evolve.mjs            core checks (Earth + Mars + Moon)
//   BODIES=all node ...                           + level 1 coast+ice on all 16 bodies
//   ERAS=all node ...                             + level 1 coast+ice on all 147 Earth eras
//   SPLIT=1 node ...                              + the coast / land split models (EVOLVE.md section 8)
//   GAME=1 node ...                               + the game's coast / land ladders (EVOLVE.md section 9)
//   SHARD=k/n                                     run every n-th body / era starting at k (parallel runs)
// Sections 4-6 run the game's path: coast { shore, land } + ice.
import fs from "node:fs";
import { loadBody, VIEWER } from "./evolve_harness.mjs";
import { runEnvironment, evolveIce, seedOf, splitPlan, gamePlan, GAME_SHORE_LEVELS, LAND_LEVELS } from "../../anti-kytera/viewer/js/evolve-core.js";
import { measureSplit } from "./split_metrics.mjs";
const rules = JSON.parse(fs.readFileSync(`${VIEWER}/rules/response_rules.json`, "utf8"));
const fails = [], results = {};
const check = (ok, msg) => { if (!ok) fails.push(msg); console.log(ok ? "  ok  " : "  FAIL", msg); };
const hash = (a) => { if (!a) return "null"; let h = 2166136261; const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619); return (h >>> 0).toString(16); };
function input(id, { coast = 0, shore = 0, land = 0, ice = 0, dT = 0, sea = 0 } = {}) {
  const { cfg, F } = loadBody(id), b = cfg.body;
  return { bed: F.bed, baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, dT, sea, radius: b.radiusMetres,
    gravity: b.assumedGravityMps2 || 9.80665, obliquity: b.axialTiltDegrees ?? 0, spin: b.rotationDirection ?? 1,
    cryo: rules.cryo, precipPerK: rules.physics.precipPerK, polarAmplification: rules.cryo.polarAmplification,
    coast: shore || land ? { shore, land } : { level: coast }, ice: { level: ice }, seed: seedOf(id) };
}
const run = (id, o) => { const t = performance.now(); const r = runEnvironment(input(id, o)); r.wall = performance.now() - t; return r; };
const f = (x, d = 1) => (+x).toFixed(d);

console.log("1. OFF changes nothing");
{ const r = run("kasoku-sekai", {}); check(r.bed === null && r.iceH === null && r.dSea === 0 && r.dTfb === 0, "OFF returns no field and no offsets"); }

console.log("2. coast + land smoothing (Earth, Mercury): mass balance, reproducibility, smoothing, strength order");
// Mean height change over the original land, and the remaining small-scale
// relief (height minus its 5x5 mean, rms, against the original's)
function smoothing(bed0, bed1) {
  const W = 1440, H = 720; let A = 0, sd = 0, r0 = 0, r1 = 0;
  const hp = (z, k, j, i) => { let t = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) t += z[(j + y) * W + ((i + x + W) % W)]; return z[k] - t / 25; };
  for (let j = 2; j < H - 2; j++) { const a = Math.cos(((j + 0.5) / H - 0.5) * Math.PI);
    for (let i = 0; i < W; i++) { const k = j * W + i; if (bed0[k] < 0) continue; A += a; sd += a * Math.abs(bed1[k] - bed0[k]);
      if ((i + j) % 3 === 0) { const h0 = hp(bed0, k, j, i), h1 = hp(bed1, k, j, i); r0 += a * h0 * h0; r1 += a * h1 * h1; } } }
  return { meanAbsDz: sd / A, rough: Math.sqrt(r1 / r0) };
}
// the previous engine's 極 changed the land by this much on average (m)
// (EVOLVE.md section 6): the yardstick for the strength factors
const OLD_MAX_DZ = { "kasoku-sekai": 3.62, mercury: 4.93 };
const changed = {}, sm = {};
for (const id of ["kasoku-sekai", "mercury"]) {
  const { F } = loadBody(id);
  let maxBefore = -Infinity; for (const v of F.bed) if (v > maxBefore) maxBefore = v;
  sm[id] = {};
  for (const L of [1, 2, 3, 4, 5]) {
    const r = run(id, { coast: L }), k = r.stats.coast, m = smoothing(F.bed, r.bed);
    sm[id][L] = m;
    if (id === "kasoku-sekai") changed[L] = k.landGainedKm2 + k.landLostKm2;
    const x = m.meanAbsDz / OLD_MAX_DZ[id];
    results[`${id} coast ${L}`] = { ms: Math.round(r.wall), factor: +f(x), meanAbsDzM: +f(m.meanAbsDz), roughness: +f(m.rough, 3), gainedKm2: Math.round(k.landGainedKm2), lostKm2: Math.round(k.landLostKm2), erodedKm3: Math.round(k.erodedM3 / 1e9), creptKm3: Math.round(k.creptM3 / 1e9), balance: k.balanceRelative };
    console.log(`   ${id} L${L} ${f(r.wall / 1000)} s  x${f(x)} (mean |dz| ${f(m.meanAbsDz)} m)  roughness ${f(m.rough, 3)}  +${f(k.landGainedKm2 / 1e6, 2)} / -${f(k.landLostKm2 / 1e6, 2)} M km2  balance ${k.balanceRelative.toExponential(1)}`);
    check(Math.abs(k.balanceRelative) < 1e-6, `${id} L${L} eroded = deposited (relative error ${k.balanceRelative.toExponential(1)})`);
    check(k.erodedM3 > 0 && k.landLostKm2 + k.landGainedKm2 > 0 && k.creptM3 > 0, `${id} L${L} erosion, deposition and smoothing all happen`);
    let maxAfter = -Infinity; for (const v of r.bed) if (v > maxAfter) maxAfter = v;
    check(maxAfter <= maxBefore + 1e-3, `${id} L${L} nothing is raised above the highest original peak (${f(maxAfter)} <= ${f(maxBefore)} m)`);
    if (L === 5 && id === "mercury") {
      const again = run(id, { coast: L });
      check(hash(again.bed) === hash(r.bed), "極 twice gives the identical bed (no accumulation, deterministic)");
      // 500x is out of reach: planing all of Mercury's land to sea level is ~183x
      check(x > 150, `Mercury 極 reaches the planation ceiling (x${f(x)}; target 500x unreachable)`);
    }
    if (id === "mercury" && L <= 3) { const tg = [0, 20, 50, 100][L]; check(x > 0.9 * tg && x < 1.1 * tg, `Mercury L${L} is about ${tg}x the old 極 (x${f(x)})`); }
    // new land is attached to the shore: hardly any one-cell islets
    if (L >= 3) {
      let gained = 0, lone = 0;
      for (let j = 1; j < 719; j++) for (let i = 0; i < 1440; i++) {
        const q = j * 1440 + i;
        if (!(r.bed[q] >= 0 && F.bed[q] < 0)) continue;
        gained++;
        let nb = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if ((a || b) && r.bed[(j + b) * 1440 + ((i + a + 1440) % 1440)] >= 0) nb++;
        if (!nb) lone++;
      }
      check(lone < 0.005 * gained, `${id} L${L} new land attached to the shore (${lone} lone cells of ${gained})`);
    }
  }
  const L5 = [1, 2, 3, 4, 5];
  check(L5.every((L, n) => !n || (sm[id][L].meanAbsDz > sm[id][L - 1].meanAbsDz && sm[id][L].rough <= sm[id][L - 1].rough + 0.01)),
    `${id}: stronger levels change more and smooth more (x ${L5.map((L) => f(sm[id][L].meanAbsDz / OLD_MAX_DZ[id])).join(" < ")}; roughness ${L5.map((L) => f(sm[id][L].rough, 2)).join(" / ")})`);
}
check(changed[5] > 4 * changed[1], `Earth 極 moves the coast far more than 微 (${f(changed[5] / 1e6, 2)} vs ${f(changed[1] / 1e6, 2)} M km2)`);
check(sm.mercury[5].rough < 0.05, `Mercury 極 removes the small-scale relief (roughness ${f(sm.mercury[5].rough, 3)})`);

console.log("3. ice (Earth): warm, cold, very cold, snowball, rewarm, water, strength order");
const ice = {};
for (const [name, dT, L] of [["warm +4", 4, 5], ["present", 0, 5], ["cold -6 中", -6, 3], ["cold -6 強", -6, 4], ["cold -6 極", -6, 5], ["cold -8", -8, 5],
  ["very cold -16 中", -16, 3], ["very cold -16 極", -16, 5], ["extreme -24", -24, 5]]) {
  const r = run("kasoku-sekai", { ice: L, dT }), s = r.stats.ice;
  ice[name] = r;
  results[`earth ice ${name}`] = { level: L, ms: Math.round(r.wall), meanSpeed: +f(s.meanSpeedMYr ?? 0), fastMkm2: +f((s.fastFlowKm2 ?? 0) / 1e6, 2), dSea: +f(r.dSea), dTfb: +f(r.dTfb, 2), oceanIce: +f(s.oceanIceShare, 3), snowball: s.snowball, maxH: Math.round(s.maxThicknessM), volMkm3: +f(s.iceVolumeKm3 / 1e6, 1), landMkm2: +f(s.landIceKm2 / 1e6, 1), marineMkm2: +f(s.groundedMarineKm2 / 1e6, 1) };
  console.log(`   ${name.padEnd(17)} L${L} ${f(r.wall / 1000)} s  dSea ${f(r.dSea)} m  dTfb ${f(r.dTfb, 2)}  vol ${f(s.iceVolumeKm3 / 1e6)} M km3  land ${f(s.landIceKm2 / 1e6)} marine ${f(s.groundedMarineKm2 / 1e6)} M km2  ocean ice ${f(100 * s.oceanIceShare)}%  snowball ${s.snowball}  max ${Math.round(s.maxThicknessM)} m  speed ${f(s.meanSpeedMYr ?? 0)} m/yr`);
}
const st = (n) => ice[n].stats.ice;
check(!st("warm +4").snowball && !st("present").snowball && ice["warm +4"].dSea > -10 && ice["present"].dSea > -15 && st("warm +4").landIceKm2 < 8e6, `warm and present do not freeze at 極 (dSea ${f(ice["warm +4"].dSea)} / ${f(ice["present"].dSea)} m)`);
// At a fixed temperature the ice is in equilibrium by 中 (EVOLVE.md
// "Strength"): 強 / 極 add basal sliding (ice streams), so they flow faster and
// redistribute the ice without storing much more or less water.
check(st("cold -6 極").meanSpeedMYr > 1.15 * st("cold -6 中").meanSpeedMYr && st("cold -6 強").meanSpeedMYr > st("cold -6 中").meanSpeedMYr && st("cold -6 極").fastFlowKm2 > 1.8 * st("cold -6 中").fastFlowKm2 && st("cold -6 強").fastFlowKm2 > st("cold -6 中").fastFlowKm2,
  `cold (-6 K): ice flows faster at 強 / 極 (mean ${["中", "強", "極"].map((l) => f(st(`cold -6 ${l}`).meanSpeedMYr)).join(" / ")} m/yr, fast-flow area ${["中", "強", "極"].map((l) => f(st(`cold -6 ${l}`).fastFlowKm2 / 1e6, 2)).join(" / ")} M km2)`);
check(Math.abs(ice["cold -6 極"].dSea - ice["cold -6 中"].dSea) < 0.15 * Math.abs(ice["cold -6 中"].dSea), "cold (-6 K): water stored in ice stays within 15 % of 中");
check(ice["very cold -16 極"].dSea > ice["very cold -16 中"].dSea - 30 && st("very cold -16 極").maxThicknessM < st("very cold -16 中").maxThicknessM * 1.05,
  `very cold (-16 K): 極 does not deepen the sea-level fall (${f(ice["very cold -16 極"].dSea)} vs ${f(ice["very cold -16 中"].dSea)} m) or thicken the ice (${Math.round(st("very cold -16 極").maxThicknessM)} vs ${Math.round(st("very cold -16 中").maxThicknessM)} m)`);
check(ice["cold -8"].dSea < -40, `cold (-8 K) stores water in ice: sea falls (${f(ice["cold -8"].dSea)} m)`);
check(ice["very cold -16 極"].dSea < ice["cold -8"].dSea, "colder stores more");
check(st("extreme -24").snowball, "extreme cold (-24 K, mean -10 C) reaches a snowball");
check(ice["cold -8"].dTfb < 0 && ice["extreme -24"].dTfb < ice["cold -8"].dTfb, "ice-albedo feedback cools, more with more ice");
check(st("extreme -24").liquidUnderIceOrOpenShare > 0, "a snowball still keeps liquid water under the ice");
{ // rewarm: start from the snowball's ice and run at the present temperature
  const { cfg, F } = loadBody("kasoku-sekai"), b = cfg.body, sb = ice["extreme -24"];
  const r = evolveIce({ bed: F.bed, W: 1440, H: 720, sea: 0, temp: F.T_fit, precip: F.P_fit, iceStart: sb.iceH,
    baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, radius: b.radiusMetres, gravity: 9.80665, obliquity: b.axialTiltDegrees, cryo: rules.cryo, level: 5 });
  console.log(`   rewarm from snowball: volume ${f(sb.stats.ice.iceVolumeKm3 / 1e6, 1)} -> ${f(r.stats.iceVolumeKm3 / 1e6, 1)} M km3, ocean ice ${f(100 * r.stats.oceanIceShare)}%`);
  check(r.stats.iceVolumeKm3 < sb.stats.ice.iceVolumeKm3 && r.stats.oceanIceShare < 0.5, "rewarming melts ice back (極)");
  results["rewarm"] = { fromKm3: sb.stats.ice.iceVolumeKm3, toKm3: r.stats.iceVolumeKm3, oceanIce: r.stats.oceanIceShare };
}
{ const r = run("kasoku-sekai", { ice: 5, dT: -6 }), a = run("kasoku-sekai", { ice: 5, dT: -6 });
  check(hash(r.iceH) === hash(a.iceH) && r.dSea === a.dSea && hash(r.bed) === hash(a.bed), "ice runs are reproducible (極)"); }

console.log("4. coastline + land smoothing + ice together (game path)");
{ const r = run("kasoku-sekai", { shore: 2, land: 2, ice: 3, dT: -8 });
  check(r.bed && r.iceH && Math.abs(r.stats.coast.balanceRelative) < 1e-9 && r.dSea < 0, `all three on: bed and ice returned, coast balanced, sea ${f(r.dSea)} m`);
  results["both"] = { ms: Math.round(r.wall), dSea: r.dSea }; }

console.log("5. other bodies");
const [shK, shN] = (process.env.SHARD || "0/1").split("/").map(Number), mine = (_, i) => i % shN === shK;
const bodies = (process.env.BODIES === "all" ? JSON.parse(fs.readFileSync(`${VIEWER}/worlds/index.json`)).worlds.map((w) => w.id).filter((x) => x !== "kasoku-sekai") : ["mars", "moon"]).filter(mine);
for (const id of bodies) {
  try {
    const r = run(id, { shore: 1, land: 1, ice: 1, dT: 0 });
    const ok = r.bed && r.bed.every(Number.isFinite) && r.iceH.every(Number.isFinite) && Math.abs(r.stats.coast.balanceRelative) < 1e-6;
    console.log(`   ${id.padEnd(10)} ${f(r.wall / 1000)} s  dSea ${f(r.dSea)}  balance ${r.stats.coast.balanceRelative.toExponential(1)}`);
    check(ok, `${id}: finite fields, balanced coast`);
    results[`body ${id}`] = { ms: Math.round(r.wall), dSea: r.dSea };
  } catch (e) { check(false, `${id}: ${e.message}`); }
}
if (process.env.ERAS === "all") {
  console.log("6. all Earth eras (coastline 微 + land 微 + ice 微)");
  const idx = JSON.parse(fs.readFileSync(`${VIEWER}/worlds/earth-eras/index.json`));
  const eras = [...idx.past, ...idx.future.flatMap((s) => [...s.eras, ...s.published])].filter(mine);
  let n = 0, worst = 0;
  for (const e of eras) {
    try {
      const r = run(e.id, { shore: 1, land: 1, ice: 1, dT: 0 });
      const ok = r.bed.every(Number.isFinite) && Math.abs(r.stats.coast.balanceRelative) < 1e-6;
      worst = Math.max(worst, r.wall); if (ok) n++; else check(false, `${e.id}: not finite or unbalanced`);
    } catch (err) { check(false, `${e.id}: ${err.message}`); }
  }
  check(n === eras.length, `${n}/${eras.length} eras ran (slowest ${f(worst / 1000)} s)`);
  results.eras = { ran: n, total: eras.length, slowestMs: Math.round(worst) };
}
if (process.env.SPLIT) {
  console.log("7. coast / land split models (Mercury)");
  const OLD = JSON.parse(fs.readFileSync(new URL("./split_oldkyoku.json", import.meta.url), "utf8")).mercury;
  const sp = (s, l) => { const i = input("mercury", { coast: 1 }); i.coast.plan = splitPlan(s, l); return runEnvironment(i); };
  const bed0 = loadBody("mercury").F.bed, R = 2439700;
  check(splitPlan(0, 0) === null, "both OFF is no plan (the original terrain)");
  { const r = sp(2, 0), m = measureSplit(bed0, r.bed, R), x = m.bandMeanAbsDz / OLD.bandMeanAbsDz;
    check(Math.abs(r.stats.coast.balanceRelative) < 1e-9 && r.stats.coast.creptM3 === 0 && r.stats.coast.riverErodedM3 === 0,
      `shore 10x only: balanced (${r.stats.coast.balanceRelative.toExponential(1)}), no hillslope smoothing, no rivers`);
    check(x > 9 && x < 12 && m.interiorMeanAbsDz < 1, `shore 10x only: coastal band x${f(x)}, inland beyond the band ${f(m.interiorMeanAbsDz, 2)} m`); }
  { const r = sp(0, 2), m = measureSplit(bed0, r.bed, R), x = m.landMeanAbsDz / OLD.landMeanAbsDz;
    check(Math.abs(r.stats.coast.balanceRelative) < 1e-9 && r.stats.coast.coastErodedM3 === 0 && r.stats.coast.zoneMovedM3 === 0,
      `land 10x only: balanced (${r.stats.coast.balanceRelative.toExponential(1)}), no wave erosion, no coastal-zone smoothing`);
    check(x > 9 && x < 12, `land 10x only: land x${f(x)}`); }
  { const a = sp(3, 3), b = sp(3, 3);
    check(Math.abs(a.stats.coast.balanceRelative) < 1e-9 && hash(a.bed) === hash(b.bed), `shore 20x + land 20x: balanced, identical on a second run (${hash(a.bed)})`); }
}
if (process.env.GAME) {
  console.log("8. the game's ladders (Mercury): coast 20/40/60/80/100x, land 5..50x");
  const OLD = JSON.parse(fs.readFileSync(new URL("./split_oldkyoku.json", import.meta.url), "utf8")).mercury;
  const bed0 = loadBody("mercury").F.bed, R = 2439700;
  check(gamePlan(0, 0) === null, "all OFF is no plan (the original terrain)");
  check(GAME_SHORE_LEVELS[1].zone === splitPlan(3, 0).zone && GAME_SHORE_LEVELS[1].rate === splitPlan(3, 0).rate, "coast 微 is the comparison gallery's shore 20x");
  { const a = runEnvironment(input("mercury", { land: 2 })), i = input("mercury", { coast: 1 }); i.coast.plan = splitPlan(0, 2);
    check(hash(a.bed) === hash(runEnvironment(i).bed), "land levels are the comparison gallery's, bit for bit"); }
  { const r = run("mercury", { shore: 2 }), m = measureSplit(bed0, r.bed, R), x = m.bandMeanAbsDz / OLD.bandMeanAbsDz;
    check(Math.abs(r.stats.coast.balanceRelative) < 1e-9 && r.stats.coast.creptM3 === 0, `coast 弱 only: balanced, no hillslope smoothing`);
    check(x > 37 && x < 44, `coast 弱 (40x): coastal band x${f(x)}`); results.game = { shore2: x }; }
  { const a = run("mercury", { shore: 1, land: 1 }), b = run("mercury", { shore: 1, land: 1 });
    check(Math.abs(a.stats.coast.balanceRelative) < 1e-9 && hash(a.bed) === hash(b.bed), `coast 微 + land 微: balanced, identical on a second run (${hash(a.bed)})`); }
}
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
