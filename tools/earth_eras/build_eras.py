"""Build the Anti-KyTerra past and future Earth eras.

  python3 tools/earth_eras/build_eras.py --paleodem DIR [--shard i/n] [--only id,id]
  python3 tools/earth_eras/build_eras.py --index-only

Each era goes to anti-kytera/viewer/worlds/earth-eras/<id>/:
  config.json        the viewer's world config (era block: source, method, notes)
  terrain.png        1024x512 rg16 metres (offset 12000), the globe's shape
  relief.jpg         2048x1024 shaded colour-by-height picture: the 標準 view
                     (not a photograph, said so on screen)
  stages/display.json + fields.bin.gz, veg_display.json + veg_fields.bin.gz
                     the seven stages (era_predict.py), gzip, aliases for the
                     hold-out/teacher slots so nothing is stored twice

Eras
  past    every PaleoDEM 0.1-degree map from 5 to 540 Ma (Scotese & Wright 2018,
          CC BY 4.0). 0 Ma is used only to validate the orientation.
  future  Davies et al. (2018) plate rotations every 25 Myr per scenario,
          with terrain made by future_terrain.py (an estimate), and the two
          published Way et al. (2021) 4x5-degree grids (Aurica +250, Amasia +200).
"""
import argparse
import gzip
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "anti-kytera/model"))
OUT = ROOT / "anti-kytera/viewer/worlds/earth-eras"
RESEARCH = ROOT / "anti-kytera/viewer/worlds/_research/earth-eras"
OFFSET = 12000
W, H = 2048, 1024

PALEODEM = {
    "name": "PALEOMAP PaleoDEM (Scotese & Wright 2018)",
    "citation": "Scotese, C.R. & Wright, N. (2018) PALEOMAP Paleodigital Elevation Models (PaleoDEMS) for the Phanerozoic. Zenodo, doi:10.5281/zenodo.5460860",
    "url": "https://zenodo.org/records/5460860",
    "licence": "CC BY 4.0",
    "product": "Scotese_Wright_2018_Maps_1-88_6minX6min_PaleoDEMS_nc (0.1 degree, 1801x3601 nodes, float32 metres, 0 m = sea level of that time)",
}
DAVIES = {
    "name": "Davies, Green & Duarte (2018) future supercontinent plate models",
    "citation": "Davies, H.S., Green, J.A.M. & Duarte, J.C. (2018) Back to the future: Testing different scenarios for the next supercontinent gathering. Global and Planetary Change 169, 133-144, doi:10.1016/j.gloplacha.2018.07.015; data Mendeley Data doi:10.17632/342zcbtvw9.1",
    "url": "https://data.mendeley.com/datasets/342zcbtvw9/1",
    "licence": "CC BY-NC 3.0 (non-commercial; the derived terrain here inherits it)",
}
WAY = {
    "name": "Way et al. (2021) Deep Future Climate on Earth, ROCKE-3D inputs",
    "citation": "Way, M.J., Davies, H.S., Duarte, J.C. & Green, J.A.M. (2021) The climates of Earth's next supercontinent: effects of tectonics, rotation rate, and insolation. Geochemistry, Geophysics, Geosystems 22, e2021GC009983; data OSF doi:10.17605/OSF.IO/4YXNK",
    "url": "https://osf.io/4yxnk",
    "licence": "CC BY 4.0",
}
# Way grid alignment: Aurica's published grid is centred 180 degrees away from
# the Davies rotation frame. Chosen by land/sea agreement with the Davies-based
# reconstruction at the same time (area-weighted): shift 0 -> 62.6%, 180 -> 92.7%.
# Amasia needs none (0 -> 93.1%, 180 -> 79.4%). Shift in degrees of longitude.
WAY_GRIDS = {"aurica": ("Z72X46N_aurica_250f.npz", 250, 180.0), "amasia": ("Z72X46N_amasia_200f2.npz", 200, 0.0)}

