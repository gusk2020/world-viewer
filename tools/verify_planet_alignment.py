"""Check that each planetary layer points at the same place.

For every body the committed terrain PNG, the Anti-KyTerra stage bedrock
(fields.bin) and the viewing image must agree:

  * named landmarks sit where the literature puts them, in both the terrain
    PNG and the stage bedrock (Rachmaninoff basin, the lowest point on
    Mercury; Maxwell Montes, the highest on Venus; Maat Mons; Olympus Mons;
    Hellas; the lunar high point on the far side);
  * the viewing image lines up with the terrain better as distributed-and-
    placed than shifted in longitude, turned 180 degrees or mirrored.

Exits non-zero on any failure, so a workflow cannot publish a mismatch.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
V = ROOT / "anti-kytera/viewer/worlds"

# (kind, lat, lon, search radius deg, allowed distance deg, extra)
LANDMARKS = {
    "mercury": [("min", 27.6, 57.6, 12, 2.0, "Rachmaninoff basin (lowest point)")],
    "venus": [("max", 65.2, 3.3, 12, 2.0, "Maxwell Montes (highest point)"),
              ("max", 0.5, -165.4, 8, 2.0, "Maat Mons")],
    "mars": [("max", 18.65, -133.8, 10, 2.0, "Olympus Mons"),
             ("min", -32.8, 62.1, 15, 3.0, "deepest point, NW Hellas (lowest point)")],
    "moon": [("max", 5.4, -158.6, 12, 3.0, "lunar high point (far side)")],
    # outer bodies (tools/prepare_outer_dem.py): a peak and a crater floor on
    # Ceres, the Sputnik Planitia basin on Pluto. Titan has no landmark sharp enough at 11 km.
    "ceres": [("max", -10.48, -43.8, 4, 1.5, "Ahuna Mons"),
              ("min", 19.82, -120.67, 4, 3.0, "Occator crater floor")],
    # Sputnik Planitia is ~1000 km (about 48 degrees) wide, so its position is
    # checked as a basin: the mean over 10-40N 160E-160W must lie at least
    # 1000 m below the same latitudes 30 degrees to the east and to the west.
    "pluto": [("basin", 25.0, 180.0, 15, 1000.0, "Sputnik Planitia basin")],
    "titan": [],
    # Saturn's moons (SPC shape models): large impact basins as box-mean
    # depressions (centres from the USGS/IAU gazetteer, west longitudes
    # written as negative east). Box half-width well inside each basin.
    "tethys": [("basin", 32.8, -128.9, 12, 500.0, "Odysseus basin (445 km)")],
    "mimas": [("basin", -1.5, -111.8, 8, 500.0, "Herschel crater (139 km)")],
    # Rhea and Dione: the large basins (Tirawa, Evander) are strongly relaxed,
    # so one-basin tests are weak; instead every gazetteer crater wider than
    # 5 deg is tested together (CRATER_TEST_BODIES below).
    "rhea": [], "dione": [],
    # Enceladus, Vesta, Charon, Phoebe: the image-to-terrain edge test only.
    "enceladus": [], "vesta": [], "charon": [], "phoebe": [],
}
# Bodies whose viewing image is albedo that tells nothing about relief at
# this scale (Titan: near-infrared through haze) skip the edge test.
NO_IMAGE_TEST = {"titan": "near-infrared albedo through haze; not comparable with 11 km topography"}
# Gazetteer crater test: mean depth contrast (centre disc vs. a ring outside
# the rim) over all IAU craters wider than 5 deg, at the published centres,
# against the same craters mirrored and shifted. The published positions
# must be clearly deeper than every control.
CRATER_TEST_BODIES = ["dione", "rhea", "tethys", "mimas"]
CRATERS = V / "_research/gazetteer-craters.csv"


def terrain(body):
    c = json.loads((V / body / "config.json").read_text())
    level = next(x for x in c["terrain"]["levels"] if x["width"] == 2048)
    path = (V.parent / "index.html").parent / level["url"]
    rgb = np.asarray(Image.open(path.resolve()).convert("RGB"), dtype=np.int32)
    return (rgb[:, :, 0] * 256 + rgb[:, :, 1] - c["terrain"]["encoding"]["offsetMetres"]).astype(float)  # north-first


def stage_bed(body):
    d = json.loads((V / body / "stages/display.json").read_text())
    f = d["fields"]["bed"]
    blob = (V / body / "stages/fields.bin").read_bytes()
    return np.frombuffer(blob, "<i2", f["w"] * f["h"], f["offset"]).reshape(f["h"], f["w"])[::-1].astype(float)


def extreme(z, kind, lat, lon, r):
    h, w = z.shape
    lats = 90 - (np.arange(h) + .5) * 180 / h
    lons = -180 + (np.arange(w) + .5) * 360 / w
    dl = (lons[None, :] - lon + 180) % 360 - 180
    near = (np.abs(lats[:, None] - lat) <= r) & (np.abs(dl) <= r / max(np.cos(np.radians(lat)), .2))
    masked = np.where(near, z, np.nan)
    i = np.nanargmax(masked) if kind == "max" else np.nanargmin(masked)
    y, x = divmod(int(i), w)
    # the same kind of extreme over the whole globe, for the "is it THE point" check
    g = np.argmax(z) if kind == "max" else np.argmin(z)
    return lats[y], lons[x], z[y, x], z.flat[g]


def box_mean(z, lat, lon, r):
    """Mean over lat +-r, lon +-r (degrees of longitude, wrapping)."""
    h, w = z.shape
    lats = 90 - (np.arange(h) + .5) * 180 / h
    lons = -180 + (np.arange(w) + .5) * 360 / w
    rows = np.abs(lats - lat) <= r
    cols = np.abs((lons - lon + 180) % 360 - 180) <= r
    return float(z[np.ix_(rows, cols)].mean())


def image_alignment(body, z):
    L = np.asarray(Image.open(V / body / "photo.jpg").convert("L").resize((1024, 512), Image.BILINEAR), float)
    zz = np.asarray(Image.fromarray(z.astype(np.float32)).resize((1024, 512), Image.BILINEAR), float)
    rows = slice(40, 472)
    ez = np.hypot(*np.gradient(gaussian_filter(zz, 1, mode="wrap")))[rows]
    out = {}
    for name, img in (("placed", L), ("rot180", L[::-1, ::-1]), ("flipNS", L[::-1]), ("flipEW", L[:, ::-1])):
        el = np.hypot(*np.gradient(gaussian_filter(img, 1, mode="wrap")))[rows]
        r = [np.corrcoef(ez.ravel(), np.roll(el, k, 1).ravel())[0, 1] for k in range(0, 1024, 4)]
        k = int(np.argmax(r)) * 4
        out[name] = (max(r), (k if k < 512 else k - 1024) * 360 / 1024, r[0])
    return out


def crater_contrast(z, radius_m, lat0, lon0, rad_deg):
    H, W = z.shape
    lat = np.radians(90 - (np.arange(H) + .5) * 180 / H)[:, None]
    lon = np.radians(-180 + (np.arange(W) + .5) * 360 / W)[None, :]
    p0, l0 = np.radians(lat0), np.radians(lon0)
    d = np.degrees(np.arccos(np.clip(np.sin(lat) * np.sin(p0) + np.cos(lat) * np.cos(p0) * np.cos(lon - l0), -1, 1)))
    w = np.cos(lat) * np.ones_like(lon)
    ins, ann = d < .5 * rad_deg, (d > 1.15 * rad_deg) & (d < 1.7 * rad_deg)
    return (z * w)[ins].sum() / w[ins].sum() - (z * w)[ann].sum() / w[ann].sum()


def crater_alignment(body, z):
    c = json.loads((V / body / "config.json").read_text())
    radius = c["body"]["radiusMetres"]
    zs = np.asarray(Image.fromarray(z.astype(np.float32)).resize((512, 256), Image.BILINEAR), float)
    rows = [l.split(",") for l in CRATERS.read_text().splitlines() if l.startswith(body + ",")]
    cr = [(float(d), float(lo), float(la)) for _, _, d, lo, la in rows]
    def score(f):
        return float(np.mean([crater_contrast(zs, radius, *f(la, (lo + 180) % 360 - 180),
                                              np.degrees(d / 2 * 1000 / radius)) for d, lo, la in cr]))
    out = {"published": score(lambda a, b: (a, b)), "mirror EW": score(lambda a, b: (a, -b)),
           "mirror NS": score(lambda a, b: (-a, b))}
    for s in (10, 20, 45, 90, 180):
        out[f"shift +{s}"] = score(lambda a, b, s=s: (a, b + s))
        out[f"shift -{s}"] = score(lambda a, b, s=s: (a, b - s))
    return len(cr), out


def shading_alignment(body, z):
    """Third image test, the decisive one where the image is the stereo
    source of the terrain: band-passed image brightness against the terrain's
    band-passed slopes (any sun direction), over measured cells, for each
    orientation and longitude shifts up to +-10 deg, at 2048 x 1024."""
    L = np.asarray(Image.open(V / body / "photo.jpg").convert("L").resize(z.shape[::-1], Image.BILINEAR), float)
    m = np.asarray(Image.fromarray(observed_mask(body).astype(np.uint8)).resize(z.shape[::-1], Image.NEAREST)).astype(bool) & (L > 5)
    m[:150] = m[-150:] = False
    bp = lambda x: gaussian_filter(x, 1, mode="wrap") - gaussian_filter(x, 5, mode="wrap")
    gy, gx = np.gradient(bp(z))
    ib = bp(L)
    r = lambda a, b: np.corrcoef(a[m], b[m])[0, 1]
    out = {}
    for name, img in (("placed", ib), ("rot180", ib[::-1, ::-1]), ("flipNS", ib[::-1]), ("flipEW", ib[:, ::-1])):
        best = max((float(np.hypot(r(gx, np.roll(img, k, 1)), r(gy, np.roll(img, k, 1)))), k * 360 / z.shape[1])
                   for k in range(-56, 57, 2))
        out[name] = best
    return out


def observed_mask(body):
    """Cells the terrain was measured in (stages obs field, stored south row
    first), as a north-first 1024x512 mask; all True for bodies without one."""
    disp = V / body / "stages/display.json"
    f = json.loads(disp.read_text()).get("fields", {}).get("obs") if disp.exists() else None
    if not f:
        return np.ones((512, 1024), bool)
    o = np.fromfile(V / body / "stages/fields.bin", np.float32, f["w"] * f["h"], offset=f["offset"])
    o = o.reshape(f["h"], f["w"])[::-1]
    return np.asarray(Image.fromarray(o).resize((1024, 512), Image.NEAREST)) > 0.5


def texture_alignment(body, z):
    """Second, independent image test: where craters and ridges are, both the
    terrain and the photograph carry fine texture whatever the lighting or
    albedo. Band-pass magnitude (1.5-6 px), smoothed, correlated over the
    measured cells only, for each orientation and every longitude shift."""
    L = np.asarray(Image.open(V / body / "photo.jpg").convert("L").resize((1024, 512), Image.BILINEAR), float)
    zz = np.asarray(Image.fromarray(z.astype(np.float32)).resize((1024, 512), Image.BILINEAR), float)
    band = lambda x: gaussian_filter(np.abs(gaussian_filter(x, 1.5, mode="wrap") - gaussian_filter(x, 6, mode="wrap")), 4, mode="wrap")
    m = observed_mask(body)
    m[:60] = m[-60:] = False
    ez = band(zz)[m]
    out = {}
    for name, img in (("placed", L), ("rot180", L[::-1, ::-1]), ("flipNS", L[::-1]), ("flipEW", L[:, ::-1])):
        el = band(img)
        r = [np.corrcoef(ez, np.roll(el, k, 1)[m])[0, 1] for k in range(0, 1024, 4)]
        k = int(np.argmax(r)) * 4
        out[name] = (max(r), (k if k < 512 else k - 1024) * 360 / 1024, r[0])
    return out


def main():
    bodies = sys.argv[1:] or ["mercury", "venus", "mars", "moon"]
    failed = []
    for body in bodies:
        z, b = terrain(body), stage_bed(body)
        for kind, lat, lon, r, tol, name in LANDMARKS[body]:
            for label, grid in (("terrain", z), ("stage bed", b)):
                if kind == "basin":
                    inside, east, west = (box_mean(grid, lat, lon + d, r) for d in (0, 2 * r, -2 * r))
                    ok = inside <= min(east, west) - tol
                    print(f"{body:8s} {label:9s} {name}: mean {inside:.0f} m, east {east:.0f} m, west {west:.0f} m "
                          f"-> {'OK' if ok else 'FAIL'}")
                    if not ok:
                        failed.append(f"{body} {label} {name}")
                    continue
                la, lo, v, g = extreme(grid, kind, lat, lon, r)
                dist = np.hypot(la - lat, ((lo - lon + 180) % 360 - 180) * np.cos(np.radians(lat)))
                ok = dist <= tol and ("point)" not in name or abs(v - g) < 1)
                print(f"{body:8s} {label:9s} {name}: found {la:.1f},{lo:.1f} ({v:.0f} m; global {kind} {g:.0f} m) "
                      f"expected {lat},{lon} -> {'OK' if ok else 'FAIL'} ({dist:.1f} deg)")
                if not ok:
                    failed.append(f"{body} {label} {name}")
        if body in CRATER_TEST_BODIES:
            n, c = crater_alignment(body, z)
            pub = c.pop("published")
            ok = pub < -300 and pub <= min(c.values()) - 500
            worst = min(c, key=c.get)
            print(f"{body:8s} craters   {n} gazetteer craters: mean contrast {pub:.0f} m at published centres; "
                  f"best control {worst} {c[worst]:.0f} m -> {'OK' if ok else 'FAIL'}")
            if not ok:
                failed.append(f"{body} craters")
        if body in NO_IMAGE_TEST:
            print(f"{body:8s} image     skipped: {NO_IMAGE_TEST[body]}")
            continue
        a = image_alignment(body, z)
        best, shift, at0 = a["placed"]
        others = max(v[0] for k, v in a.items() if k != "placed")
        ok_edge = abs(shift) <= 2 and best > others + .05
        t = texture_alignment(body, z)
        tb, ts, t0 = t["placed"]
        tothers = max(v[0] for k, v in t.items() if k != "placed")
        ok_tex = abs(ts) <= 2 and tb > tothers + .05
        sh = shading_alignment(body, z) if observed_mask(body).any() else None
        sb, ss = sh["placed"]
        sothers = max(v[0] for k, v in sh.items() if k != "placed")
        ok_sh = abs(ss) <= 1 and sb >= .1 and sb >= 2 * sothers
        ok = ok_edge or ok_tex or ok_sh
        print(f"{body:8s} image     edge correlation placed {at0:.3f} (best shift {shift:+.1f} deg), "
              f"best other orientation {others:.3f} -> {'OK' if ok_edge else 'no'}; "
              f"texture placed {t0:.3f} (best shift {ts:+.1f} deg), other {tothers:.3f} -> {'OK' if ok_tex else 'no'}; "
              f"shading best {sb:.3f} at {ss:+.1f} deg, other {sothers:.3f} -> {'OK' if ok_sh else 'no'}"
              f" => {'OK' if ok else 'FAIL'}")
        if not ok:
            failed.append(f"{body} image")
    if failed:
        print("FAILED:", "; ".join(failed))
        sys.exit(1)
    print("All layers agree.")


if __name__ == "__main__":
    main()
