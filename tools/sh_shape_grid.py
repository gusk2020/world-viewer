"""Evaluate a published spherical-harmonic shape model onto the 2048 x 1024
global grid the outer-body pipeline reads, as a GeoTIFF of radius in metres.

Used for bodies whose only global topography is a researcher's low-degree
shape fit (Io: Gyalay & Nimmo 2023, Dryad doi:10.5061/dryad.b8gtht7k6, CC0).
Nothing is added beyond the published coefficients: no craters, mountains or
noise. The result is marked as a published estimate (dots) in the viewer.

    python3 tools/sh_shape_grid.py COEFFS OUT.tif --radius R --norm {4pi,schmidt,none} [--units km|m]

COEFFS: whitespace/comma separated rows "l m C S" (lines that do not parse
as four numbers are ignored). C00 (if present) is the mean radius; if it is
absent, --radius is used. Planetocentric latitude, east longitude.
"""
import argparse, math, re, subprocess
import numpy as np
from scipy.special import lpmv


def read_coeffs(path):
    rows = []
    for line in open(path, encoding="utf-8", errors="ignore"):
        nums = re.findall(r"[-+]?\d*\.?\d+(?:[eEdD][-+]?\d+)?", line.replace("D", "E"))
        if len(nums) >= 4 and re.fullmatch(r"\s*[-+]?\d+[\s,;]+[-+]?\d+[\s,;].*", line):
            l, m = int(float(nums[0])), int(float(nums[1]))
            rows.append((l, m, float(nums[2]), float(nums[3])))
    return rows


def evaluate(rows, norm, lat, lon):
    phi = np.radians(lat)[:, None]
    lam = np.radians(lon)[None, :]
    x = np.sin(phi)  # cos(colatitude)
    r = np.zeros((lat.size, lon.size))
    for l, m, c, s in rows:
        p = lpmv(m, l, x) * (-1) ** m  # remove Condon-Shortley phase
        if norm == "4pi":
            k = (2 - (m == 0)) * (2 * l + 1) * math.factorial(l - m) / math.factorial(l + m)
            p = p * math.sqrt(k)
        elif norm == "schmidt":
            p = p * math.sqrt((2 - (m == 0)) * math.factorial(l - m) / math.factorial(l + m))
        r += p * (c * np.cos(m * lam) + s * np.sin(m * lam))
    return r


def main():
    a = argparse.ArgumentParser()
    a.add_argument("coeffs"); a.add_argument("out")
    a.add_argument("--radius", type=float, required=True, help="sphere radius (m) for the GeoTIFF and if C00 is absent")
    a.add_argument("--norm", default="4pi", choices=["4pi", "schmidt", "none"])
    a.add_argument("--units", default="km", choices=["km", "m"])
    a.add_argument("--width", type=int, default=2048)
    a = a.parse_args()
    rows = read_coeffs(a.coeffs)
    k = 1000.0 if a.units == "km" else 1.0
    rows = [(l, m, c * k, s * k) for l, m, c, s in rows]
    W, H = a.width, a.width // 2
    lat = 90 - (np.arange(H) + .5) * 180 / H
    lon = -180 + (np.arange(W) + .5) * 360 / W
    r = evaluate(rows, a.norm, lat, lon)
    if not any(l == 0 for l, *_ in rows):
        r += a.radius
    print(f"{len(rows)} coefficients, degree <= {max(l for l, *_ in rows)}; radius {r.min():.0f}..{r.max():.0f} m")
    raw = a.out + ".f32"
    r.astype("<f4").tofile(raw)
    open(raw + ".hdr", "w").write(
        f"ENVI\nsamples = {W}\nlines = {H}\nbands = 1\nheader offset = 0\nfile type = ENVI Standard\n"
        f"data type = 4\ninterleave = bsq\nbyte order = 0\n")
    subprocess.run(["gdal_translate", "-q", "-of", "GTiff", "-a_srs", f"+proj=longlat +R={a.radius} +no_defs",
                    "-a_ullr", "-180", "90", "180", "-90", raw, a.out], check=True)


if __name__ == "__main__":
    main()