PERIODS = [("Cambrian", "カンブリア紀"), ("Ordovician", "オルドビス紀"), ("Silurian", "シルル紀"),
           ("Devonian", "デボン紀"), ("Carboniferous", "石炭紀"), ("Mississippian", "石炭紀"),
           ("Pennsylvanian", "石炭紀"), ("Permian", "ペルム紀"), ("Triassic", "三畳紀"),
           ("Jurassic", "ジュラ紀"), ("Cretaceous", "白亜紀"), ("Paleocene", "暁新世"), ("Eocene", "始新世"),
           ("Oligocene", "漸新世"), ("Miocene", "中新世"), ("Pliocene", "鮮新世"), ("Holocene", "完新世")]


def years_ja(myr):
    m = int(round(myr * 100))   # in units of 10,000 years
    oku, man = divmod(m, 10000)
    return (f"{oku}億" if oku else "") + (f"{man}万" if man else "") + "年"


def period_ja(desc):
    """'Early_Cretaceous' -> '白亜紀前期'; boundaries -> 'A・Bの境界'. Best effort; the original
    English description is kept beside it in config.json (era.strat)."""
    d = desc.replace("_", " ").replace("-", " ")
    low = d.lower()
    special = [("kt", ["白亜紀", "古第三紀"]), ("permo", ["ペルム紀", "三畳紀"]), ("devono", ["デボン紀", "石炭紀"]),
               ("cambro", ["カンブリア紀", "オルドビス紀"]), ("precambrian", ["先カンブリア時代", "カンブリア紀"])]
    if "boundary" in low:
        names = next((n for key, n in special if key in low), None) or list(dict.fromkeys(j for e, j in PERIODS if e.lower() in low))
        if len(names) == 1 and "early middle" in low:
            return names[0] + "前期・中期の境界"
        return "・".join(names) + ("の境界" if len(names) > 1 else "の境界付近")
    ja = next((j for e, j in PERIODS if e.lower() in low), d)
    words = low.split()
    part = ""
    if words[:2] in (["late", "middle"], ["middle", "late"]):
        part = "中期の後半" if words[0] == "late" else "後期の前半"
    elif words[:2] == ["early", "middle"]:
        part = "中期の前半"
    elif words and words[0] in ("early",):
        part = "前期"
    elif words and words[0] in ("middle", "mid"):
        part = "中期"
    elif words and words[0] in ("late", "latest", "lateperman", "latepermian"):
        part = "後期"
    elif low.startswith("latepermian"):
        part = "後期"
    return ja + part


# --------------------------------------------------------------- terrain inputs
def paleodem_files(directory):
    out = {}
    for f in sorted(Path(directory).rglob("*.nc")):
        m = re.search(r"_(\d+(?:\.\d+)?)Ma\.nc$", f.name)
        if m:
            out.setdefault(float(m.group(1)), f)
    return out


def read_paleodem(path):
    """0.1-degree node grid -> 2048x1024 south-first cell means (metres) and its description."""
    import netCDF4
    from grid import regrid_conservative
    with netCDF4.Dataset(path) as ds:
        z = np.asarray(ds.variables["z"][:], dtype=float)
        lat = np.asarray(ds.variables["lat" if "lat" in ds.variables else "latitude"][:], dtype=float)
        lon = np.asarray(ds.variables["lon" if "lon" in ds.variables else "longitude"][:], dtype=float)
        desc = getattr(ds, "description", "")
    if np.ma.is_masked(z) or not np.isfinite(z).all():
        raise ValueError(f"{path.name}: missing cells; nothing is invented to fill them")
    if lat[0] > lat[-1]:
        z, lat = z[::-1], lat[::-1]
    if abs(lon[-1] - lon[0] - 360) < 1e-6:     # node-registered with a repeated 180 column
        z, lon = z[:, :-1], lon[:-1]
    if abs(lon[0] + 180) > 1e-6 or abs(lat[0] + 90) > 1e-6 or abs(lat[-1] - 90) > 1e-6:
        raise ValueError(f"{path.name}: unexpected grid {lat[0]}..{lat[-1]}, {lon[0]}..")
    # node values -> cells between neighbouring nodes (mean of the four corners)
    zr = z[:-1] + z[1:]
    zc = 0.25 * (zr + np.roll(zr, -1, 1))
    out = regrid_conservative(zc, lat, np.linspace(-180, 180, zc.shape[1] + 1),
                              np.linspace(-90, 90, H + 1), np.linspace(-180, 180, W + 1))
    return out.astype(np.float32), desc


