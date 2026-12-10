"""Phone-sized terrain, an observed-coverage mask and a viewing image for
the outer bodies (dwarf planets and outer moons) whose global DEMs leave
parts of the surface unobserved.

Unlike tools/prepare_planet_dem.py (Mercury, Venus: <10 % gaps filled by
the nearest cell), these DEMs can miss a whole hemisphere (Pluto). So:

  * the full-resolution GeoTIFF is read as raw Int16 (gdal_translate -of
    ENVI, no resampling) and area-averaged here, counting only valid
    source pixels. The share of valid pixels in each output cell is kept as
    the observed-coverage field `obs` (0..1);
  * cells with no observation are a PLACEHOLDER, not terrain: a smooth
    harmonic (Laplace) surface that only continues the heights at the edge
    of the observed area inward. It invents no craters, ridges or basins
    and is recorded as such, so the viewer can hatch it and say "補完";
  * the same column roll (central meridian -> -180 E start) is applied to
    the DEM, the coverage field and the viewing image, each from its own
    georeferencing.

Outputs (in anti-kytera/viewer/worlds/<body>/):
  terrain/<body>_{512x256,1024x512,2048x1024}.png   RG16 metres
  bed_2048x1024.f32  obs_2048x1024.f32              for predict_planet.py (deleted after)
  photo.jpg                                          grayscale mosaic, 2048x1024
  config.json  terrain.processing / image.processing  the record
"""
import argparse
import json
import re
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import spsolve

W, H = 2048, 1024


def georef(info, radius):
    """First column's west-edge east longitude, and pixel size in degrees."""
    gt = info["geoTransform"]
    if abs(gt[2]) > 1e-9 or abs(gt[4]) > 1e-9 or gt[1] <= 0 or gt[5] >= 0:
        raise ValueError("Expected a north-up grid")
    wkt = (info.get("coordinateSystem") or {}).get("wkt", "")
    if re.search(r"AXIS\[[^\]]*west", wkt, re.I):
        raise ValueError("West-positive longitude axis; inspect before use")
    m = re.search(r'PARAMETER\["(?:central_meridian|Longitude of natural origin)",\s*(-?[0-9.]+)', wkt, re.I)
    projected = "PROJCRS" in wkt or "PROJCS" in wkt
    if projected:
        if not m:
            raise ValueError("Projected grid without a central meridian")
        deg = np.degrees(1 / radius)
        central = float(m.group(1))
        return central + gt[0] * deg, gt[1] * deg, -gt[5] * deg, gt[3] * deg, central
    return gt[0], gt[1], -gt[5], gt[3], 0.0


DTYPES = {"Int16": "<i2", "Float32": "<f4", "UInt16": "<u2", "Byte": "u1", "Int32": "<i4", "Float64": "<f8"}


def area_average(raw, shape, nodata, info, radius, scale=1.0, offset=0.0, dtype="<i2"):
    """Mean of valid source pixels per output cell, and the valid share."""
    h, w = shape
    lon0, dx, dy, lat_top, central = georef(info, radius)
    if abs(w * dx - 360) > 0.5 or abs(h * dy - 180) > 0.5:
        raise ValueError(f"Not a whole-globe grid: {w * dx:.3f} x {h * dy:.3f} degrees")
    src = np.memmap(raw, dtype=dtype, mode="r", shape=(h, w))
    lon_c = lon0 + (np.arange(w) + 0.5) * dx
    col = np.floor(((lon_c + 180) % 360) / 360 * W).astype(np.int64)
    lat_c = lat_top - (np.arange(h) + 0.5) * dy
    row = np.clip(np.floor((90 - lat_c) / 180 * H).astype(np.int64), 0, H - 1)   # north-first
    total = np.zeros(W * H)
    valid = np.zeros(W * H)
    count = np.zeros(W * H)
    for r0 in range(0, h, 256):
        block = np.asarray(src[r0:r0 + 256], dtype=np.float64)
        idx = (row[r0:r0 + block.shape[0], None] * W + col[None, :]).ravel()
        ok = np.isfinite(block) & (block > -1e30)
        if nodata is not None:
            ok &= block != nodata
        ok = ok.ravel()
        vals = block.ravel() * scale + offset
        total += np.bincount(idx, minlength=W * H)
        count += np.bincount(idx[ok], minlength=W * H)
        valid += np.bincount(idx[ok], weights=vals[ok], minlength=W * H)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = (valid / count).reshape(H, W)
    obs = (count / np.maximum(total, 1)).reshape(H, W)
    return mean, obs, {"sourceFirstColumnWestEdgeEastLongitude": float(lon0), "sourceCentralMeridianDegrees": central,
                       "sourcePixelDegrees": [float(dx), float(dy)]}


