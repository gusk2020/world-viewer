"""Probe 3 (runner only): inventory the future-scenario vector files and the
Way et al. (2021) topography grids, and convert every PaleoDEM to a compact
2048x1024 int16 grid for inspection. Writes reports into the research folder."""
import glob, json, os, re, sys
import numpy as np

OUT = "anti-kytera/viewer/worlds/_research/earth-eras"
rep = {}

import pygplates
for f in sorted(glob.glob(OUT + "/mendeley/*.gpml")):
    fc = pygplates.FeatureCollection(f)
    items = []
    for ft in fc:
        b, e = ft.get_valid_time()
        items.append({"pid": ft.get_reconstruction_plate_id(), "type": str(ft.get_feature_type()),
                      "name": ft.get_name(), "valid": [b if np.isfinite(b) else "inf", e if np.isfinite(e) else "-inf"],
                      "ngeom": len(ft.get_geometries())})
    pids = sorted({i["pid"] for i in items})
    valids = sorted({tuple(map(str, i["valid"])) for i in items})
    rep[os.path.basename(f)] = {"features": len(items), "plate_ids": pids, "valid_times": valids[:60],
                                "types": sorted({i["type"] for i in items}), "sample": items[:5]}

ways = {}
import netCDF4
for f in sorted(glob.glob("w/osf/**/INPUT_FILES/*Z72X46N*.nc", recursive=True)):
    d = netCDF4.Dataset(f)
    v = {}
    for k, x in d.variables.items():
        a = np.ma.filled(x[:].astype(float), np.nan)
        v[k] = {"shape": list(a.shape), "min": float(np.nanmin(a)) if a.size else None,
                "max": float(np.nanmax(a)) if a.size else None, "long_name": getattr(x, "long_name", ""),
                "units": getattr(x, "units", "")}
    ways[os.path.basename(f)] = {"vars": v, "attrs": {a: str(d.getncattr(a)) for a in d.ncattrs()}}
    np.savez_compressed(OUT + "/way/" + os.path.basename(f)[:-3] + ".npz",
                        **{k: np.ma.filled(x[:].astype(np.float32), np.nan) for k, x in d.variables.items() if x.ndim >= 1})
rep["way_topography"] = ways

# PaleoDEMs: 6-arc-minute where available, 1-degree otherwise.
def age_of(path):
    return float(re.search(r"_([0-9.]+)Ma\.nc$", path).group(1))
fine = {age_of(p): p for p in glob.glob("w/d6/**/Map*_6min_*Ma.nc", recursive=True) if "__MACOSX" not in p}
coarse = {age_of(p): p for p in glob.glob("w/d1/**/Map*_1deg_*Ma.nc", recursive=True) if "__MACOSX" not in p}
stats = []
grids = {}
for age in sorted(set(fine) | set(coarse)):
    src = fine.get(age) or fine.get(round(age)) or coarse[age]
    d = netCDF4.Dataset(src)
    lat = d.variables["latitude"][:].astype(float); lon = d.variables["longitude"][:].astype(float)
    z = np.ma.filled(d.variables["z"][:].astype(float), np.nan)
    if lat[0] > lat[-1]:
        z = z[::-1]; lat = lat[::-1]
    # drop the duplicated 180 column
    if np.isclose(lon[-1] - lon[0], 360):
        z = z[:, :-1]; lon = lon[:-1]
    stats.append({"age": age, "file": os.path.basename(src), "fine": src in fine.values(), "shape": list(z.shape),
                  "lat": [lat[0], lat[-1]], "lon": [lon[0], lon[-1]], "nan": int(np.isnan(z).sum()),
                  "min": float(np.nanmin(z)), "max": float(np.nanmax(z)),
                  "land": float((z >= 0).mean()), "desc": str(getattr(d, "description", ""))})
rep["paleodem"] = stats
json.dump(rep, open(OUT + "/probe3.json", "w"), indent=1, default=str)
print(json.dumps(stats[:3], indent=1))