# --------------------------------------------------------------- outputs
def area_weights(h):
    lat = np.radians(-90 + (np.arange(h) + 0.5) * 180 / h)
    return np.cos(lat)[:, None]


def land_share(z):
    w = area_weights(z.shape[0]) * np.ones((1, z.shape[1]))
    return float(((z >= 0) * w).sum() / w.sum())


HYPSO = [(-8000, (8, 24, 70)), (-5000, (18, 50, 110)), (-3000, (32, 82, 150)), (-1000, (70, 130, 190)),
         (-200, (120, 180, 215)), (0, (170, 210, 225)), (1, (120, 160, 90)), (300, (150, 175, 100)),
         (1000, (185, 170, 115)), (2000, (165, 130, 90)), (3500, (140, 110, 90)), (5000, (230, 225, 220)),
         (7000, (255, 255, 255))]


def relief_image(z):
    """Shaded colour-by-height picture, north up, 2048x1024 (the 標準 view; not a photo)."""
    zs, cs = np.array([s[0] for s in HYPSO], float), np.array([s[1] for s in HYPSO], float)
    rgb = np.stack([np.interp(z, zs, cs[:, k]) for k in range(3)], -1)
    dy = np.pi * 6371000 / H
    dx = np.maximum(np.cos(np.radians(-90 + (np.arange(H) + 0.5) * 180 / H)), 0.05)[:, None] * 2 * np.pi * 6371000 / W
    gx = (np.roll(z, -1, 1) - np.roll(z, 1, 1)) / (2 * dx)
    gy = (np.vstack([z[1:], z[-1:]]) - np.vstack([z[:1], z[:-1]])) / (2 * dy)
    ex = 20.0                                           # shading exaggeration (picture only)
    nx, ny, nz = -gx * ex, -gy * ex, np.ones_like(z)
    n = np.sqrt(nx * nx + ny * ny + nz * nz)
    lx, ly, lz = -0.5, 0.5, 0.7071                      # light from the north-west
    shade = np.clip((nx * lx + ny * ly + nz * lz) / n, 0, 1)
    rgb = rgb * (0.55 + 0.6 * shade[..., None])
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)[::-1])


def terrain_png(z, path):
    """2048x1024 south-first metres -> 1024x512 rg16 north-first (2x2 means)."""
    zz = z.reshape(H // 2, 2, W // 2, 2).mean((1, 3))[::-1]
    v = np.clip(np.rint(zz) + OFFSET, 0, 65535).astype(np.uint32)
    rgb = np.stack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), np.zeros_like(v, np.uint8)], -1)
    Image.fromarray(rgb, "RGB").save(path, optimize=True)


def write_stages(base, stage, veg, meta, notes):
    base.mkdir(parents=True, exist_ok=True)
    fields, chunks, offset = {}, [], 0

    def put(key, arr, dtype):
        nonlocal offset
        b = np.ascontiguousarray(arr).astype(dtype).tobytes()
        fields[key] = {"offset": offset, "w": arr.shape[1], "h": arr.shape[0], "dtype": "i16" if dtype == "<i2" else "f32"}
        chunks.append(b + b"\0" * ((-len(b)) % 4))
        offset += len(chunks[-1])

    put("bed", stage["bed"], "<i2")
    for k in "TEPH":
        put(f"{k}_fit", stage[f"{k}_fit"], "<f4")
    put("_zero", np.zeros((360, 720), np.float32), "<f4")
    zero = fields.pop("_zero")
    for k in "TEPH":
        f = fields[f"{k}_fit"]
        fields[f"{k}_holdout"] = dict(f)                        # same bytes: there is no hold-out for an era
        fields[f"{k}_teacher"] = {**f, "offset": zero["offset"]}   # zeros: there is no teacher for an era
    order = ["bed"] + [f"{k}_{s}" for k in "TEPH" for s in ("fit", "holdout", "teacher")]
    meta = dict(meta)
    meta["fields"] = {k: fields[k] for k in order}
    meta["binary"] = "fields.bin.gz"
    meta.update(notes)
    (base / "fields.bin.gz").write_bytes(gzip.compress(b"".join(chunks), 9, mtime=0))
    (base / "display.json").write_text(json.dumps(meta, ensure_ascii=False))
    vmeta = json.loads((ROOT / "anti-kytera/veg/results/veg_display.json").read_text())
    n = veg.size
    vmeta["fields"] = {"veg_fit": {"offset": 0, "w": 720, "h": 360, "dtype": "u8"},
                       "veg_holdout": {"offset": 0, "w": 720, "h": 360, "dtype": "u8"},
                       "veg_teacher": {"offset": n, "w": 720, "h": 360, "dtype": "u8"}}
    vmeta["scores"] = {"fit": {"accuracy": None, "kappa": None, "group": None, "iou": {}},
                       "holdout": {"accuracy": None, "kappa": None, "group": None, "iou": {}}}
    vmeta["binary"] = "veg_fields.bin.gz"
    (base / "veg_fields.bin.gz").write_bytes(gzip.compress(veg.tobytes() + bytes(n), 9, mtime=0))
    (base / "veg_display.json").write_text(json.dumps(vmeta, ensure_ascii=False))