def harmonic_fill(z, missing, coarse=4):
    """Fill `missing` with the harmonic surface spanned by the observed edge.

    Solved exactly on a 4x coarser grid (sparse Laplace, longitude wraps,
    the poles reflect), then upsampled and relaxed at full resolution so
    the placeholder meets the observed cells without a step."""
    if not missing.any():
        return z
    h, w = z.shape
    ch, cw = h // coarse, w // coarse
    zc = np.where(missing, 0, z).reshape(ch, coarse, cw, coarse)
    nc = (~missing).reshape(ch, coarse, cw, coarse).sum(axis=(1, 3))
    zc = zc.sum(axis=(1, 3)) / np.maximum(nc, 1)
    known = nc > 0
    unknown = np.flatnonzero(~known.ravel())
    pos = -np.ones(ch * cw, np.int64)
    pos[unknown] = np.arange(unknown.size)
    A = lil_matrix((unknown.size, unknown.size))
    b = np.zeros(unknown.size)
    for k, cell in enumerate(unknown):
        j, i = divmod(int(cell), cw)
        nbrs = [(j, (i - 1) % cw), (j, (i + 1) % cw), (max(j - 1, 0), i), (min(j + 1, ch - 1), i)]
        A[k, k] = 4
        for jj, ii in nbrs:
            c = jj * cw + ii
            if known.flat[c]:
                b[k] += zc.flat[c]
            else:
                A[k, pos[c]] -= 1
    zc.flat[unknown] = spsolve(A.tocsr(), b)
    up = np.repeat(np.repeat(zc, coarse, 0), coarse, 1)
    out = np.where(missing, up, z)
    for _ in range(300):    # relax the placeholder only; observed cells are never touched
        avg = (np.roll(out, 1, 1) + np.roll(out, -1, 1) +
               np.vstack([out[:1], out[:-1]]) + np.vstack([out[1:], out[-1:]])) / 4
        out = np.where(missing, avg, out)
    return out


