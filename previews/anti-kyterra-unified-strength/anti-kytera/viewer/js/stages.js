// v2 stages: assembles the stage modules around one shared state, and is
// the only stage module main.js talks to.
//
//   stage-data.js     loading, raw (F) and drawing (D) arrays, ice/sea/veg judgement
//   stage-respond.js  the stages at other sea levels and mean temperatures
//   stage-draw.js     palette and the one colour function used by 3D and 2D
//   stage-panel.js    legend/notes and the centre readout
//
// state: which stage (v), model/teacher/diff (src; teacher and diff exist on
// Earth at the base conditions only), vegetation style, and the display
// conditions: the sea level (applied to the colouring at once, per pixel),
// the mean-temperature offset dT and the land share (set by setConditions,
// which also recomputes the fields), and the 2D water opacity. The model
// side is always 地球適合, the adopted estimate.
import { loadStageData } from "./stage-data.js";
import { createStageDraw, colourScale, BED_LO, BED_HI, ICE_KIND_COLOURS } from "./stage-draw.js";
import { polarFootprint, ICE_MIN_M } from "./stage-data.js";
import { createStagePanel } from "./stage-panel.js";
import { createResponder, loadRules } from "./stage-respond.js";

// options.bedRange: the relief colour range for 岩盤/海/標高色 (Earth keeps
// -8000..6000); options.processing: the terrain record from config.json.
export async function loadStages(base, planetary = false, { bedRange = [BED_LO, BED_HI], processing = null, obliquity = 23.44, rulesUrl = "./rules/response_rules.json" } = {}) {
  const [data, rules] = await Promise.all([loadStageData(base, planetary), loadRules(rulesUrl)]);
  // dT: mean temperature minus the base 14 C; landShare: set when off base.
  const state = { v: "bed", src: "model", seaLevel: 0, dT: 0, opacity: 0.4, vegStyle: "detailed", landShare: null };
  // Must come before the drawing: it swaps the fields for writable copies
  // that the textures and the readout then share.
  const responder = createResponder(data, rules, data.S.bodyRadiusMetres || 6.371e6, obliquity);
  const ctx = {
    ...data,
    state,
    bedRange,
    processing,
    drawnComposite: (which, lng, lat) => data.drawnComposite(which, lng, lat, state.seaLevel),
    isClimate: () => ["t2m", "hum", "precip", "ice"].includes(state.v),
    vm: () => data.S.vars[state.v],
    scale: () => colourScale(data.S, state),
    atBase: responder.atBase,
  };
  // Long-term change (evolve-core.js): extra classes for ice that a run puts
  // on the sea floor or afloat. Only drawn when a run is applied.
  data.vcol[2] = ICE_KIND_COLOURS[2]; data.vlab[2] = "海底に接地した氷（長期変動）";
  data.vcol[3] = ICE_KIND_COLOURS[3]; data.vlab[3] = "浮いている氷（棚氷・厚い海の氷、長期変動）";
  const draw = createStageDraw(ctx);
  // ---- long-term change: the processed result is held beside the original,
  // never in place of it. bedOrig is the committed bedrock, copied once.
  const bedOrig = data.F.bed.slice();
  let env = null;            // { bed, iceH, iceKind, dSea, dTfb } or null
  let shapeVersion = 0;
  let manual = { sea: 0, dT: 0 };
  function recompute(force) {
    const r = responder.update(manual.sea + (env?.dSea || 0), manual.dT + (env?.dTfb || 0), force || Boolean(env));
    if (env?.iceH) data.F.H_fit.set(env.iceH);
    if (env?.iceH) polarFootprint(data.F.H_fit, data.F.H_fit.meta.w, data.F.H_fit.meta.h, data.D.H_fit);
    state.dT = manual.dT + (env?.dTfb || 0); state.landShare = r.landShare;
    draw.refreshFields();
    draw.apply();
    return r;
  }
  const panel = createStagePanel(ctx);
  return {
    bedRange,
    state,
    apply: draw.apply,
    atBase: responder.atBase,
    // Move the stages to new conditions (sea level in m, mean temperature
    // offset in K). Recomputes only when they actually changed.
    setConditions(sea, dT) {
      if (manual.sea === sea && manual.dT === dT && responder.conditions().force === Boolean(env)) return null;
      manual = { sea, dT };
      return recompute(false);
    },
    // Show a long-term change result (or the original terrain with null).
    // The sea level the screen uses is then the manual one plus the ice's
    // own change (dSea), and the temperature the manual one plus the ice-
    // albedo feedback (dTfb).
    setEnvironment(next) {
      env = next && (next.bed || next.iceH) ? next : null;
      shapeVersion++;
      if (env?.bed) for (let k = 0; k < bedOrig.length; k++) data.F.bed[k] = Math.max(-32768, Math.min(32767, Math.round(env.bed[k])));
      else data.F.bed.set(bedOrig);
      responder.bedChanged();
      draw.refreshBed(env?.iceKind || null);
      recompute(true);
    },
    environment: () => env,
    bedIsOriginal: () => { for (let k = 0; k < bedOrig.length; k++) if (data.F.bed[k] !== bedOrig[k]) return false; return true; },
    shapeVersion: () => shapeVersion,
    hasIceSurface: () => Boolean(env?.iceH),
    seaOffset: () => env?.dSea || 0,
    // inputs for a run: the body's ORIGINAL fields, whatever is on screen
    originals: () => ({ bed: bedOrig, baseTemp: responder.base.T_fit, basePrecip: responder.base.P_fit, baseIce: responder.base.H_fit }),
    rules,
    climateAt: (lng, lat) => ({ t: data.bilinear("T_fit", lng, lat, data.F), p: data.bilinear("P_fit", lng, lat, data.F) }),
    iceAt: (lng, lat) => ({ h: data.cell("H_fit", lng, lat), kind: env?.iceKind ? env.iceKind[Math.min(359, Math.max(0, Math.floor((lat + 90) / 180 * 360))) * 720 + ((Math.floor((lng + 180) / 360 * 720) % 720) + 720) % 720] : 0 }),
    bedOrigAt: (lng, lat) => bedOrig[Math.min(719, Math.max(0, Math.floor((lat + 90) / 180 * 720))) * 1440 + ((Math.floor((lng + 180) / 360 * 1440) % 1440) + 1440) % 1440],
    createMaterial: draw.createMaterial,
    createElevationMaterial: draw.createElevationMaterial,
    markPhotoMaterial: draw.markPhotoMaterial,
    renderMercator: draw.renderMercator,
    legend: panel.legend,
    readout: panel.readout,
    // share of the cell backed by observed DEM pixels (bodies with an obs field), else null
    observedAt: data.F.obs ? (lng, lat) => data.cell("obs", lng, lat) : null,
    bedMetresAt: (lng, lat) => data.bilinear("bed", lng, lat),   // the stage mesh's shape (drawing copy)
    // the shape with the ice standing on it, when a long-term ice result is
    // applied (bedrock + grounded ice; floating ice sits at sea level + 10 %)
    surfaceMetresAt: (lng, lat) => {
      const b = data.bilinear("bed", lng, lat);
      if (!env?.iceH) return b;
      const h = data.bilinear("H_fit", lng, lat, data.F), sl = manual.sea + env.dSea;
      if (h <= ICE_MIN_M) return b;
      return (sl - b) * 1028 >= h * 917 ? sl + 0.1 * h : b + h;   // floating where the water could carry it
    },
  };
}