PANEL = {
    "past": {
        "panelNote": "地質学的な復元地形（PALEOMAP PaleoDEM、直接観測ではない）に、現在の地球で学習した規則を当てた試験表示。当時の気候の復元ではない。教師なし。",
        "panelTail": " 地形は Scotese & Wright (2018) の古地形復元、0 mはその時代の海面。太陽の明るさ・大気組成・自転速度・生物は現在の地球と同じと仮定（当時の値ではない）。",
        "seaWord": "海",
    },
    "future": {
        "panelNote": "未来の大陸配置（Davies et al. 2018 のシナリオの一つ、確定した未来ではない）から規則で作った推定地形に、現在の地球で学習した規則を当てた試験表示。教師なし。",
        "panelTail": " 大陸の位置は研究のプレート回転モデル、高さ・海底深度はこのアプリの推定規則（衝突帯の隆起、海嶺からの距離による海底の深さなど）。太陽の明るさ・大気組成・自転速度・生物は現在の地球と同じと仮定。",
        "seaWord": "海",
    },
    "way": {
        "panelNote": "未来の大陸配置のシナリオの一つ（確定した未来ではない）。Way et al. (2021) が公表した4°×5°の粗い地形を拡大したものに、現在の地球で学習した規則を当てた試験表示。教師なし。",
        "panelTail": " 地形は Way et al. (2021) が Davies らの配置から作った公表格子（4°×5°、細部なし）。太陽の明るさ・大気組成・自転速度・生物は現在の地球と同じと仮定。",
        "seaWord": "海",
    },
}


def era_config(era, z):
    rel = f"./worlds/earth-eras/{era['id']}"
    src = era["source"]
    standard = {"past": f"標準：PALEOMAP PaleoDEM の地形を高さで色分けし陰影を付けた図（写真ではない）。{src['licence']}。",
                "future": "標準：推定地形を高さで色分けし陰影を付けた図（写真ではない）。大陸配置は Davies et al. (2018)、CC BY-NC 3.0（非営利）。",
                "way": "標準：Way et al. (2021) の公表地形（4°×5°）を高さで色分けし陰影を付けた図（写真ではない）。CC BY 4.0。"}[era["kind"]]
    return {
        "id": f"earth-eras/{era['id']}",
        "name": era["label"],
        "antiKyTerraStages": True,
        "globeTexture": f"{rel}/relief.jpg",
        "body": {"radiusMetres": 6371000, "axialTiltDegrees": 23.44, "dayLengthHours": 23.9345,
                 "orbitPeriodDays": 365.256, "rotationDirection": 1,
                 "assumption": "axial tilt, day length, solar brightness and atmosphere are present-day Earth values for every era (not reconstructed)"},
        "display": {"verticalExaggeration": 30,
                    "seaLevel": {"label": "海面", "downToMetres": -6000, "downStepMetres": 20, "upToMetres": 200, "upStepMetres": 2},
                    "surfaceGamma": 1.0, "reliefColourRangeMetres": [-8000, 6000]},
        "terrain": {"source": src["url"], "sourceProduct": src.get("product", src["name"]),
                    "sourceLicence": src["licence"], "encoding": {"type": "rg16-metres", "offsetMetres": OFFSET},
                    "levels": [{"url": f"{rel}/terrain.png", "width": 1024, "height": 512}],
                    "processing": {"method": era["method"], "minMaxMetres": [float(z.min()), float(z.max())],
                                   "landShareAt0m": land_share(z)}},
        "era": {k: era[k] for k in ("kind", "myr", "label", "short", "scenario", "strat", "method", "estimate") if k in era}
              | {"source": src, "standardNote": standard},
    }


