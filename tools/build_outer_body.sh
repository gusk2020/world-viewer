#!/usr/bin/env bash
# One outer body (ceres | pluto | titan) for build-anti-kytera-outer.yml:
# download -> raw grid -> tools/prepare_outer_dem.py -> predict_planet.py.
# Run with bash -euo pipefail. Only small results stay in the repository.
body=$1
W=anti-kytera/viewer/worlds
fetch() {   # url dest
  aria2c -x 12 -s 12 -k 4M --file-allocation=none --console-log-level=warn -o "$2" "$1" \
    || curl --fail --location --retry 3 -o "$2" "$1"
}
cfg() { python3 -c "import json,sys; c=json.load(open('$W/$body/config.json')); print(eval(sys.argv[1]))" "$1"; }
rm -rf work && mkdir work
fetch "$(cfg "c['image']['source']")" work/image.tif
gdal_translate -q -of ENVI -ot Byte -r average -outsize 2048 1024 work/image.tif work/image.bin
gdalinfo -json work/image.bin > work/image.json
if [ "$body" = titan ]; then
  fetch "$(cfg "c['terrain']['source']")" work/interp.cub
  fetch "$(cfg "c['terrain']['observedSource']")" work/observed.cub
  gdalinfo work/interp.cub | head -40
  SRS="+proj=longlat +R=$(cfg "c['terrain']['sourceReferenceRadiusMetres']") +no_defs"
  gdalwarp -q -overwrite -of ENVI -ot Float32 -t_srs "$SRS" -te -180 -90 180 90 -ts 2048 1024 -r bilinear work/interp.cub work/dem.bin
  gdalwarp -q -overwrite -of ENVI -ot Float32 -t_srs "$SRS" -te -180 -90 180 90 -ts 2048 1024 -r near work/observed.cub work/obs.bin
  gdalinfo -json work/dem.bin > work/dem.json
  gdalinfo -json work/obs.bin > work/obs.json
  python3 tools/prepare_outer_dem.py "$body" work/dem.bin work/dem.json \
    --observed-raw work/obs.bin --observed-info work/obs.json \
    --image work/image.bin --image-info work/image.json
else
  fetch "$(cfg "c['terrain']['source']")" work/dem.tif
  gdalinfo -json work/dem.tif > work/dem.json
  gdal_translate -q -of ENVI work/dem.tif work/dem.bin
  rm work/dem.tif
  python3 tools/prepare_outer_dem.py "$body" work/dem.bin work/dem.json \
    --image work/image.bin --image-info work/image.json
fi
python3 anti-kytera/stat/predict_planet.py --body "$body" \
  --bed "$W/$body/bed_2048x1024.f32" --obs "$W/$body/obs_2048x1024.f32" \
  --radius "$(cfg "c['body']['radiusMetres']")" \
  --obliquity "$(cfg "c['body']['axialTiltDegrees']")" \
  --rotation "$(cfg "c['body']['rotationDirection']")"
rm -f "$W/$body/bed_2048x1024.f32" "$W/$body/obs_2048x1024.f32"
rm -rf work
