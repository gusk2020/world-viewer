// Reference results of the game's terrain-change settings (EVOLVE.md section 9),
// computed in node with the same evolve-core.js the viewer loads. The browser
// smoke test (local and on the live preview) runs the same settings through
// the real 長期変動 panel and compares the result bed's hash with these, so a
// preview that loaded a different engine fails even if its file hash were
// somehow right. Earth (kasoku-sekai), sea 0 m, 14 C, ice OFF.
// usage: node tools/unified/game_reference.mjs [out.json]
import fs from "node:fs";
import crypto from "node:crypto";
import { loadBody, VIEWER } from "./evolve_harness.mjs";
const corePath = `${VIEWER}/js/evolve-core.js`;
const core = await import(corePath);
const rules = JSON.parse(fs.readFileSync(`${VIEWER}/rules/response_rules.json`, "utf8"));
const id = "kasoku-sekai", { cfg, F } = loadBody(id), b = cfg.body;
const runs = [[2, 0], [2, 2], [0, 2]];
const out = { body: id, sea: 0, temp: 14, engineSha256: crypto.createHash("sha256").update(fs.readFileSync(corePath)).digest("hex"), runs: {} };
for (const [shore, land] of runs) {
  const input = { bed: F.bed, baseTemp: F.T_fit, basePrecip: F.P_fit, baseIce: F.H_fit, dT: 0, sea: 0, radius: b.radiusMetres,
    gravity: b.assumedGravityMps2 || 9.80665, obliquity: b.axialTiltDegrees ?? 0, spin: b.rotationDirection ?? 1, cryo: rules.cryo,
    precipPerK: rules.physics.precipPerK, polarAmplification: rules.cryo.polarAmplification,
    coast: { shore, land }, ice: { level: 0 }, seed: core.seedOf(id) };
  const t = Date.now(), r = core.runEnvironment(input);
  const k = r.stats.coast;
  out.runs[`${shore},${land}`] = { bedHash: core.bedHash(r.bed), meanAbsDzLandM: k.meanAbsDzLandM, erodedM3: k.erodedM3, creptM3: k.creptM3, zoneMovedM3: k.zoneMovedM3, seconds: (Date.now() - t) / 1000 };
  console.log(shore, land, out.runs[`${shore},${land}`]);
}
fs.writeFileSync(process.argv[2] || new URL("./game_reference.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
