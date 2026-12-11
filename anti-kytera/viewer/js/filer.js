// The body menu: a folder tree in a small sheet that opens from the bottom
// bar and closes again after a choice. It replaces the old <select> (kept
// hidden for scripts) and the old 年代 rows.
//
//   top level   planets, dwarf planets, asteroids, and 土星 (a folder: it has
//               no terrain of its own, so it only holds its moons)
//   moons       under their parent (月 under 地球, カロン under 冥王星)
//   地球        月 / 過去 / 現在 / 未来 at the same level
//   過去        every PALEOMAP map, in folders by geologic period (ICS v2024/12),
//               oldest first so time runs down the list into 現在
//   未来        the four scenarios, nearest first; the published grids of Way
//               et al. (2021) are marked 公表, the app's own maps 推定
//
// Sorting (名前 / 大きさ / 距離, ascending or descending) reorders the top
// level and the moons among themselves; a moon never leaves its parent, and
// eras keep their time order. Sizes and distances come from
// worlds/body-facts.json (fetched reference pages), never invented here.
import { periodOf, ICS_SOURCE } from "./geo-periods.js";

const ERA_INDEX_URL = "./worlds/earth-eras/index.json";
const $ = (id) => document.getElementById(id);
const EARTH = "kasoku-sekai";

