// Earth eras: the 年代 rows under the 天体 row, shown only while Earth (the
// present, or any past or future era) is on screen. Nothing here draws: a
// choice becomes a world entry ({ id: "earth-eras/p100", config, ... }) that
// main.js loads exactly like any other body, so the seven stages, the sea and
// temperature sliders and 3D/2D all work unchanged.
//
// Only worlds/earth-eras/index.json (a few tens of KB) is fetched, the first
// time Earth is shown. An era's own files are fetched when it is chosen, and
// only the era on screen is kept: the previous one is released with its globe.
//
// Past: every PALEOMAP PaleoDEM map 5..540 Ma (5 Myr steps). Future: four
// scenarios (Davies et al. 2018), 25 Myr steps, plus the two coarse grids Way
// et al. (2021) published. A slider move updates the label only; the era loads
// when the finger lifts or after ◀ ▶ taps stop for a moment.
const INDEX_URL = "./worlds/earth-eras/index.json";
const SETTLE_MS = 350;
const $ = (id) => document.getElementById(id);

export function createEraControl({ presentEntry, onSelect }) {
  const row = $("era-row"), stepRow = $("era-step-row"), readout = $("era-readout");
  const slider = $("era-slider"), prev = $("era-prev"), next = $("era-next"), scenarioSelect = $("era-scenario");
  let index = null, loading = null, kind = "present", scenario = null, pastI = 0, futureI = 0, timer = null, shownId = null;

  const ensureIndex = () => (loading ??= fetch(INDEX_URL).then((r) => { if (!r.ok) throw Error(r.url); return r.json(); })
    .then((j) => { index = j; build(); return j; }).catch((e) => { loading = null; throw e; }));

  function build() {
    scenarioSelect.replaceChildren();
    for (const s of index.future) {
      if (s.eras.length) scenarioSelect.add(new Option(`${s.ja}（${s.en}）`, s.id));
      for (const p of s.published) scenarioSelect.add(new Option(`${s.ja}・公表地形（${p.short.replace("・公表地形", "")}のみ）`, p.id));
    }
    scenario = scenarioSelect.options[0]?.value ?? null;
    pastI = index.past.length - 1;   // the slider runs oldest -> newest; 過去 opens at the most recent map
  }
  const futureList = () => {
    const s = index.future.find((f) => f.id === scenario);
    if (s) return s.eras;
    for (const f of index.future) { const p = f.published.find((e) => e.id === scenario); if (p) return [p]; }
    return [];
  };
  const list = () => (kind === "past" ? index.past : kind === "future" ? futureList() : []);
  const at = () => (kind === "past" ? index.past[pastI] : kind === "future" ? futureList()[futureI] : null);
  const scenarioOf = (e) => index.future.find((f) => f.id === e.scenario);

  function render() {
    document.querySelectorAll("#era-kind button").forEach((b) => b.classList.toggle("selected", b.dataset.kind === kind));
    scenarioSelect.hidden = kind !== "future";
    const items = index ? list() : [];
    stepRow.hidden = kind === "present" || items.length < 2;
    readout.hidden = row.hidden || kind === "present" || !index;   // the present needs no caption
    if (readout.hidden) return;
    const i = kind === "past" ? pastI : futureI;
    slider.min = "0"; slider.max = String(Math.max(0, items.length - 1)); slider.value = String(i);
    prev.disabled = i <= 0; next.disabled = i >= items.length - 1;
    const e = items[i];
    if (!e) { readout.textContent = "この年代のデータがありません"; return; }
    if (kind === "past") {
      readout.textContent = `${e.label}・復元モデル（観測ではない）\n全${index.past.length}件 ${index.past[0].short}〜${index.past.at(-1).short}・${index.stepMyr.past * 100}万年ごと`;
    } else {
      const s = scenarioOf(e);
      readout.textContent = `${e.label}・予測の一つ（確定ではない）\n` + (e.kind === "way"
        ? "研究者の公表地形（4°×5°の粗い格子）・この1年代のみ"
        : `全${s.eras.length}件 ${s.eras[0].short}〜${s.eras.at(-1).short}・${index.stepMyr.future * 100}万年ごと`);
    }
  }

  function choose(delay = 0) {
    render();
    clearTimeout(timer);
    timer = setTimeout(() => {
      const e = kind === "present" ? presentEntry : at();
      if (!e) return;
      const id = kind === "present" ? presentEntry.id : e.id;
      if (id === shownId) return;
      onSelect(kind === "present" ? presentEntry
        : { id: e.id, label: `地球 ${e.label}`, config: e.config, selectId: presentEntry.id, era: true });
    }, delay);
  }

  document.querySelectorAll("#era-kind button").forEach((b) => b.addEventListener("click", async () => {
    try { await ensureIndex(); } catch { readout.textContent = "年代の一覧を読み込めませんでした。通信状況を確認してください。"; return; }
    if (kind === b.dataset.kind) return;
    kind = b.dataset.kind;
    choose();
  }));
  scenarioSelect.addEventListener("change", () => { scenario = scenarioSelect.value; futureI = Math.min(futureI, futureList().length - 1); choose(); });
  slider.addEventListener("input", () => { if (kind === "past") pastI = Number(slider.value); else futureI = Number(slider.value); render(); });
  slider.addEventListener("change", () => choose());
  const step = (d) => {
    const n = list().length;
    if (kind === "past") pastI = Math.max(0, Math.min(n - 1, pastI + d));
    else futureI = Math.max(0, Math.min(n - 1, futureI + d));
    choose(SETTLE_MS);
  };
  prev.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));

  return {
    // Called after every successful world load (and after a failed one, with
    // the world still showing): show the rows for Earth and its eras, and put
    // the controls back on what is actually on screen.
    sync(world) {
      const id = world?.entry.id, era = world?.config.era;
      const earth = id === presentEntry.id || Boolean(era);
      row.hidden = !earth; readout.hidden = true;
      if (!earth) { stepRow.hidden = true; shownId = id; return; }
      shownId = id;
      if (!era) kind = "present";
      else if (index) {
        kind = era.kind === "past" ? "past" : "future";
        if (kind === "past") pastI = Math.max(0, index.past.findIndex((e) => e.id === id));
        else {
          const s = index.future.find((f) => f.eras.some((e) => e.id === id));
          if (s) { scenario = s.id; futureI = s.eras.findIndex((e) => e.id === id); }
          else { scenario = id; futureI = 0; }
          scenarioSelect.value = scenario;
        }
      }
      ensureIndex().then(render, () => render());
      render();
    },
    isEarthFamily: (world) => world?.entry.id === presentEntry.id || Boolean(world?.config.era),
  };
}