def write_era(era, z, predictor):
    d = OUT / era["id"]
    d.mkdir(parents=True, exist_ok=True)
    stage, veg = predictor.predict(z.astype(float))
    meta = json.loads(json.dumps(predictor.meta))
    meta["stages"]["bed"] = {"note": {"past": "復元された当時の地形（水・氷を置く前）。PaleoDEM の高さは当時の地表で、氷床があればその上面を含みうる。",
                                      "future": "推定した未来の地形（水・氷を置く前）。大陸は研究のプレート回転で動かし、高さはこのアプリの規則で付けた。",
                                      "way": "Way et al. (2021) の公表地形（4°×5°、水・氷を置く前）。"}[era["kind"]],
                             "score": "教師なし"}
    meta["stages"]["sea"] = {"note": "その時代の海面を0 mとして、地形が0 m未満の所に海を置いた。", "score": "教師なし"}
    for m in meta["vars"].values():
        m["score"] = {"fit": "教師なし", "holdout": "教師なし"}
        m["teacherNote"] = "この年代には教師データがありません。"
    meta["modeNote"] = {"fit": "現在の地球で学習した規則を当てた試験的な塗り分け。", "holdout": "教師なし"}
    meta["bodyRadiusMetres"] = 6371000.0
    cfg = era_config(era, z)
    meta["terrainProcessing"] = cfg["terrain"]["processing"]
    write_stages(d / "stages", stage, veg, meta, PANEL[era["kind"]])
    terrain_png(z, d / "terrain.png")
    relief_image(z).save(d / "relief.jpg", quality=82, optimize=True)
    (d / "config.json").write_text(json.dumps(cfg, ensure_ascii=False, indent=1))
    summary = {"id": era["id"], "landShareAt0m": land_share(z), "minM": float(z.min()), "maxM": float(z.max()),
               "iceShare": float(((stage["H_fit"] > 10) * area_weights(360)).sum() / (area_weights(360) * np.ones((1, 720))).sum()),
               "meanT": float((stage["T_fit"] * area_weights(90)).sum() / (area_weights(90) * np.ones((1, 180))).sum()),
               "bytes": sum(f.stat().st_size for f in d.rglob("*") if f.is_file())}
    (d / "summary.json").write_text(json.dumps(summary))
    print(era["id"], json.dumps(summary), flush=True)


# --------------------------------------------------------------- era lists
def past_eras(directory):
    files = paleodem_files(directory)
    eras = []
    for age, f in sorted(files.items()):
        if age == 0 or age != int(age):
            continue
        eras.append({"id": f"p{int(age):03d}", "kind": "past", "myr": -age, "file": str(f),
                     "label": f"{years_ja(age)}前", "short": f"{years_ja(age)}前",
                     "method": "PaleoDEM 0.1° node grid -> 0.1° cells (corner means) -> 2048x1024 conservative area means; no other change",
                     "estimate": "地質学的な復元モデル（直接観測ではない）", "source": PALEODEM})
    return eras


