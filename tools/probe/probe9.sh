#!/usr/bin/env bash
# Research probe 13 (GitHub runner): the producers' own descriptions of the
# DEMs, to check the viewer's observed / estimated / filled wording against them.
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 300 --retry 2 -A "Mozilla/5.0 (research probe; world-viewer)" "$@"; }
{
echo "# probe13 $(date -u +%FT%TZ)"
for q in "vesta%20hamo%20dtm" "enceladus%20global%20dem" "ceres%20hamo%20dtm" "charon%20global%20dem" "pluto%20global%20dem"; do
  echo "## CKAN search $q"
  g "https://astrogeology.usgs.gov/ckan/api/3/action/package_search?q=$q&rows=4" | python3 -c "
import json,sys,re
d=json.load(sys.stdin)
for p in d['result']['results']:
    print('### '+p['name']+' | '+p.get('title',''))
    print(re.sub(r'\s+',' ',re.sub('<[^>]+>',' ',p.get('notes') or ''))[:3500])
    for r in p.get('resources',[]): print('   res', r.get('name'), r.get('url'))
" 2>&1
done
echo "## PDS SBN SPC bundle readmes (Mimas, Phoebe)"
for u in https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/ https://sbnarchive.psi.edu/pds4/cassini/satellite-phoebe.cassini.shape-models-maps_V1_0/; do
  echo "### $u"; g "$u" | grep -oiE 'href="[^"]+"' | head -30
  for f in readme.txt document/readme.txt ref.txt; do g "$u$f" | head -c 4000; echo; done
done
} > $O/probe13.txt 2>&1
exit 0
