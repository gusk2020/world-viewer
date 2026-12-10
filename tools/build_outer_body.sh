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
#   image.source, image.bands   the viewing mosaic (band list, default "1")
# Run with bash -euo pipefail. Only small results stay in the repository.
body=$1
W=anti-kytera/viewer/worlds
fetch() {   # url dest
  aria2c -x 12 -s 12 -k 4M --file-allocation=none --console-log-level=warn -o "$2" "$1" \
    || curl --fail --location --retry 3 -o "$2" "$1"
}
cfg() { python3 -c "import json,sys; c=json.load(open('$W/$body/config.json')); v=eval(sys.argv[1]); print('' if v is None else v)" "$1"; }
rm -rf work && mkdir work
fetch "$(cfg "c['image']['source']")" work/image.src
bands=""; for b in $(cfg "c['image'].get('bands','1')"); do bands="$bands -b $b"; done
itype=$(gdalinfo -json work/image.src | python3 -c "import json,sys; print(json.load(sys.stdin)['bands'][0]['type'])")
# Non-byte images (e.g. SPC albedo, Float32) are scaled 1..255 over their
# own valid range so that 0 keeps meaning "not imaged".
if [ "$itype" = Byte ]; then scale=""; else
  scale=$(gdalinfo -json -stats work/image.src | python3 -c "import json,sys; b=json.load(sys.stdin)['bands'][0]; print(f\"-scale {b['minimum']} {b['maximum']} 1 255\")"); fi
gdal_translate -q -of ENVI -ot Byte $scale $bands -r average -outsize 2048 1024 work/image.src work/image.bin
gdalinfo -json work/image.bin > work/image.json
rm -f work/image.src
fetch "$(cfg "c['terrain']['source']")" work/dem.src
gdalinfo work/dem.src | head -60
SRS="+proj=longlat +R=$(cfg "c['terrain']['sourceReferenceRadiusMetres']") +no_defs"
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
if [ "$warp" = True ]; then
  gdalwarp -q -overwrite -of ENVI -ot Float32 -t_srs "$SRS" -te -180 -90 180 90 -ts 2048 1024 -r bilinear work/dem.src work/dem.bin
else
  gdal_translate -q -of ENVI work/dem.src work/dem.bin
fi
rm -f work/dem.src work/observed.src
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
