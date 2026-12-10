"""Future Earth terrain for the four supercontinent scenarios (an ESTIMATE).

Source of the plate motions: Davies, Green & Duarte (2018) "Back to the
future: Testing different scenarios for the next supercontinent gathering",
Global and Planetary Change, data on Mendeley Data doi:10.17632/342zcbtvw9.1
(CC BY-NC 3.0): one GPlates rotation file per scenario, the Matthews et al.
(2016) continental lithosphere polygons (plate ids 101..803) and schematic
ridges/subduction zones redrawn every 25 Myr. Their GPlates clock counts
down: 300 is the present and 300 - T is T Myr in the future.

There is no published elevation model for these scenarios at a usable
resolution, so the terrain here is built by a stated rule set, and every
rule is an assumption, not a result of the study:

  continents  each present-day cell inside a continental polygon is carried
              with its plate (the plate's finite rotation at that time).
              Its height is today's bedrock (GEBCO_2026 sub-ice, the
              Anti-KyTerra bedrock); no erosion, no isostasy.
  collision   where two plates claim the same cell, the higher value is kept
              and an orogen is added: +3000 m smoothed over ~250 km
              (order of magnitude of today's Himalaya-Tibet mean height).
  arcs        continental cells within ~300 km of a subduction line of that
              time get up to +1500 m (Andean-type margin, rough).
  ocean       every cell no continent claims is new ocean floor: depth from
              the Stein & Stein (1992) GDH1 age-depth relation, with age =
              distance to the nearest ridge of that time / 25 km per Myr
              (assumed half spreading rate). Trenches: up to -3000 m within
              ~80 km of a subduction line. Margins: the depth blends toward
              -2000 m within 200 km of a continent (a continental slope).

Grids are 2048x1024, south-first, longitude -180..180 (cell centres),
the convention of anti-kytera/stat/predict_planet.py.
"""
import math
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "anti-kytera/viewer/worlds/_research/earth-eras/mendeley"
W, H = 2048, 1024
R_KM = 6371.0
PRESENT_CLOCK = 300.0   # Davies et al.: GPlates time 300 is the present day

SCENARIOS = {
    # id: (file prefix, end of the model in Myr after present, Japanese name, English names)
    "pangaea-ultima": ("1_Pangea_Ultima", 250, "パンゲア・ウルティマ", "Pangaea Ultima / Proxima"),
    "novopangaea": ("2_Novopangea", 200, "ノヴォパンゲア", "Novopangaea"),
    "aurica": ("3_Aurica", 250, "オーリカ", "Aurica"),
    "amasia": ("4_Amasia", 200, "アメイジア", "Amasia"),
}
# the rule constants (all assumptions; recorded in every era's config.json)
RULES = {
    "collisionUpliftM": 3000.0, "collisionSmoothKm": 250.0,
    "arcUpliftM": 1500.0, "arcSigmaKm": 120.0, "arcReachKm": 300.0,
    "trenchDepthM": 3000.0, "trenchSigmaKm": 40.0,
    "halfSpreadingKmPerMyr": 25.0, "slopeBlendKm": 200.0, "slopeDepthM": -2000.0,
    "ageDepth": "Stein & Stein (1992) GDH1: d = 2600 + 365 sqrt(t) for t < 20 Myr, 5651 - 2473 exp(-0.0278 t) otherwise",
}


def cell_vectors():
    lat = np.radians(-90 + (np.arange(H) + 0.5) * 180 / H)
    lon = np.radians(-180 + (np.arange(W) + 0.5) * 360 / W)
    la, lo = np.meshgrid(lat, lon, indexing="ij")
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], -1)


def to_latlon(v):
    lat = np.degrees(np.arcsin(np.clip(v[..., 2], -1, 1)))
    lon = np.degrees(np.arctan2(v[..., 1], v[..., 0]))
    return lat, lon


def sample_nearest(grid, lat, lon):
    j = np.clip(((lat + 90) / 180 * H).astype(int), 0, H - 1)
    i = (((lon + 180) / 360 * W).astype(int)) % W
    return grid[j, i]


def sample_bilinear(grid, lat, lon):
    fy = np.clip((lat + 90) / 180 * H - 0.5, 0, H - 1)
    fx = (lon + 180) / 360 * W - 0.5
    y0 = np.floor(fy).astype(int); y1 = np.minimum(y0 + 1, H - 1); wy = fy - y0
    x0 = np.floor(fx).astype(int); wx = fx - x0; x0 %= W; x1 = (x0 + 1) % W
    return (grid[y0, x0] * (1 - wx) + grid[y0, x1] * wx) * (1 - wy) + (grid[y1, x0] * (1 - wx) + grid[y1, x1] * wx) * wy


