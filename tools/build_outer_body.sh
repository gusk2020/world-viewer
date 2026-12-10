#!/usr/bin/env bash
# One outer or small body for build-anti-kytera-outer.yml:
# download -> raw grid -> tools/prepare_outer_dem.py -> predict_planet.py.
# Everything body-specific comes from worlds/<body>/config.json:
#   terrain.source              the DEM (GeoTIFF / ISIS cube; radius or height)
#   terrain.observedSource      optional: a second product saying which pixels
#                               were observed (no-data, or a count with
#                               terrain.observedFromCount); the DEM is then a
#                               published global model, warped to 2048x1024
#   terrain.warpToGrid          warp the DEM itself to 2048x1024 (needed with
#                               observedSource, or for odd source grids)
#   terrain.generate            optional command that makes the DEM first
#                               (source then "file:<path>")
#   image.source, image.bands   the viewing mosaic (band list, default "1")
# Run with bash -euo pipefail. Only small results stay in the repository.
body=$1
W=anti-kytera/viewer/worlds
fetch() {   # url dest; "file:<repo path>" copies a file made in this run
  case "$1" in file:*) cp "${1#file:}" "$2"; return;; esac
  aria2c -x 4 -s 12 -k 4M --file-allocation=none --console-log-level=warn -o "$2" "$1" \
    || { sleep 30; curl --fail --location --retry 5 --retry-delay 30 --retry-all-errors -o "$2" "$1"; }
}
cfg() { python3 -c "import json,sys; c=json.load(open('$W/$body/config.json')); v=eval(sys.argv[1]); print('' if v is None else v)" "$1"; }
rm -rf work && mkdir work
# terrain.generate: a command (run from the repository root) that makes the
# DEM from a committed published model first, e.g. a spherical-harmonic
# shape evaluated onto a grid; terrain.source then names it as file:<path>.
gen=$(cfg "c['terrain'].get('generate')")
if [ -n "$gen" ]; then eval "$gen"; fi
fetch "$(cfg "c['image']['source']")" work/image.src
bands=""; for b in $(cfg "c['image'].get('bands','1')"); do bands="$bands -b $b"; done
itype=$(gdalinfo -json work/image.src | python3 -c "import json,sys; print(json.load(sys.stdin)['bands'][0]['type'])")
# Non-byte images (e.g. SPC albedo, Float32) are scaled 1..255 over their
# own valid range so that 0 keeps meaning "not imaged".
if [ "$itype" = Byte ]; then scale=""; else
  scale=$(gdalinfo -json -stats work/image.src | python3 -c "import json,sys; b=json.load(sys.stdin)['bands'][0]; print(f\"-scale {b['minimum']} {b['maximum']} 1 255\")"); fi
# Warp onto the same whole-globe -180..180 grid (a sphere of the image's own
# radius), area-averaged; some products span slightly less than 360 degrees.
IR=$(gdalinfo -json work/image.src | python3 -c "import json,re,sys; w=json.load(sys.stdin)['coordinateSystem']['wkt']; print(re.search(r'ELLIPSOID\[\"[^\"]*\",\s*([0-9.]+)', w).group(1))")
gdal_translate -q -of VRT -ot Byte $scale $bands work/image.src work/image.vrt
gdalwarp -q -overwrite -of ENVI -t_srs "+proj=longlat +R=$IR +no_defs" -te -180 -90 180 90 -ts 2048 1024 -r average -dstnodata 0 work/image.vrt work/image.bin
gdalinfo -json work/image.bin > work/image.json
rm -f work/image.src
# terrain.source is one URL, or a list of pieces (e.g. an equatorial and two
# polar maps) that are warped together onto the global grid.
srcs=$(cfg "' '.join(c['terrain']['source']) if isinstance(c['terrain']['source'], list) else c['terrain']['source']")
n=0; pieces=""
for u in $srcs; do n=$((n+1)); fetch "$u" work/dem$n.src; gdalinfo work/dem$n.src | head -60; pieces="$pieces work/dem$n.src"; sleep 3; done
# Warp onto a sphere of the product's own radius (its WKT ELLIPSOID), so
# no datum shift is introduced.
RR=$(gdalinfo -json work/dem1.src | python3 -c "import json,re,sys; w=json.load(sys.stdin)['coordinateSystem']['wkt']; print(re.search(r'ELLIPSOID\[\"[^\"]*\",\s*([0-9.]+)', w).group(1))")
SRS="+proj=longlat +R=$RR +no_defs"
observed=$(cfg "c['terrain'].get('observedSource')")
warp=$(cfg "c['terrain'].get('warpToGrid', False)")
extra=""
if [ -n "$observed" ]; then
  fetch "$observed" work/observed.src
  gdalinfo work/observed.src | head -40
  gdalwarp -q -overwrite -of ENVI -ot Float32 -t_srs "$SRS" -te -180 -90 180 90 -ts 2048 1024 -r near work/observed.src work/obs.bin
  gdalinfo -json work/obs.bin > work/obs.json
  extra="--observed-raw work/obs.bin --observed-info work/obs.json"
  warp=True
fi
if [ "$warp" = True ] || [ $n -gt 1 ]; then
  gdalwarp -q -overwrite -of ENVI -ot Float32 -dstnodata -3.4e38 -t_srs "$SRS" -te -180 -90 180 90 -ts 2048 1024 -r bilinear $pieces work/dem.bin
else
  gdal_translate -q -of ENVI work/dem1.src work/dem.bin
fi
rm -f work/dem*.src work/observed.src
gdalinfo -json work/dem.bin > work/dem.json
python3 tools/prepare_outer_dem.py "$body" work/dem.bin work/dem.json $extra \
  --image work/image.bin --image-info work/image.json
python3 anti-kytera/stat/predict_planet.py --body "$body" \
  --bed "$W/$body/bed_2048x1024.f32" --obs "$W/$body/obs_2048x1024.f32" \
  --radius "$(cfg "c['body']['radiusMetres']")" \
  --obliquity "$(cfg "c['body']['axialTiltDegrees']")" \
  --rotation "$(cfg "c['body']['rotationDirection']")"
rm -f "$W/$body/bed_2048x1024.f32" "$W/$body/obs_2048x1024.f32"
rm -rf work