def roll_columns(first_lon):
    cols = (first_lon + 180) / 360 * W
    return int(round(cols)) % W, cols - round(cols)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("body")
    p.add_argument("dem_raw", type=Path)
    p.add_argument("dem_info", type=Path)
    p.add_argument("--observed-raw", type=Path,
                   help="the same product with observed pixels only (e.g. Titan topo_4PPD), "
                        "warped to the 2048x1024 grid; dem_raw is then a published global "
                        "interpolation and no fill is made here")
    p.add_argument("--observed-info", type=Path)
    p.add_argument("--image", type=Path, help="2048x1024 Byte ENVI from gdal_translate -r average")
    p.add_argument("--image-info", type=Path)
    a = p.parse_args()
    conf = Path("anti-kytera/viewer/worlds") / a.body
    config = json.loads((conf / "config.json").read_text())
    t = config["terrain"]
    info = json.loads(a.dem_info.read_text())
    band = info["bands"][0]
    if band.get("type") not in DTYPES:
        raise ValueError(f"Unsupported DEM sample type {band.get('type')}")
    src_r = t["sourceReferenceRadiusMetres"]
    if src_r == "fromProduct":
        # the sphere the product itself is mapped on (its WKT ELLIPSOID)
        m = re.search(r'ELLIPSOID\["[^"]*",\s*([0-9.]+)', info.get("coordinateSystem", {}).get("wkt", ""))
        src_r = float(m.group(1))
        t["sourceReferenceRadiusMetresFromProduct"] = src_r
    scale, off = float(band.get("scale", 1)), float(band.get("offset", 0))
    mean, obs, geo = area_average(a.dem_raw, (info["size"][1], info["size"][0]), band.get("noDataValue"),
                                  info, src_r, scale, off, DTYPES[band["type"]])
    published_fill = bool(a.observed_raw)
    if published_fill:
        oi = json.loads(a.observed_info.read_text())
        ob = oi["bands"][0]
        # A count product (e.g. SPC numimg: images per pixel) marks a pixel
        # unobserved by the value 0 rather than by no-data.
        nod = 0 if t.get("observedFromCount") else ob.get("noDataValue")
        _, obs, _ = area_average(a.observed_raw, (oi["size"][1], oi["size"][0]), nod,
                                 oi, src_r, 1.0, 0.0, DTYPES[ob["type"]])
    display_r = config["body"]["radiusMetres"]
    # One global datum conversion (data preprocessing, not a climate rule):
    # values are either radius or height above the product's sphere.
    lat_rows = 90 - (np.arange(H) + .5) * 180 / H
    lon_cols = -180 + (np.arange(W) + .5) * 360 / W
    ell = t.get("referenceEllipsoidMetres")
    fitted = None
    meaning = t["sourceValueMeaning"]
    t.pop("sourceValueUnitDetected", None)      # re-decided on every run
    t.pop("sourceValueMeaningDetected", None)
    if meaning == "auto":
        # Labels of some products do not say whether a value is a radius or a
        # height; a radius is within a few % of the body radius, a height is
        # not. Decided once from the product itself and recorded.
        med = float(np.nanmedian(mean))
        if abs(med * 1000 - src_r) < 0.2 * src_r:      # radius stored in km
            mean = mean * 1000
            t["sourceValueUnitDetected"] = "km (converted to m)"
            med *= 1000
        meaning = "radius" if abs(med - src_r) < 0.2 * src_r else "height"
        t["sourceValueMeaningDetected"] = f"{meaning} (median value {med:.0f} m against reference radius {src_r} m)"
        if meaning == "height" and "sourceValueUnitDetected" not in t:
            lo_, hi_ = np.nanpercentile(mean, [0.1, 99.9])
            if hi_ - lo_ < 100:
                # A whole body's relief spanning under 100 m is not credible
                # for anything this pipeline draws (all > 100 km across);
                # such a product stores heights in km.
                mean = mean * 1000
                t["sourceValueUnitDetected"] = (f"km (converted to m): 0.1-99.9 % spread "
                                                f"{hi_ - lo_:.2f} in file units")
    t_meaning = meaning
    if meaning not in ("radius", "height"):
        raise ValueError("terrain.sourceValueMeaning must be radius or height")
    if ell:
        # Height above the body's reference ellipsoid, so a flattened or
        # elongated body is not flooded by its overall shape alone
        # (planetocentric latitude; axes along the body-fixed x, y, z).
        radius = mean if t_meaning == "radius" else mean + src_r
        phi = np.radians(lat_rows)[:, None]
        lam = np.radians(lon_cols)[None, :]
        cx, sx = np.cos(phi) * np.cos(lam), np.cos(phi) * np.sin(lam)
        sz = np.sin(phi) * np.ones_like(lam)
        if ell == "fit":
            # Least-squares triaxial ellipsoid of the product's own observed
            # radii (1/r^2 is linear in 1/a^2, 1/b^2, 1/c^2), area weighted.
            ok = np.isfinite(radius) & (obs >= .5)
            wgt = np.repeat(np.cos(phi), W, 1)[ok]
            M = np.stack([(cx ** 2)[ok], (sx ** 2)[ok], (sz ** 2)[ok]], 1) * wgt[:, None]
            coef = np.linalg.lstsq(M, (1 / radius[ok] ** 2) * wgt, rcond=None)[0]
            ea, eb, ec = (1 / np.sqrt(coef)).tolist()
            fitted = [round(ea, 1), round(eb, 1), round(ec, 1)]
        elif len(ell) == 2:
            ea, eb, ec = ell[0], ell[0], ell[1]
        else:
            ea, eb, ec = ell
        height = radius - 1 / np.sqrt(cx ** 2 / ea ** 2 + sx ** 2 / eb ** 2 + sz ** 2 / ec ** 2)
    elif t_meaning == "radius":
        height = mean - display_r
    else:
        height = mean + src_r - display_r
    missing = ~np.isfinite(height)
    observed_share = float((obs * np.cos(np.radians(90 - (np.arange(H) + .5) * 180 / H))[:, None]).sum()
                           / (np.cos(np.radians(90 - (np.arange(H) + .5) * 180 / H)).sum() * W))
    # No cut-off on the observed share (owner's rule, 2026-12-10): any share is
    # accepted, recorded, and the rest hatched as 補完 in the viewer.
    edge_filled = 0
    if published_fill:
        # Resampling the 0.25-degree grid onto 2048x1024 can leave the outermost
        # polar rows without a source pixel; only that sliver may be filled.
        if missing.mean() > 0.01:
            raise ValueError(f"The published interpolation leaves {missing.mean():.2%} of cells empty")
        edge_filled = int(missing.sum())
        filled = harmonic_fill(np.where(missing, 0, height), missing) if edge_filled else height
    else:
        filled = harmonic_fill(np.where(missing, 0, height), missing)
    if not np.isfinite(filled).all() or np.abs(filled).max() > 30000:
        raise ValueError("Decoded DEM out of range; inspect scale/offset")
    # area_average binned every source pixel by its own longitude, so the DEM
    # needs no separate roll (the image below does).
    south = np.flipud(filled).astype("<f4")
    south.tofile(conf / "bed_2048x1024.f32")
    np.flipud(obs).astype("<f4").tofile(conf / "obs_2048x1024.f32")
    out = conf / "terrain"
    out.mkdir(exist_ok=True)
    levels = []
    enc_off = t["encoding"]["offsetMetres"]
    for w in (512, 1024, 2048):
        h, step = w // 2, W // w
        down = filled.reshape(h, step, w, step).mean(axis=(1, 3))
        enc = np.rint(down).astype(np.int32) + enc_off
        if enc.min() < 0 or enc.max() > 65535:
            raise ValueError("Elevation outside RG16 range")
        rgb = np.zeros((h, w, 3), np.uint8)
        rgb[:, :, 0] = enc >> 8
        rgb[:, :, 1] = enc & 255
        dest = out / f"{a.body}_{w}x{h}.png"
        Image.fromarray(rgb).save(dest, optimize=True)
        levels.append({"url": f"./worlds/{a.body}/terrain/{dest.name}", "width": w, "height": h})
    t["levels"] = levels
    lat = 90 - (np.arange(H) + .5) * 180 / H
    unobs_rows = np.flatnonzero((obs < .5).any(axis=1))
    t["processing"] = {
        "sourceDimensions": info["size"], **geo,
        "sourceValueScale": scale, "sourceValueOffsetMetres": off,
        "sourceValueMeaning": t_meaning,
        "sourceReferenceRadiusMetres": src_r, "displayReferenceRadiusMetres": display_r,
        "datumShiftMetres": (src_r - display_r) if t_meaning == "height" and not ell else None,
        "referenceEllipsoidMetres": t.get("referenceEllipsoidMetres"),
        "fittedEllipsoidMetres": fitted,
        "resampling": "mean of valid source pixels per 2048x1024 cell (binned by each pixel's own longitude/latitude), then 2x2 area means",
        "outputMinMaxMetres": [float(filled.min()), float(filled.max())],
        "observedMinMaxMetres": [float(np.nanmin(height)), float(np.nanmax(height))],
        "observedAreaShare": observed_share,
        "missingCellsAfterResampling": int((obs < .5).sum()),
        "missingFractionAfterResampling": float((obs < .5).mean()),
        "missingAreaShare": 1 - observed_share,
        "missingLatitudeBoundsDegrees": [round(float(lat[unobs_rows[-1]]), 2), round(float(lat[unobs_rows[0]]), 2)] if unobs_rows.size else None,
        "missingPolicy": t.get("publishedFillPolicy") if published_fill else "placeholder: harmonic (Laplace) surface continuing the observed edge heights; no invented craters, ridges or basins; hatched as 補完 in the viewer",
        "resamplingEdgeCellsFilled": edge_filled,
        "observedField": "obs: share of valid source pixels per cell (0..1), shipped in stages/fields.bin",
    }
    lo, hi = float(filled.min()), float(filled.max())
    config["display"]["reliefColourRangeMetres"] = [int(np.floor(lo / 1000) * 1000), int(np.ceil(hi / 1000) * 1000)]
    d = config["display"]
    if d.get("autoScale"):
        # Drawing scale and slider range from the body's own relief (display
        # choices, not data): relief x exaggeration about 8 % of the radius,
        # as for Mars (10x); the sea slider spans the whole relief range in
        # about 120 steps each way, rounded to 1-2-5 metres.
        lo_m, hi_m = d["reliefColourRangeMetres"]
        nice = lambda x: min((v for v in (1, 2, 5, 10, 20, 50, 100, 200, 500, 1000) if v >= x), default=1000)
        d["verticalExaggeration"] = max(1, int(round(0.08 * display_r / max(hi - lo, 1))))
        d["seaLevel"] = {"label": "仮想海面", "downToMetres": lo_m, "downStepMetres": nice(-lo_m / 120),
                         "upToMetres": hi_m, "upStepMetres": nice(hi_m / 120)}
        d["seaLevel"]["downToMetres"] = int(np.floor(lo_m / d["seaLevel"]["downStepMetres"])) * d["seaLevel"]["downStepMetres"]
        d["seaLevel"]["upToMetres"] = int(np.ceil(hi_m / d["seaLevel"]["upStepMetres"])) * d["seaLevel"]["upStepMetres"]
    if a.image:
        ii = json.loads(a.image_info.read_text())
        nb = len(ii["bands"])
        img = np.fromfile(a.image, dtype=np.uint8).reshape(nb, H, W).astype(float)[:3 if nb >= 3 else 1]
        # gdal_translate keeps the source georeferencing (rescaled); the first
        # column's longitude decides the roll, exactly as for any USGS map.
        ir = config["image"]["referenceRadiusMetres"]
        if ir == "fromProduct":
            ir = float(re.search(r'ELLIPSOID\["[^"]*",\s*([0-9.]+)', ii["coordinateSystem"]["wkt"]).group(1))
        lon0, *_ = georef(ii, ir)
        ishift, ifrac = roll_columns(lon0)
        if abs(ifrac) > .1:
            raise ValueError(f"Image first column {lon0} E is not on the output grid")
        b = ii["bands"][0]
        if b.get("noDataValue") is not None:
            img[img == float(b["noDataValue"])] = 0
        img = np.roll(img, ishift, axis=2)
        valid = img.max(axis=0) > 0
        lo, hi = np.percentile(img[:, valid], [1, 99.5]) if valid.any() else (0, 255)
        stretched = np.where(valid, np.clip((img - lo) / max(hi - lo, 1) * 225 + 25, 25, 250), 0).astype(np.uint8)
        pic = Image.fromarray(np.moveaxis(stretched, 0, -1)) if stretched.shape[0] == 3 else Image.fromarray(stretched[0]).convert("RGB")
        pic.save(conf / "photo.jpg", quality=86, optimize=True)
        config["image"]["processing"] = {
            "firstColumnEastLongitude": float(lon0), "longitudeRollColumns": ishift,
            "stretch": f"1-99.5 percentile of observed pixels to 25-250; unobserved pixels black",
            "size": [W, H],
        }
    (conf / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n")
    print(a.body, json.dumps(t["processing"], ensure_ascii=False))


if __name__ == "__main__":
    main()
