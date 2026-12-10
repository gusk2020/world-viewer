#!/usr/bin/env bash
# Research probe (run on a GitHub runner; the sandbox cannot reach these hosts).
# Lists what each data host actually serves. Output: worlds/_research/probe2-*.txt
set -u
O=anti-kytera/viewer/worlds/_research
mkdir -p $O
g() { curl -sSL -m 60 --retry 2 -A 'Mozilla/5.0 (research probe)' "$@"; }
{
echo "# probe2 $(date -u +%FT%TZ)"
for d in CASSINI/kernels/dsk generic_kernels/dsk generic_kernels/dsk/satellites generic_kernels/dsk/asteroids generic_kernels/dsk/comets DAWN/kernels/dsk JUNO/kernels/dsk GLL/kernels/dsk NEWHORIZONS/kernels/dsk VOYAGER/kernels/dsk ROSETTA/kernels/dsk HAYABUSA2/kernels/dsk ORX/kernels/dsk MEX/kernels/dsk; do
  echo "## NAIF $d"; g "https://naif.jpl.nasa.gov/pub/naif/$d/" | grep -oE 'href="[^"?]+"' | sed 's/href=//' | head -200
done
for d in CASSINI/kernels/dsk; do g "https://naif.jpl.nasa.gov/pub/naif/$d/aareadme.txt" | head -150; done
} > $O/probe2-naif.txt 2>&1
{
echo "# probe2 ckan $(date -u +%FT%TZ)"
for q in dem dtm topography shape radius elevation; do
  g "https://astrogeology.usgs.gov/ckan/api/3/action/package_search?q=$q&rows=1000" > ck_$q.json
done
python3 - <<'PY'
import json,glob
seen={}
for f in glob.glob('ck_*.json'):
    try: r=json.load(open(f))['result']['results']
    except Exception as e: print('ERR',f,e); continue
    for p in r:
        seen[p['name']]=p
targets='io europa ganymede callisto amalthea enceladus mimas tethys dione rhea iapetus hyperion phoebe janus epimetheus miranda ariel umbriel titania oberon triton proteus nereid charon eris haumea makemake arrokoth vesta eros itokawa ryugu bennu phobos deimos lutetia psyche gaspra ida mathilde steins'.split()
for n,p in sorted(seen.items()):
    if any(t in n for t in targets):
        print('##',n,'|',p.get('title'))
        for r in p.get('resources',[]):
            print('  ',r.get('url'))
print('total',len(seen))
PY
} > $O/probe2-ckan.txt 2>&1
{
for b in jupiter saturn uranus neptune; do echo "## fdp $b"; g "https://fdp.astrogeology.usgs.gov/fdp/$b/" | sed 's/<[^>]*>/ /g' | tr -s ' \n' | grep -iE 'dem|topograph|elevation|shape|radius|stereo' | head -80; echo; g "https://fdp.astrogeology.usgs.gov/fdp/$b/" | grep -oE 'href="[^"]+\.(cub|tif|img|lbl|IMG|LBL|zip)"' | head -60; done
echo "## wiley SI"; g "https://agupubs.onlinelibrary.wiley.com/doi/full/10.1002/2013JE004591" | grep -oiE 'downloadSupplement[^"]+' | head
} > $O/probe2-fdp.txt 2>&1
