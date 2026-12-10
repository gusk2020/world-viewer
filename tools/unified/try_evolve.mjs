import { loadBody } from "./evolve_harness.mjs";
import { evolveCoast, evolveIce } from "../../anti-kytera/viewer/js/evolve-core.js";
const id = process.argv[2] || "kasoku-sekai", mode = process.argv[3] || "coast", level = +(process.argv[4] || 3), dT = +(process.argv[5] || 0);
const { cfg, F } = loadBody(id);
const body = cfg.body;
const rules = JSON.parse((await import("node:fs")).readFileSync(new URL("../../anti-kytera/viewer/rules/response_rules.json", import.meta.url)));
const t0 = performance.now();
if (mode === "coast") {
  const r = evolveCoast({ bed: F.bed, W: 1440, H: 720, sea: 0, radius: body.radiusMetres, temp: F.T_fit, precip: F.P_fit, level, seed: 7, spin: body.rotationDirection ?? 1 });
  console.log(id, "coast", level, (performance.now() - t0).toFixed(0) + " ms", JSON.stringify(r.stats));
} else {
  const amp = (j) => 1 + 0.8 * (Math.sin(((j + 0.5) / 90 - 0.5) * Math.PI) ** 2 - 1 / 3);
  const T = F.T_fit.map((v, k) => v + dT * amp(Math.floor(k / 180)));
  const P = F.P_fit.map((v, k) => v * Math.exp(0.03 * dT * amp(Math.floor(k / 180))));
  // sea-ice share of the year, as the stages compute it (stage-respond.js)
  const C = rules.cryo, obl = (body.axialTiltDegrees ?? 0) * Math.PI / 180;
  const Q = (lat, dec) => { const h0 = Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(dec)))); return (1361 / Math.PI) * (h0 * Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.sin(h0)); };
  const share = new Float32Array(720 * 360);
  for (let j = 0; j < 360; j++) { const lat = ((j + 0.5) / 360 - 0.5) * Math.PI, rng = C.rangeSeaPerWm2 * Math.abs(Q(lat, obl) - Q(lat, -obl));
    for (let i = 0; i < 720; i++) { const t = T[Math.floor(j / 4) * 180 + Math.floor(i / 4)]; share[j * 720 + i] = F.bed[j * 2 * 1440 + i * 2] >= 0 ? 0 : rng < 0.5 ? (t < C.seaIceAirC ? 1 : 0) : Math.acos(Math.max(-1, Math.min(1, (t - C.seaIceAirC) / (rng / 2)))) / Math.PI; } }
  const r = evolveIce({ seaIceShare: share, bed: F.bed, W: 1440, H: 720, sea: 0, temp: T, precip: P, iceStart: F.H_fit, radius: body.radiusMetres, obliquity: body.axialTiltDegrees ?? 0, cryo: rules.cryo, level, years: process.env.YRS ? +process.env.YRS : undefined, debug: process.env.DBG ? (d) => console.log(JSON.stringify(d)) : null });
  console.log(id, "ice", level, "dT", dT, (performance.now() - t0).toFixed(0) + " ms", JSON.stringify(r.stats, (k, v) => typeof v === "number" ? +v.toPrecision(4) : v));
}
