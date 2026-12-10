"""Charon: does the New Horizons mosaic line up with the DEM?  Full-resolution
check on the runner. Both USGS products declare the same grid (12693x6347,
SimpleCylindrical, origin -180).  Here the image's band-passed texture and its
shading are correlated with the DEM's slopes at every shift up to about +-7 deg,
for the plain, east-west-mirrored, north-south-mirrored and 180-deg-rolled
image.  A real alignment gives one sharp peak; a georeferencing error moves it."""
import subprocess, numpy as np, os, sys
from scipy import ndimage
B = "https://planetarymaps.usgs.gov/mosaic/"
F = {"dem": "Charon_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif",
     "img": "Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif"}
def run(*a): return subprocess.run(a, check=True, capture_output=True, text=True).stdout
arr = {}
for k, f in F.items():
    run("curl", "-sSL", "-m", "1500", "--retry", "3", "-o", f, B + f)
    info = run("gdalinfo", f)
    print(f"## {k}: " + " / ".join(l.strip() for l in info.splitlines()
          if any(s in l for s in ("Size is", "Origin", "Pixel Size", "NoData", "Type=", "natural origin", "Scale", "Offset"))))
    run("gdal_translate", "-q", "-of", "ENVI", "-ot", "Float32", "-outsize", "50%", "50%", "-r", "average", f, k + ".raw")
    w, h = [int(x) for x in run("gdalinfo", k + ".raw").split("Size is ")[1].split("\n")[0].split(",")]
    a = np.fromfile(k + ".raw", np.float32).reshape(h, w)
    nd = [l for l in info.splitlines() if "NoData" in l]
    if nd:
        v = float(nd[0].split("=")[1]); a[np.isclose(a, v) | (np.abs(a) > 3e4)] = np.nan
    arr[k] = a
    os.remove(f)
dem, img = arr["dem"], arr["img"]
h, w = dem.shape
print("grid", w, h, "deg/px", 360 / w)
print("dem valid share", np.isfinite(dem).mean(), "img>0 share", np.nanmean(img > 0))
lat = 90 - (np.arange(h) + 0.5) * 180 / h
band = (np.abs(lat) < 65)[:, None]
def bp(a, valid):
    a = np.where(valid, a, 0.0)
    m = ndimage.gaussian_filter(valid.astype(float), 6) + 1e-6
    lo = ndimage.gaussian_filter(a, 6) / m
    hi = ndimage.gaussian_filter(a, 1.2) / (ndimage.gaussian_filter(valid.astype(float), 1.2) + 1e-6)
    return np.where(valid, hi - lo, 0.0)
vd = np.isfinite(dem) & band
dz = bp(np.nan_to_num(dem), vd)
gy, gx = np.gradient(dz)
gmag = np.hypot(gx, gy)
def norm(a, v):
    a = np.where(v, a, 0.0); s = a[v].std() or 1; m = a[v].mean()
    return np.where(v, (a - m) / s, 0.0)
def xcorr(a, b, va, vb, maxs=(60, 120)):
    """normalised cross-correlation of a (fixed) and b (shifted) over shifts."""
    A = np.fft.rfft2(a); Bc = np.conj(np.fft.rfft2(b))
    num = np.fft.irfft2(A * Bc, s=a.shape)
    cnt = np.fft.irfft2(np.fft.rfft2(va.astype(float)) * np.conj(np.fft.rfft2(vb.astype(float))), s=a.shape)
    c = num / np.maximum(cnt, 1)
    ys = np.r_[0:maxs[0] + 1, -maxs[0]:0]; xs = np.r_[0:maxs[1] + 1, -maxs[1]:0]
    sub = c[np.ix_(ys % a.shape[0], xs % a.shape[1])]
    i = np.unravel_index(np.argmax(np.abs(sub)), sub.shape)
    # sharpness: peak over the 95th percentile of |c| away from the peak
    return sub[i], int(ys[i[0]]), int(xs[i[1]]), float(np.abs(sub[i]) / np.percentile(np.abs(sub), 95)), float(sub[0, 0])
variants = {"plain": img, "mirror_EW": img[:, ::-1], "mirror_NS": img[::-1, :], "roll180": np.roll(img, w // 2, axis=1)}
for name, im in variants.items():
    vi = np.isfinite(im) & (im > 0) & band
    ib = bp(np.nan_to_num(im), vi)
    iy, ix = np.gradient(ib)
    imag = np.hypot(ix, iy)
    v = vd  # fixed
    print(f"## {name}")
    for lab, a, b in (("texture |grad| dem vs img", gmag, imag), ("dem d/dx vs img bp", gx, ib), ("dem d/dy vs img bp", gy, ib)):
        c, dy, dx, sharp, c00 = xcorr(norm(a, v), norm(b, vi), v, vi)
        print(f"  {lab:28s} peak {c:+.3f} at dy {dy:+d} px ({dy*180/h:+.2f} deg) dx {dx:+d} px ({dx*360/w:+.2f} deg)  sharpness {sharp:.2f}  at zero {c00:+.3f}")
# Where the DEM holds data, at the image's own resolution: is the image there detailed?
vi = np.isfinite(img) & (img > 0)
ib = np.abs(bp(np.nan_to_num(img), vi))
print("img detail inside DEM coverage", float(ib[vd & vi].mean()), "outside", float(ib[~np.isfinite(dem) & vi & band].mean()))
for sh in range(-200, 201, 20):
    m = np.roll(vd, sh, axis=1)
    print(f"  coverage shift {sh:+d} px ({sh*360/w:+.1f} deg): detail inside {ib[m & vi].mean():.3f}")
np.save("/tmp/charon_small.npy", np.stack([dem[::4, ::4], img[::4, ::4]]))
