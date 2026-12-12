// 長期変動 panel: the coastline, land-smoothing and ice-growth settings (three
// independent rows), the 適用 button, the
// progress bar with 中止, and what the shown result corresponds to.
//
// Rules this module keeps (EVOLVE.md):
//  - both default to OFF and nothing runs until 適用 is pressed;
//  - a run always starts from the body's ORIGINAL bedrock and base fields, so
//    pressing 適用 again with the same settings gives the same picture (no
//    piling up), and OFF + 適用 (or 全OFF) restores the original exactly;
//  - results are cached per body for the same settings and conditions (4);
//  - a result belongs to one body/era: switching world clears it and the cache;
//  - a run happens in a Web Worker; 中止 terminates it and leaves the screen
//    as it was.
import { LEVEL_NAMES, GAME_SHORE_TARGETS, GAME_LAND_TARGETS, seedOf, bedHash } from "./evolve-core.js";
import { BASE_MEAN_C } from "./stage-respond.js";

const $ = (id) => document.getElementById(id);
const CACHE_MAX = 4;

export function createEvolveUI({ context, onResult }) {
  const panel = $("evolve-panel"), backdrop = $("sheet-backdrop");
  const settings = { shore: 0, land: 0, ice: 0 };
  const ROW = { shore: "海岸線", land: "地表ならし", ice: "氷床" };
  const TARGET = { shore: GAME_SHORE_TARGETS, land: GAME_LAND_TARGETS };
  let applied = null;           // { key, settings, sea, temp, result } on screen
  let comparing = false;        // showing the original while a result exists
  let worker = null, runId = 0, running = null;
  const cache = new Map();

  // ---- the controls
  function chips(containerId, name) {
    const box = $(containerId);
    box.replaceChildren(...LEVEL_NAMES.map((label, i) => Object.assign(document.createElement("button"), {
      type: "button", textContent: label, title: TARGET[name] && i ? `旧「極」の${TARGET[name][i]}倍を目標` : "", onclick: () => { settings[name] = i; render(); },
      className: settings[name] === i ? "selected" : "", ariaLabel: `${ROW[name]} ${label}`,
    })));
    [...box.children].forEach((b, i) => (b.dataset.level = String(i)));
  }
  const keyOf = (s, sea, temp, id) => JSON.stringify([id, s.shore, s.land, s.ice, sea, temp]);
  const allOff = (s) => !s.shore && !s.land && !s.ice;

  function conditions() {
    const c = context();
    return c ? { ...c, key: keyOf(settings, c.sea, c.temp, c.worldId) } : null;
  }
  const levelText = (s) => [s.shore ? `海岸線 ${LEVEL_NAMES[s.shore]}` : "", s.land ? `地表ならし ${LEVEL_NAMES[s.land]}` : "", s.ice ? `氷床 ${LEVEL_NAMES[s.ice]}` : ""].filter(Boolean).join("・") || "OFF";
  const signed = (x, d = 0) => `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x).toFixed(d)}`;

  function render() {
    chips("evolve-shore", "shore");
    chips("evolve-land", "land");
    chips("evolve-ice", "ice");
    const c = conditions();
    const off = allOff(settings);
    $("evolve-apply").textContent = off ? (applied ? "OFFを適用（元に戻す）" : "OFF（変化なし）") : "適用";
    $("evolve-apply").disabled = Boolean(running) || (off && !applied);
    $("evolve-compare").hidden = !applied;
    $("evolve-compare").textContent = comparing ? "処理後を表示" : "元の地形と比べる";
    $("evolve-progress").hidden = !running;
    // what is on screen and whether it still matches the sliders
    let status = "";
    if (applied) {
      const r = applied.result, st = r.stats;
      const stale = c && (c.sea !== applied.sea || c.temp !== applied.temp);
      status = `表示中：${levelText(applied.settings)}（海面 ${signed(applied.sea)} m・平均気温 ${applied.temp}℃ で計算）`;
      if (stale) status += `\n⚠ 海面・気温が変わりました。結果は計算時の条件のままです。「適用」で今の条件で計算し直します。`;
      if (st.ice) {
        const fb = applied.temp + r.dTfb;
        status += `\n氷床：海面 ${signed(r.dSea, 1)} m（氷にたまった水の分、手動の海面とは別）・氷の反射で気温 ${signed(r.dTfb, 1)}℃ → 実効 ${fb.toFixed(1)}℃（設定 ${applied.temp}℃）` +
          `\n陸氷 ${(st.ice.landIceKm2 / 1e6).toFixed(1)}・海底接地 ${(st.ice.groundedMarineKm2 / 1e6).toFixed(1)}・浮氷 ${(st.ice.floatingKm2 / 1e6).toFixed(1)} 百万km²・最大厚 ${Math.round(st.ice.maxThicknessM)} m` +
          `\n海の ${(100 * st.ice.oceanIceShare).toFixed(0)}% が氷に覆われ、底まで凍った（浅い海で接地）のは ${(100 * st.ice.frozenToBottomShareOfOcean).toFixed(0)}%。` +
          (st.ice.snowball ? "\n全球凍結：海面がほぼすべて氷に覆われた（氷の下の海は液体のまま）。" : "");
      }
      if (st.coast) {
        const k = st.coast;
        const parts = [];
        if (applied.settings.land) parts.push(`地表ならし：陸の高さが平均 ${Math.round(k.meanAbsDzLand ?? k.meanAbsDzLandM ?? 0)} m 変化・陸から海へ運ばれた土砂 ${((k.drainedToSeaM3 || 0) / 1e12).toFixed(1)} 千km³（海や湖を岸から一様に埋め、残りは深海底へ）`);
        if (applied.settings.shore) parts.push(`海岸線：波の侵食 ${(k.erodedM3 / 1e12).toFixed(1)} 千km³ ＝ 沿岸に堆積 ${(k.depositedShoreM3 / 1e12).toFixed(1)}＋沖へ ${((k.depositedOffshoreM3 + k.settledInTransitM3) / 1e12).toFixed(1)}・海岸帯のならしで動いた土砂 ${((k.zoneMovedM3 || 0) / 1e12).toFixed(1)} 千km³`);
        parts.push(`収支の誤差 ${(100 * k.balanceRelative).toExponential(0)}%・陸地 +${(k.landGainedKm2 / 1e3).toFixed(0)}千 / −${(k.landLostKm2 / 1e3).toFixed(0)}千 km²・海岸線 ${Math.round(k.coastLengthBeforeKm / 1e3)}→${Math.round(k.coastLengthAfterKm / 1e3)} 千km`);
        status += "\n" + parts.join("\n");
      }
      status += `\n計算 ${(st.ms / 1000).toFixed(1)} 秒${applied.cached ? "（同じ条件の結果を再利用）" : ""}`;
      if (comparing) status = "比較中：元の地形（処理前）を表示しています。\n" + status;
    } else status = "OFF：元の地形・気候のまま。強さを選んで「適用」で計算します（強さは実際の年数ではありません）。";
    // the strength ladder of the terrain smoothing, always one line
    if (settings.shore) status += `\n海岸線の強さ：${LEVEL_NAMES[settings.shore]}＝旧「極」の${GAME_SHORE_TARGETS[settings.shore]}倍を目標（水星の海岸から約85 km以内の平均の高さ変化で比較。極は土砂を消さない限界で、水星の実測は約87倍）`;
    if (settings.land) status += `\n地表ならしの強さ：${LEVEL_NAMES[settings.land]}＝旧「極」の${GAME_LAND_TARGETS[settings.land]}倍を目標（水星の陸全体の平均の高さ変化で比較。他の天体では倍率が変わります）`;
    // 強・極 are heavier: say so before the press, not after
    if ((settings.shore >= 3 || settings.land >= 4 || settings.ice >= 4) && !running && (!applied || !c || applied.key !== c.key))
      status += "\n強・極は変化を大きくした分、計算に時間がかかります（目安 数十秒・途中で中止できます）。";
    $("evolve-status").textContent = status;
    $("evolve-open").classList.toggle("active", Boolean(applied));
    $("evolve-open").textContent = applied ? "変動●" : "変動";
  }

  // ---- running
  function ensureWorker() {
    if (!worker) {
      worker = new Worker(new URL("./evolve-worker.js", import.meta.url), { type: "module" });
      worker.onmessage = onMessage;
      worker.onerror = (e) => { fail(e.message || "計算に失敗しました"); };
    }
    return worker;
  }
  function onMessage(e) {
    const m = e.data;
    if (!running || m.id !== running.id) return;
    if (m.type === "progress") { setProgress(m.f); return; }
    if (m.type === "error") { fail(m.message); return; }
    if (m.type === "done") {
      const job = running; running = null;
      const r = m.result;
      cache.set(job.key, r);
      while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      show(job, r, false);
    }
  }
  function setProgress(f) {
    $("evolve-bar").style.width = `${Math.round(100 * Math.min(1, f))}%`;
    $("evolve-pct").textContent = `${Math.round(100 * Math.min(1, f))}%`;
  }
  function fail(message) {
    running = null;
    if (worker) { worker.terminate(); worker = null; }
    $("evolve-status").textContent = `計算できませんでした（${message}）。表示は前のままです。`;
    render();
  }
  function show(job, r, cached) {
    if (!r.bed && !r.iceH) { applied = null; onResult(null); }
    else { applied = { key: job.key, settings: { ...job.settings }, sea: job.sea, temp: job.temp, result: r, cached }; onResult(comparing ? null : r); }
    window.__akEvolve = applied ? { stats: r.stats, dSea: r.dSea, dTfb: r.dTfb, settings: applied.settings, cached, bedHash: r.bed ? bedHash(r.bed) : null } : null;
    render();
  }
  function apply() {
    const c = conditions();
    if (!c || running) return;
    comparing = false;
    if (allOff(settings)) { applied = null; onResult(null); window.__akEvolve = null; render(); return; }
    const job = { id: ++runId, key: c.key, settings: { ...settings }, sea: c.sea, temp: c.temp };
    if (cache.has(c.key)) { show(job, cache.get(c.key), true); return; }
    const o = c.stages.originals(), cfg = c.config.body;
    const input = {
      bed: o.bed, baseTemp: o.baseTemp, basePrecip: o.basePrecip, baseIce: o.baseIce,
      dT: c.temp - BASE_MEAN_C, sea: c.sea,
      radius: cfg.radiusMetres, gravity: cfg.assumedGravityMps2 || 9.80665,
      obliquity: cfg.axialTiltDegrees ?? 0, spin: cfg.rotationDirection ?? 1,
      cryo: c.stages.rules.cryo, precipPerK: c.stages.rules.physics.precipPerK, polarAmplification: c.stages.rules.cryo.polarAmplification,
      coast: { shore: settings.shore, land: settings.land },
      ice: { level: settings.ice }, seed: seedOf(c.worldId),
    };
    running = job; setProgress(0); render();
    job.started = performance.now();
    ensureWorker().postMessage({ type: "run", id: job.id, input });
  }
  function cancel() {
    if (!running) return;
    running = null;
    if (worker) { worker.terminate(); worker = null; }
    $("evolve-status").textContent = "中止しました。表示は前のままです。";
    render();
  }

  $("evolve-apply").addEventListener("click", apply);
  $("evolve-cancel").addEventListener("click", cancel);
  $("evolve-alloff").addEventListener("click", () => { settings.shore = 0; settings.land = 0; settings.ice = 0; cancel(); applied = null; comparing = false; onResult(null); window.__akEvolve = null; render(); });
  $("evolve-compare").addEventListener("click", () => { comparing = !comparing; onResult(comparing ? null : applied?.result || null); render(); });
  $("evolve-close").addEventListener("click", () => { panel.hidden = true; backdrop.hidden = true; });
  $("evolve-open").addEventListener("click", () => {
    const show = panel.hidden;
    document.querySelectorAll(".sheet").forEach((s) => (s.hidden = true));
    panel.hidden = !show; backdrop.hidden = !show;
    render();
  });
  render();

  return {
    // a new world: nothing processed is ever carried to another body or era
    reset() {
      cancel(); cache.clear(); applied = null; comparing = false;
      settings.shore = 0; settings.land = 0; settings.ice = 0;
      window.__akEvolve = null; render();
    },
    refresh: render,       // after the sliders move (stale warning)
    active: () => Boolean(applied) && !comparing,
    applied: () => applied,
    // test hooks
    set: (s) => { Object.assign(settings, s); render(); },
    apply, cancel,
    running: () => Boolean(running),
  };
}
