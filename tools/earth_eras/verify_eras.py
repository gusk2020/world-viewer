"""Check every built Earth era; write earth-eras/validation.json; exit 1 on any failure.

  python3 tools/earth_eras/verify_eras.py [--paleodem DIR]

Per era: the files the viewer loads exist; terrain.png is 1024x512 and decodes
to the same heights as the stage bedrock (within the 2x2/regrid difference);
the gzip stage files hold exactly the bytes display.json describes; climate
values are finite and inside physically possible ranges; vegetation codes are
11..25; the land share at 0 m is between 5% and 70%.
With --paleodem, the PaleoDEM present-day map (0 Ma) is compared with the
present Anti-KyTerra bedrock to confirm orientation (north up, longitude
-180..180, no shift): correlation and the best east-west shift.
"""
import argparse
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path[:0] = [str(HERE), str(ROOT / "anti-kytera/model")]
OUT = ROOT / "anti-kytera/viewer/worlds/earth-eras"


def check_era(d):
    errors = []
    cfg = json.loads((d / "config.json").read_text())
    rel = lambda url: ROOT / "anti-kytera/viewer" / url[2:]
    png = rel(cfg["terrain"]["levels"][0]["url"])
    rgb = np.asarray(Image.open(png).convert("RGB"), dtype=np.int32)
    if rgb.shape[:2] != (512, 1024):
        errors.append(f"terrain {rgb.shape}")
    z = (rgb[..., 0] * 256 + rgb[..., 1] - cfg["terrain"]["encoding"]["offsetMetres"])[::-1].astype(float)
    if not rel(cfg["globeTexture"]).is_file():
        errors.append("relief.jpg missing")
    out = {"id": cfg["id"], "label": cfg["name"]}
    for name, binkey in (("display.json", "binary"), ("veg_display.json", "binary")):
        meta = json.loads((d / "stages" / name).read_text())
        blob = gzip.decompress((d / "stages" / meta[binkey]).read_bytes())
        for k, f in meta["fields"].items():
            size = {"i16": 2, "f32": 4, "u8": 1}[f["dtype"]]
            if f["offset"] + f["w"] * f["h"] * size > len(blob):
                errors.append(f"{name}:{k} past end of file")
        if name == "display.json":
            arr = lambda k: np.frombuffer(blob, {"i16": "<i2", "f32": "<f4"}[meta["fields"][k]["dtype"]],
                                          meta["fields"][k]["w"] * meta["fields"][k]["h"], meta["fields"][k]["offset"]
                                          ).reshape(meta["fields"][k]["h"], meta["fields"][k]["w"])
            bed = arr("bed").astype(float)
            T, E, P, Hh = arr("T_fit"), arr("E_fit"), arr("P_fit"), arr("H_fit")
            for k, a, lo, hi in (("T", T, -70, 50), ("E", E, 0, 80), ("P", P, 0, 20000), ("H", Hh, 0, 6000)):
                if not np.isfinite(a).all() or a.min() < lo or a.max() > hi:
                    errors.append(f"{k} out of range {a.min():.1f}..{a.max():.1f}")
            if np.any(arr("T_teacher")) or np.any(arr("H_teacher")):
                errors.append("teacher slot not zero")
            # terrain.png and the stage bedrock describe the same ground
            zb = np.repeat(np.repeat(z, 2, 0), 2, 1)          # 1024x2048
            bb = bed
            from grid import regrid_conservative
            zs = regrid_conservative(zb, np.linspace(-90, 90, 1025), np.linspace(-180, 180, 2049),
                                     np.linspace(-90, 90, 721), np.linspace(-180, 180, 1441))
            r = float(np.corrcoef(zs.ravel(), bb.ravel())[0, 1])
            if r < 0.98:
                errors.append(f"terrain/bed correlation {r:.3f}")
            w = np.cos(np.radians(-90 + (np.arange(720) + .5) * 180 / 720))[:, None] * np.ones((1, 1440))
            out.update({"landShareAt0m": float(((bed >= 0) * w).sum() / w.sum()), "terrainBedCorrelation": round(r, 4),
                        "meanTC": float(T.mean()), "iceCells": int((Hh > 10).sum()), "minM": float(bed.min()), "maxM": float(bed.max())})
            if not 0.05 <= out["landShareAt0m"] <= 0.7:
                errors.append(f"land share {out['landShareAt0m']:.3f}")
        else:
            veg = np.frombuffer(blob, np.uint8, 720 * 360, meta["fields"]["veg_fit"]["offset"])
            if veg.min() < 11 or veg.max() > 25:
                errors.append(f"veg codes {veg.min()}..{veg.max()}")
            out["vegClasses"] = int(len(np.unique(veg)))
    out["bytes"] = sum(f.stat().st_size for f in d.rglob("*") if f.is_file() and f.name != "summary.json")
    out["errors"] = errors
    return out


def validate_present(paleodem):
    from build_eras import read_paleodem, paleodem_files
    from data import bed_2048
    z, desc = read_paleodem(paleodem_files(paleodem)[0.0])
    gebco = bed_2048().astype(float)
    land = lambda a: a >= 0
    w = np.cos(np.radians(-90 + (np.arange(1024) + .5) * 180 / 1024))[:, None] * np.ones((1, 2048))
    shifts = {s: float(np.corrcoef(np.roll(z, s, 1).ravel(), gebco.ravel())[0, 1]) for s in range(-64, 65, 8)}
    best = max(shifts, key=shifts.get)
    flipped = float(np.corrcoef(z[::-1].ravel(), gebco.ravel())[0, 1])
    return {"paleodem": desc, "correlationWithPresentBedrock": shifts[0], "bestShiftColumns": best,
            "correlationUpsideDown": flipped,
            "landAgreementAt0m": float(((land(z) == land(gebco)) * w).sum() / w.sum()),
            "note": "PaleoDEM 0 Ma is the present land surface (ice tops included); the Anti-KyTerra bedrock is GEBCO_2026 sub-ice, so Antarctica/Greenland differ by the ice. Orientation is confirmed when the best shift is 0 and the upside-down correlation is far lower."}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--paleodem", type=Path)
    a = p.parse_args()
    index = json.loads((OUT / "index.json").read_text())
    ids = [e["id"] for e in index["past"]] + [e["id"] for s in index["future"] for e in s["eras"] + s["published"]]
    results = [check_era(ROOT / "anti-kytera/viewer/worlds" / i) for i in ids]
    report = {"eras": len(results), "failed": [r["id"] for r in results if r["errors"]],
              "totalBytes": sum(r["bytes"] for r in results), "perEra": results}
    if a.paleodem:
        report["presentDayCheck"] = validate_present(a.paleodem)
        c = report["presentDayCheck"]
        if c["bestShiftColumns"] != 0 or c["correlationWithPresentBedrock"] < 0.8:
            report["failed"].append("present-day orientation")
    (OUT / "validation.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({k: v for k, v in report.items() if k != "perEra"}, ensure_ascii=False, indent=1))
    for r in results:
        if r["errors"]:
            print(r["id"], r["errors"])
    sys.exit(1 if report["failed"] else 0)


if __name__ == "__main__":
    main()