def plate_raster(polygon_file=SRC / "Matthews_Cont_Lith_extents.gpml"):
    """Present-day plate id of each 2048x1024 cell (0 = not continental).

    Exact spherical point-in-polygon (pygplates) for every cell within the
    polygon's own angular reach of its centroid; the Antarctic polygons
    enclose the south pole, which a planar projection gets wrong."""
    import pygplates
    vec = cell_vectors().reshape(-1, 3)
    out = np.zeros(W * H, np.int32)
    for ft in pygplates.FeatureCollection(str(polygon_file)):
        pid = ft.get_reconstruction_plate_id()
        for g in ft.get_geometries():
            pts = np.array([p.to_xyz() for p in g.get_points()])
            c = np.array(g.get_interior_centroid().to_xyz()); c /= np.linalg.norm(c)
            reach = np.arccos(np.clip(pts @ c, -1, 1)).max() + 0.05
            idx = np.nonzero((out == 0) & (vec @ c >= np.cos(min(reach, np.pi))))[0]
            inside = np.fromiter((g.is_point_in_polygon(pygplates.PointOnSphere(*vec[k])) for k in idx), bool, len(idx))
            out[idx[inside]] = pid
    out = out.reshape(H, W)
    # The two Antarctic polygons meet along meridians to the pole; cells on
    # that shared edge can fall in neither. Give such a cell (south of 75S,
    # unclaimed, with claimed cells within 3 columns on both sides) its
    # western neighbour's plate.
    for j in range(int((90 - 75) / 180 * H)):
        row = out[j]
        for i in np.nonzero(row == 0)[0]:
            west = [row[(i - d) % W] for d in range(1, 4) if row[(i - d) % W]]
            east = [row[(i + d) % W] for d in range(1, 4) if row[(i + d) % W]]
            if west and east:
                row[i] = west[0]
    # Within 1 degree of the pole a cell is a few km wide and the polygon
    # edges cross whole spans of them: every cell there takes the nearest
    # claimed cell of its row (the pole itself lies inside West Antarctica).
    for j in range(int(H / 180) + 1):
        row = out[j]
        claimed = np.nonzero(row)[0]
        if 0 < len(claimed) < W:
            for i in np.nonzero(row == 0)[0]:
                k = claimed[np.argmin(np.minimum(abs(claimed - i), W - abs(claimed - i)))]
                row[i] = row[k]
    return out


def rotation_matrix(fr):
    """3x3 matrix of a pygplates FiniteRotation."""
    import pygplates
    m = np.zeros((3, 3))
    for k, axis in enumerate(np.eye(3)):
        m[:, k] = np.array((fr * pygplates.PointOnSphere(*axis)).to_xyz())
    return m


def tessellated_points(features, clock):
    import pygplates
    pts = []
    for ft in features:
        b, e = ft.get_valid_time()
        if not (b >= clock >= e):
            continue
        for g in ft.get_geometries():
            for p in g.to_tessellated(math.radians(0.1)).get_points():
                pts.append(p.to_xyz())
    return np.array(pts) if pts else np.zeros((0, 3))


def arc_km(tree, vec):
    d, _ = tree.query(vec, workers=-1)
    return 2 * R_KM * np.arcsin(np.clip(d / 2, 0, 1))


def gdh1_depth(age_myr):
    t = np.maximum(age_myr, 0)
    return np.where(t < 20, 2600 + 365 * np.sqrt(t), 5651 - 2473 * np.exp(-0.0278 * t))


def smooth_sphere_km(field, sigma_km):
    """Gaussian smoothing with a ground-distance sigma on the lat-lon grid."""
    dy = math.pi * R_KM / H
    out = gaussian_filter(field, (sigma_km / dy, 0), mode=("nearest", "wrap"))
    lat = np.radians(-90 + (np.arange(H) + 0.5) * 180 / H)
    res = np.empty_like(out)
    for j in range(H):
        dx = max(math.cos(lat[j]), 1e-3) * 2 * math.pi * R_KM / W
        res[j] = gaussian_filter(out[j], min(sigma_km / dx, W / 4), mode="wrap")
    return res