def future_eras():
    from future_terrain import SCENARIOS
    eras = []
    for sid, (prefix, end, ja, en) in SCENARIOS.items():
        for t in range(25, end + 1, 25):
            eras.append({"id": f"f-{sid}-{t:03d}", "kind": "future", "myr": t, "scenario": sid,
                         "label": f"{years_ja(t)}後（{ja}）", "short": f"{years_ja(t)}後",
                         "method": "Davies et al. (2018) plate rotations of the present Anti-KyTerra bedrock; heights, ocean depth, orogens, arcs and trenches from the stated rules in tools/earth_eras/future_terrain.py",
                         "estimate": "推定（予測の選択肢の一つ。研究の公表地形ではない）", "source": DAVIES})
        if sid in WAY_GRIDS:
            _, t, _ = WAY_GRIDS[sid]
            eras.append({"id": f"w-{sid}-{t:03d}", "kind": "way", "myr": t, "scenario": sid,
                         "label": f"{years_ja(t)}後（{ja}・公表地形）", "short": f"{years_ja(t)}後・公表地形",
                         "method": f"Way et al. (2021) zatmocean 4x5 degree grid, bilinear to 2048x1024, longitude shifted {WAY_GRIDS[sid][2]:.0f} degrees into the Davies frame (by land/sea agreement)",
                         "estimate": "研究者が公表した粗い地形（4°×5°）。予測の選択肢の一つ", "source": WAY})
    return eras


def era_terrain(era, cache):
    import future_terrain as ft
    if era["kind"] == "past":
        z, desc = read_paleodem(Path(era["file"]))
        era["strat"] = desc.replace("PALEOMAP:", "").replace("_", " ").strip()
        era["label"] = f"{years_ja(-era['myr'])}前（{period_ja(desc.replace('PALEOMAP:', '').split(',')[0])}）"
        return z
    if era["kind"] == "future":
        if "pid" not in cache:
            from data import bed_2048
            cache["bed"] = bed_2048().astype(np.float32)
            cache["pid"] = ft.plate_raster()
        z, rec = ft.build(era["scenario"], era["myr"], cache["bed"], cache["pid"])
        era["method"] += f"; continental share {rec['continentalShare']:.3f}, collision share {rec['overlapShare']:.3f}"
        return z
    name, _, shift = WAY_GRIDS[era["scenario"]]
    z = ft.way_grid(RESEARCH / "way" / name)
    return np.roll(z, int(round(shift / 360 * W)), 1)


def write_index():
    from future_terrain import SCENARIOS
    eras = []
    for c in sorted(OUT.glob("*/config.json")):
        cfg = json.loads(c.read_text())
        e = cfg["era"]
        eras.append({"id": cfg["id"], "kind": e["kind"], "myr": e["myr"], "label": e["label"], "short": e["short"],
                     **({"scenario": e["scenario"]} if "scenario" in e else {}), "config": f"./worlds/{cfg['id']}/config.json"})
    past = sorted([e for e in eras if e["kind"] == "past"], key=lambda e: e["myr"])
    scen = []
    for sid, (_, end, ja, en) in SCENARIOS.items():
        steps = sorted([e for e in eras if e.get("scenario") == sid and e["kind"] == "future"], key=lambda e: e["myr"])
        pub = [e for e in eras if e.get("scenario") == sid and e["kind"] == "way"]
        scen.append({"id": sid, "ja": ja, "en": en, "endMyr": end, "eras": steps, "published": pub})
    index = {"note": "Earth eras for Anti-KyTerra (see anti-kytera/viewer/worlds/earth-eras/EARTH_ERAS.md)",
             "present": {"id": "kasoku-sekai", "label": "現在"},
             "past": past, "future": scen, "stepMyr": {"past": 5, "future": 25}}
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))
    print("index", len(past), "past,", sum(len(s["eras"]) + len(s["published"]) for s in scen), "future")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--paleodem", type=Path)
    p.add_argument("--shard", default="0/1")
    p.add_argument("--only", default="")
    p.add_argument("--no-past", action="store_true")
    p.add_argument("--index-only", action="store_true")
    a = p.parse_args()
    if a.index_only:
        write_index()
        return
    eras = (past_eras(a.paleodem) if a.paleodem and not a.no_past else []) + future_eras()
    if a.only:
        eras = [e for e in eras if e["id"] in a.only.split(",")]
    i, n = map(int, a.shard.split("/"))
    eras = eras[i::n]
    print(len(eras), "eras in this shard", flush=True)
    from era_predict import EraPredictor
    predictor = EraPredictor()
    cache = {}
    for era in eras:
        write_era(era, era_terrain(era, cache), predictor)


if __name__ == "__main__":
    main()
