#!/usr/bin/env bash
# Research probe 9 (GitHub runner): Io and other-moon topography routes,
# gazetteer coordinates, Charon photo/DEM alignment. Output: _research/probe9*.txt
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 180 --retry 2 -A "Mozilla/5.0 (research probe; world-viewer)" "$@"; }
links() { grep -oiE 'href="[^"]+"' | sed 's/href="//;s/"$//' ; }
{
echo "# probe9 $(date -u +%FT%TZ)"
for p in jupiter saturn uranus neptune; do
  echo "## FDP $p: rows with topography/DEM/elevation"
  g "https://fdp.astrogeology.usgs.gov/fdp/$p/" > fdp-$p.html
  python3 - fdp-$p.html <<'PY'
import re,sys,html
t=open(sys.argv[1],errors='ignore').read()
for row in re.findall(r'<tr.*?</tr>',t,re.S):
    txt=html.unescape(re.sub(r'<[^>]+>',' | ',row)); txt=re.sub(r'(\s*\|\s*)+',' | ',txt)
    if re.search(r'topograph|DEM|DTM|elevation|shape',txt,re.I):
        print(txt.strip()[:400]); print('   links:',' '.join(re.findall(r'href="([^"]+)"',row))[:600])
PY
done
echo "## Dryad b8gtht7k6"
g "https://datadryad.org/api/v2/datasets/doi%3A10.5061%2Fdryad.b8gtht7k6" | head -c 3000; echo
g "https://datadryad.org/api/v2/datasets/doi%3A10.5061%2Fdryad.b8gtht7k6/versions" | head -c 2000; echo
echo "## Dryad search Io topography"
g "https://datadryad.org/api/v2/search?q=Io%20topography%20Jupiter&per_page=10" | python3 -c "import json,sys;d=json.load(sys.stdin);[print(x.get('identifier'),'|',x.get('title')) for x in d.get('_embedded',{}).get('stash:datasets',[])]" 2>&1
echo "## Zenodo search"
for q in "Io%20digital%20elevation%20model" "Io%20topography%20stereo" "Ganymede%20digital%20terrain" "Callisto%20topography" "Triton%20topography" "Europa%20global%20shape" "Iapetus%20shape%20model" "Miranda%20topography" "Ariel%20topography"; do
  echo "### $q"; g "https://zenodo.org/api/records?q=$q&size=8" | python3 -c "import json,sys;d=json.load(sys.stdin);[print(h['doi'] if 'doi' in h else h['id'],'|',h['metadata']['title'][:150]) for h in d['hits']['hits']]" 2>&1 | head -8
done
echo "## STAC collections (all)"
g "https://stac.astrogeology.usgs.gov/api/collections" | python3 -c "import json,sys;d=json.load(sys.stdin);[print(c['id'],'|',c.get('title')) for c in d.get('collections',[])]" 2>&1
echo "## ESA PSA DLR Ganymede listing"
g "https://archives.esac.esa.int/psa/ftp/Guest-Storage-Facility/DLR_Ganymede_Voyager-Galileo_V1.0/" | links | head -60
g -o pug.pdf "https://archives.esac.esa.int/psa/ftp/Guest-Storage-Facility/DLR_Ganymede_Voyager-Galileo_V1.0/PUG-DLR-Ganymede.pdf" && pdftotext pug.pdf - | grep -iE -B2 -A4 "stereo|anaglyph|elevation|DTM|DEM|height" | head -80
echo "## SBN Cassini page: Iapetus / shape"
g "https://sbn.psi.edu/pds/archive/cassini.html" | sed 's/<[^>]*>/ /g' | tr -s ' ' | grep -iE "iapetus|shape" | head -30
g "https://sbnarchive.psi.edu/pds4/cassini/" | links | grep -i -E "satellite|shape" | head -40
echo "## Mendeley Europa DTMs"
g "https://data.mendeley.com/public-api/datasets/fdzhc3wywr/files?folder_id=root&version=1" | head -c 3000; echo
echo "## AWS opendata Europa DTMs"
g "https://registry.opendata.aws/nasa-usgs-europa-dtms/" | sed 's/<[^>]*>/ /g' | tr -s ' \n' | grep -iE "s3|arn|bucket|resource" | head -20
echo "## MDPI Triton data availability"
g "https://www.mdpi.com/2072-4292/13/17/3476/htm" | sed 's/<[^>]*>/ /g' | tr -s ' \n' | grep -iE -A3 "data availability|available at|PDS|archive" | head -30
echo "## PDS img annex listing"
g "https://pds-imaging.jpl.nasa.gov/data/" | links | head -80
g "https://planetarydata.jpl.nasa.gov/img/data/" | links | grep -i -E "annex|io|europa|ganymede|callisto|triton|schenk|topo" | head -40
} > $O/probe9.txt 2>&1

{
echo "# gazetteer $(date -u +%FT%TZ)"
g "https://planetarynames.wr.usgs.gov/GIS_Downloads" | links | grep -iE "zip|kml|csv|shp" | head -80
for T in DIONE RHEA CHARON TETHYS MIMAS; do
  for url in "https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/${T}_nomenclature_center_pts.zip" "https://planetarynames.wr.usgs.gov/shapefiles/${T}_nomenclature_center_pts.zip"; do
    if g -o $T.zip -w "%{http_code}" "$url" | grep -q 200 && unzip -o -q $T.zip -d $T; then
      echo "## $T from $url"; f=$(ls $T/*.dbf | head -1)
      python3 - "$f" <<'PY'
import sys,struct
f=open(sys.argv[1],'rb'); h=f.read(32); n,hl,rl=struct.unpack('<IHH',h[4:12])
fields=[]
while True:
    d=f.read(32)
    if d[0]==0x0d: break
    fields.append((d[:11].split(b'\0')[0].decode(),d[16]))
f.seek(hl)
names=[x[0] for x in fields]; print('fields',names)
for i in range(n):
    r=f.read(rl)[1:]; o=0; rec={}
    for nm,ln in fields: rec[nm]=r[o:o+ln].decode('latin1').strip(); o+=ln
    keys=[k for k in names if k.lower() in ('name','clean_name','center_lat','center_lon','diameter','type','feature_ty','coord_sys','approval')]
    print(' | '.join(rec[k] for k in keys))
PY
      break
    fi
  done
done
} > $O/probe9-gazetteer.txt 2>&1
python3 tools/probe/charon_align.py > $O/probe9-charon.txt 2>&1
exit 0