def build(scenario, t_myr, present_bed, pid_raster):
    """Future terrain (metres, 2048x1024 south-first) and a record of what was done."""
    import pygplates
    prefix, end, _, _ = SCENARIOS[scenario]
    if not 0 < t_myr <= end:
        raise ValueError(f"{scenario}: {t_myr} Myr is outside the model (0..{end})")
    clock = PRESENT_CLOCK - t_myr
    rot = pygplates.RotationModel(str(SRC / f"{prefix}.rot"))
    vec = cell_vectors().reshape(-1, 3)
    claims = np.zeros(W * H, np.int16)
    elev = np.full(W * H, -np.inf)
    for pid in np.unique(pid_raster[pid_raster > 0]):
        m = rotation_matrix(rot.get_rotation(clock, int(pid)))
        v0 = vec @ m          # inverse rotation of every target cell (m is orthonormal)
        lat0, lon0 = to_latlon(v0)
        mine = sample_nearest(pid_raster, lat0, lon0) == pid
        z = sample_bilinear(present_bed, lat0[mine], lon0[mine])
        claims[mine] += 1
        elev[mine] = np.maximum(elev[mine], z)
    cont = claims > 0
    overlap = (claims >= 2).astype(float).reshape(H, W)
    rec = {"continentalShare": float(cont.mean()), "overlapShare": float((claims >= 2).mean())}

    ridges = tessellated_points(pygplates.FeatureCollection(str(SRC / f"{prefix}_Ridges.gpml")), clock)
    subd = tessellated_points(pygplates.FeatureCollection(str(SRC / f"{prefix}_Subduction_zones.gpml")), clock)
    rec["ridgePoints"], rec["subductionPoints"] = len(ridges), len(subd)

    z = np.where(cont, elev, 0.0)
    # collision orogen
    c = smooth_sphere_km(overlap, RULES["collisionSmoothKm"] / 2)
    c = np.clip(c / max(c.max(), 1e-9) * 2, 0, 1).ravel() if c.max() > 0 else c.ravel()
    z = z + np.where(cont, RULES["collisionUpliftM"] * c, 0)
    # ocean floor
    ocean = ~cont
    if len(ridges):
        age = arc_km(cKDTree(ridges), vec[ocean]) / RULES["halfSpreadingKmPerMyr"]
    else:
        age = np.full(ocean.sum(), 200.0)
    depth = -gdh1_depth(age)
    contmask = cont.reshape(H, W)
    edge = contmask & ~(np.roll(contmask, 1, 1) & np.roll(contmask, -1, 1) &
                        np.vstack([contmask[:1], contmask[:-1]]) & np.vstack([contmask[1:], contmask[-1:]]))
    edge_vec = vec[edge.ravel()]
    if len(edge_vec):
        dc = arc_km(cKDTree(edge_vec), vec[ocean])
        s = np.clip(dc / RULES["slopeBlendKm"], 0, 1); s = s * s * (3 - 2 * s)
        depth = (1 - s) * RULES["slopeDepthM"] + s * depth
    z[ocean] = depth
    # subduction: trenches on the ocean side, an arc on continental cells
    if len(subd):
        ds = arc_km(cKDTree(subd), vec)
        trench = RULES["trenchDepthM"] * np.exp(-0.5 * (ds / RULES["trenchSigmaKm"]) ** 2)
        arc = RULES["arcUpliftM"] * np.exp(-0.5 * (ds / RULES["arcSigmaKm"]) ** 2) * (ds < RULES["arcReachKm"])
        z = np.where(ocean, z - trench, z + arc)
    z = z.reshape(H, W)
    rec.update({"minM": float(z.min()), "maxM": float(z.max()), "landShareAt0m": float((z >= 0).mean())})
    return z.astype(np.float32), rec


def way_grid(path):
    """Way et al. (2021) 4x5 degree surface/bathymetry (zatmocean) -> 2048x1024 bilinear."""
    d = np.load(path)
    z = d["zatmocean"].astype(float)            # (46 lat, 72 lon), lat -89..89 (poles are 2-degree half rows)
    lat = d["lat"].astype(float); lon = d["lon"].astype(float)
    lat_t = -90 + (np.arange(H) + 0.5) * 180 / H
    lon_t = -180 + (np.arange(W) + 0.5) * 360 / W
    lat_e = np.concatenate([[-90], lat, [90]]); z_e = np.vstack([z[:1], z, z[-1:]])
    fy = np.interp(lat_t, lat_e, np.arange(len(lat_e)))
    y0 = np.floor(fy).astype(int); y1 = np.minimum(y0 + 1, len(lat_e) - 1); wy = (fy - y0)[:, None]
    fx = (lon_t - lon[0]) / (lon[1] - lon[0]); x0 = np.floor(fx).astype(int); wx = (fx - x0)[None, :]
    x0 %= len(lon); x1 = (x0 + 1) % len(lon)
    out = (z_e[y0][:, x0] * (1 - wx) + z_e[y0][:, x1] * wx) * (1 - wy) + (z_e[y1][:, x0] * (1 - wx) + z_e[y1][:, x1] * wx) * wy
    return out.astype(np.float32)