export function createFiler({ worlds, facts, onSelect }) {
  const sheet = $("filer"), list = $("filer-list"), backdrop = $("sheet-backdrop");
  let sortKey = "dist", ascending = true, currentId = EARTH, eraIndex = null, eraLoading = null;
  const expanded = new Set([EARTH]);
  const entryOf = (id) => worlds.find((w) => w.id === id);
  const fact = (id) => facts.bodies[id] || facts.containers[id] || {};

  const loadEras = () => (eraLoading ??= fetch(ERA_INDEX_URL).then((r) => { if (!r.ok) throw Error(r.url); return r.json(); })
    .then((j) => { eraIndex = j; return j; }).catch((e) => { eraLoading = null; throw e; }));

  const eraEntry = (e) => ({ id: e.id, label: `地球 ${e.label}`, config: e.config, selectId: EARTH, era: true });
  // ---- the tree
  function eraNodes() {
    if (!eraIndex) return { past: null, future: null };
    const groups = new Map();
    for (const e of [...eraIndex.past].sort((a, b) => a.myr - b.myr)) {   // oldest first
      const p = periodOf(-e.myr);
      const key = p ? p.ja : "その他";
      if (!groups.has(key)) groups.set(key, { id: `period:${key}`, label: key, note: p ? `${p.era}・${fmtMa(p.base)}〜${fmtMa(p.top)}` : "", children: [] });
      groups.get(key).children.push({ id: e.id, label: e.short, note: (e.label.match(/（(.*)）/) || [])[1] || "", entry: eraEntry(e), era: true });
    }
    const past = [...groups.values()];
    const future = eraIndex.future.map((s) => ({
      id: `scenario:${s.id}`, label: s.ja, note: s.en,
      children: [
        ...s.eras.map((e) => ({ id: e.id, label: e.short, badge: "推定", entry: eraEntry(e), era: true })),
        ...s.published.map((e) => ({ id: e.id, label: e.short.replace("・公表地形", ""), badge: "公表", note: "研究者の公表地形（4°×5°）", entry: eraEntry(e), era: true })),
      ].sort((a, b) => eraMyr(a.id) - eraMyr(b.id)),
    }));
    return { past, future };
  }
  const eraMyr = (id) => {
    for (const s of eraIndex?.future || []) for (const e of [...s.eras, ...s.published]) if (e.id === id) return e.myr;
    return 0;
  };
  const fmtMa = (ma) => { const man = Math.round(ma * 100), oku = Math.floor(man / 10000), rest = man % 10000; return `${oku ? oku + "億" : ""}${rest ? rest + "万" : ""}年前`; };

  function tree() {
    const moons = new Map();
    const top = [];
    for (const w of worlds) {
      const f = fact(w.id);
      if (f.parent) { if (!moons.has(f.parent)) moons.set(f.parent, []); moons.get(f.parent).push(w); }
      else top.push({ id: w.id, label: w.label, entry: w, sortable: true });
    }
    for (const [cid, c] of Object.entries(facts.containers)) if (moons.has(cid)) top.push({ id: cid, label: c.label, folderOnly: true, sortable: true });
    for (const n of top) {
      const ms = (moons.get(n.id) || []).map((w) => ({ id: w.id, label: w.label, entry: w, sortable: true }));
      if (n.id === EARTH) {
        const { past, future } = eraNodes();
        n.children = [
          ...ms,
          { id: "earth:past", label: "過去", note: "復元モデル（PALEOMAP）", children: past, lazy: true },
          { id: "earth:present", label: "現在", entry: entryOf(EARTH), present: true },
          { id: "earth:future", label: "未来", note: "予測の一つ（確定ではない）", children: future, lazy: true },
        ];
      } else if (ms.length) n.children = sortNodes(ms);
    }
    return sortNodes(top);
  }
  function sortNodes(nodes) {
    const key = (n) => sortKey === "name" ? n.label : sortKey === "size" ? fact(n.id).radiusKm : fact(n.id).aKm;
    const out = [...nodes].sort((a, b) => {
      const ka = key(a), kb = key(b);
      if (ka == null || kb == null) return ka == null ? 1 : -1;
      const c = typeof ka === "string" ? ka.localeCompare(kb, "ja") : ka - kb;
      return ascending ? c : -c;
    });
    return out;
  }
  function meta(n) {
    if (!n.sortable) return "";
    const f = fact(n.id);
    if (sortKey === "size" && f.radiusKm) return `半径 ${Math.round(f.radiusKm).toLocaleString()} km`;
    if (sortKey === "dist" && f.aKm) return f.parent ? `${(f.aKm / 1e4).toFixed(f.aKm < 1e5 ? 2 : 1)}万 km` : `${(f.aKm / facts.auKm).toFixed(2)} AU`;
    return "";
  }
  // ---- rendering
  function containsCurrent(n) { return n.id === currentId || n.entry?.id === currentId || (n.children || []).some(containsCurrent); }
  function render() {
    list.replaceChildren();
    const walk = (nodes, depth) => {
      for (const n of nodes || []) {
        const row = document.createElement("div");
        row.className = "filer-row" + (n.entry && n.entry.id === currentId ? " current" : "");
        row.style.paddingLeft = `${4 + depth * 14}px`;
        const hasKids = Boolean(n.children?.length || n.lazy);
        const open = expanded.has(n.id);
        const tog = document.createElement("button");
        tog.type = "button"; tog.className = "filer-tog"; tog.textContent = hasKids ? (open ? "▾" : "▸") : "";
        tog.disabled = !hasKids; tog.setAttribute("aria-label", open ? `${n.label}を閉じる` : `${n.label}を開く`);
        tog.addEventListener("click", () => toggle(n));
        const name = document.createElement("button");
        name.type = "button"; name.className = "filer-name";
        name.innerHTML = `<span>${n.label}${n.entry && n.entry.id === currentId ? " ●" : ""}</span>` +
          (n.badge ? `<em class="b-${n.badge === "公表" ? "pub" : "est"}">${n.badge}</em>` : "") +
          (n.note ? `<small>${n.note}</small>` : "") + (meta(n) ? `<small class="meta">${meta(n)}</small>` : "");
        name.dataset.id = n.entry?.id || n.id;
        name.addEventListener("click", () => (n.entry ? choose(n.entry) : toggle(n)));
        row.append(tog, name);
        list.appendChild(row);
        if (hasKids && open) {
          if (n.lazy && !n.children) {
            const wait = document.createElement("div"); wait.className = "filer-row filer-wait";
            wait.style.paddingLeft = `${18 + depth * 14}px`; wait.textContent = "読み込み中…";
            list.appendChild(wait);
          } else walk(n.children, depth + 1);
        }
      }
    };
    walk(tree(), 0);
    document.querySelectorAll("#filer-sort button").forEach((b) => b.classList.toggle("selected", b.dataset.sort === sortKey));
    $("filer-dir").textContent = ascending ? "昇順 ↑" : "降順 ↓";
    $("filer-source").textContent = sortKey === "name" ? "" : sortKey === "size" ? "大きさ：平均半径（NASA/JPL）" : "距離：太陽からの軌道長半径／衛星は親天体から（NASA/JPL）";
  }
  function toggle(n) {
    if (expanded.has(n.id)) expanded.delete(n.id); else expanded.add(n.id);
    if (n.lazy && !eraIndex) loadEras().then(render, () => { $("filer-source").textContent = "年代の一覧を読み込めませんでした。"; });
    render();
  }
  function choose(entry) {
    close();
    if (entry.id !== currentId) onSelect(entry);
  }
  // ---- open / close
  function open() {
    // show where the current body sits: open its ancestors
    const visit = (nodes, path) => { for (const n of nodes || []) { if (containsCurrent(n) && n.children) { expanded.add(n.id); visit(n.children); } } };
    if (currentId.startsWith("earth-eras/")) { expanded.add(EARTH); expanded.add(currentId.includes("/p") ? "earth:past" : "earth:future"); }
    const go = () => { visit(tree()); render(); };
    if (currentId.startsWith("earth-eras/")) loadEras().then(go, go); else go();
    sheet.hidden = false; backdrop.hidden = false;
    requestAnimationFrame(() => list.querySelector(".current")?.scrollIntoView({ block: "center" }));
  }
  function close() { sheet.hidden = true; backdrop.hidden = true; }
  document.querySelectorAll("#filer-sort button").forEach((b) => b.addEventListener("click", () => { sortKey = b.dataset.sort; render(); }));
  $("filer-dir").addEventListener("click", () => { ascending = !ascending; render(); });
  $("filer-close").addEventListener("click", close);
  backdrop.addEventListener("click", () => { document.querySelectorAll(".sheet").forEach((s) => (s.hidden = true)); backdrop.hidden = true; });

  // ---- the era next to the current one (the bottom bar's ◀ ▶)
  async function neighbour(id, d) {
    const idx = await loadEras();
    const past = [...idx.past].sort((a, b) => a.myr - b.myr);
    let i = past.findIndex((e) => e.id === id);
    if (i >= 0) return past[i + d] ? eraEntry(past[i + d]) : d > 0 ? entryOf(EARTH) : null;
    for (const s of idx.future) {
      const items = [...s.eras, ...s.published].sort((a, b) => a.myr - b.myr || (a.kind === "way" ? 1 : -1));
      i = items.findIndex((e) => e.id === id);
      if (i >= 0) return items[i + d] ? eraEntry(items[i + d]) : d < 0 ? entryOf(EARTH) : null;
    }
    return null;
  }
  // a one-line description of an era for the bottom bar
  async function describe(world) {
    const era = world?.config.era;
    if (!era) return "";
    const p = era.kind === "past" ? periodOf(-era.myr) : null;
    return era.kind === "past" ? `${era.short || era.label}（${p ? p.ja : "?"}）・復元モデル` : `${era.short || era.label}・予測の一つ`;
  }

  return {
    open, close, render,
    setCurrent(id) { currentId = id; if (!sheet.hidden) render(); },
    neighbour, describe, loadEras,
    periodSource: ICS_SOURCE,
  };
}
