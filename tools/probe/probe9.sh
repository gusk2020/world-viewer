#!/usr/bin/env bash
# Research probe 10 (GitHub runner): the Io long-wavelength topography deposit
# (Zenodo 10041958 / Dryad b8gtht7k6) and the Europa controlled DTMs' extent.
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 600 --retry 2 -A "Mozilla/5.0 (research probe; world-viewer)" "$@"; }
mkdir -p dl
{
echo "# probe10 $(date -u +%FT%TZ)"
echo "## Zenodo 10041958"
g "https://zenodo.org/api/records/10041958" > z.json
python3 - <<'PY'
import json
d=json.load(open('z.json')); m=d['metadata']
print('title:', m['title']); print('creators:', [c.get('name') for c in m.get('creators',[])])
print('license:', m.get('license')); print('doi:', d.get('doi'), 'related:', m.get('related_identifiers'))
import re; print('description:', re.sub('<[^>]+>',' ',m.get('description',''))[:3000])
for f in d.get('files',[]): print('FILE', f['key'], f['size'], f['links']['self'])
PY
python3 -c "import json;[print(f['key'],f['links']['self'],f['size']) for f in json.load(open('z.json')).get('files',[])]" | while read k u s; do
  if [ "$s" -lt 400000000 ]; then g -o "dl/$k" "$u"; echo "### $k ($s bytes): $(file -b "dl/$k")"; fi
done
cd dl
for f in *; do
  case "$f" in
    *.zip) unzip -o -q "$f" -d "${f%.zip}" && find "${f%.zip}" -type f | head -50 | while read x; do echo "  $x $(stat -c%s "$x") $(file -b "$x" | cut -c1-80)"; done ;;
  esac
done
find . -type f \( -iname '*.tif' -o -iname '*.cub' -o -iname '*.img' -o -iname '*.nc' -o -iname '*.grd' -o -iname '*.lbl' \) | head -20 | while read x; do echo "#### gdalinfo $x"; gdalinfo -stats "$x" 2>&1 | grep -E "Driver|Size is|Origin|Pixel Size|Minimum|NoData|Longitude|PROJCRS|ELLIPSOID|Type=" | head -15; done
find . -type f \( -iname '*.txt' -o -iname '*.csv' -o -iname '*.m' -o -iname '*.py' -o -iname '*.md' -o -iname '*.dat' -o -iname 'README*' \) | head -30 | while read x; do echo "#### head $x ($(wc -l < "$x") lines)"; head -c 1500 "$x"; echo; done
find . -type f -iname '*.mat' | head -10 | while read x; do echo "#### mat $x"; python3 -c "
import scipy.io as s,sys
try:
  d=s.loadmat(sys.argv[1]); [print(' ',k,getattr(v,'shape',''),getattr(v,'dtype','')) for k,v in d.items() if not k.startswith('__')]
except Exception as e: print(' ',e)" "$x"; done
cd ..
echo "## Dryad file list"
g "https://datadryad.org/api/v2/versions/287665/files" | python3 -c "import json,sys;d=json.load(sys.stdin);[print(f.get('path'),f.get('size'),f.get('mimeType')) for f in d.get('_embedded',{}).get('stash:files',[])]" 2>&1
echo "## Europa USGS controlled DTMs on S3"
aws s3 ls --no-sign-request --recursive s3://astrogeo-ard/jupiter/europa/galileo_voyager/usgs_controlled_dtms/ 2>&1 | head -60
for k in $(aws s3 ls --no-sign-request --recursive s3://astrogeo-ard/jupiter/europa/galileo_voyager/usgs_controlled_dtms/ 2>/dev/null | awk '{print $4}' | grep -iE '\.tif$' | grep -viE 'ortho|hillshade|error|_ER|_FOM' | head -12); do
  echo "### $k"; gdalinfo "/vsis3/astrogeo-ard/$k" --config AWS_NO_SIGN_REQUEST YES 2>&1 | grep -E "Size is|Pixel Size|Upper Left|Lower Right|PROJCRS|Longitude of|latitude of" | head -8
done
} > $O/probe10.txt 2>&1
exit 0
