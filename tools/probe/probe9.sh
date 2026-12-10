#!/usr/bin/env bash
# Research probe 11 (GitHub runner): fetch the Io global-shape deposit
# (Dryad doi:10.5061/dryad.b8gtht7k6, CC0) whole into _research/io-shape/,
# and read the Io global mosaic's header.
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 600 --retry 2 -A "Mozilla/5.0 (research probe; world-viewer)" "$@"; }
mkdir -p $O/io-shape
{
echo "# probe11 $(date -u +%FT%TZ)"
g "https://datadryad.org/api/v2/versions/287665/files" > files.json
python3 -c "
import json
d=json.load(open('files.json'))
for f in d['_embedded']['stash:files']:
    print(f['path'], f['size'], 'https://datadryad.org'+f['_links']['stash:download']['href'])
" | while read p s u; do g -o "$O/io-shape/$p" "$u"; echo "## $p $s -> $(stat -c%s "$O/io-shape/$p") bytes"; done
g "https://datadryad.org/api/v2/datasets/doi%3A10.5061%2Fdryad.b8gtht7k6" | python3 -c "import json,sys;d=json.load(sys.stdin);print('license',d.get('license'));print('authors',[a.get('firstName','')+' '+a.get('lastName','') for a in d.get('authors',[])]);print('related',d.get('relatedWorks'));print('methods',d.get('methods','')[:2000]);print('usage',d.get('usageNotes','')[:1500])"
echo "## Io mosaics"
for f in Io_GalileoSSI-Voyager_Global_Mosaic_1km.tif Io_Galileo_SSI_Global_Mosaic_1km.tif; do
  echo "### $f"; gdalinfo "/vsicurl/https://planetarymaps.usgs.gov/mosaic/$f" 2>&1 | grep -E "Size is|Origin|Pixel Size|natural origin|ELLIPSOID|Band|NoData|Type=" | head -12
done
} > $O/probe11.txt 2>&1
exit 0
