#!/usr/bin/env bash
# Research probe round 8 (GitHub runner), the last for Io: the rpif.asu.edu
# zip named in Williams et al. 2021 is gone (404). Look for its archived copy
# (Wayback, PDS search API, USGS STAC), and read the IAU gazetteer entries of
# the basins used as alignment landmarks. Output: _research/probe8.txt
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 120 --retry 2 "$@"; }
{
echo "# probe8 $(date -u +%FT%TZ)"
echo "## Wayback availability"
g "https://archive.org/wayback/available?url=rpif.asu.edu/downloads/PDART_Io_DB_GIS_data_1.0_v2.zip"; echo
g "https://web.archive.org/cdx/search/cdx?url=rpif.asu.edu/downloads/*&output=txt&limit=50"; echo
echo "## PDS search API (Io GIS / Io DEM)"
for q in "Io%20GIS" "Io%20digital%20elevation" "Io%20topography"; do
  g "https://pds.nasa.gov/api/search/1/products?keywords=$q&limit=10&fields=title,lidvid" | head -c 3000; echo
done
echo "## USGS STAC collections mentioning Io"
g "https://stac.astrogeology.usgs.gov/api/collections" | python3 -c "import json,sys;d=json.load(sys.stdin);[print(c['id'],'|',c.get('title')) for c in d.get('collections',[]) if 'io' in (c['id']+' '+str(c.get('title'))).lower().split('_') or ' io ' in ' '+str(c.get('title')).lower()+' ']" 2>&1 | head -30
echo "## Gazetteer"
for t in "34_Dione:Evander" "36_Rhea:Tirawa" "33_Tethys:Odysseus" "32_Mimas:Herschel"; do
  tg=${t%%:*}; f=${t##*:}; echo "### $f"
  g "https://planetarynames.wr.usgs.gov/SearchResults?Target=$tg&Feature%20Name=$f" | sed 's/<[^>]*>/ /g' | tr -s ' \n' | grep -iE -A3 "$f" | head -20
done
} > $O/probe8.txt 2>&1
