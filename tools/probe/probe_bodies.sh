#!/usr/bin/env bash
# Research probe round 3 (GitHub runner). Output: worlds/_research/probe3-*.txt
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 90 --retry 2 -A 'Mozilla/5.0 (research probe)' "$@"; }
hrefs() { g "$1" | grep -oE 'href="[^"]+"' | sed 's/href=//;s/"//g' | grep -vE '\.css|nasa.gov/home|^#|javascript' | sort -u; }
{
for b in jupiter saturn uranus neptune; do echo "## fdp $b"; hrefs "https://fdp.astrogeology.usgs.gov/fdp/$b/" | grep -vE 'fdp/(jupiter|saturn|uranus|neptune)/?$' ; done
} > $O/probe3-fdp-links.txt 2>&1
{
echo "## STAC collections"
g "https://stac.astrogeology.usgs.gov/api/collections" > stac.json
python3 - <<'PY'
import json
try:
    c=json.load(open('stac.json'))
    for x in c.get('collections',[]): print(x['id'],'|',x.get('title'))
except Exception as e: print('ERR',e, open('stac.json').read()[:300])
PY
for s in enceladus-cassini-global-dem-200m-schenk enceladus-cassini-global-mosaic-100m-schenk enceladus_cassini_iss_gridded_radius_2_2km enceladus_cassini_iss_global_point_cloud io_voyager_galileo_ssi_global_mosaic_1km europa_voyager_galileo_ssi_global_mosaic_500m ganymede_voyager_galileo_ssi_global_mosaic_1km callisto_voyager_galileo_ssi_global_mosaic_1km vesta_dawn_fc_hamo_global_dtm_93m vesta_dawn_fc_hamo_global_mosaic_60m mimas_cassini_global_mosaic_77m tethys_cassini_global_mosaic_293m dione_cassini_voyager_global_mosaic_154m rhea_cassini_global_mosaic_417m iapetus_cassini_global_mosaic_783m phoebe_cassini_global_mosaic_165m triton_voyager_2_global_mosaic_600m miranda_voyager_2_global_mosaic_500m ariel_voyager_2_global_mosaic_600m titania_voyager_2_global_mosaic_1km oberon_voyager_2_global_mosaic_1km umbriel_voyager_2_global_mosaic_1km charon_new_horizons_lorri_mvic_global_dem_300m charon_new_horizons_lorri_mvic_global_mosaic_300m; do
  echo "## page $s"; g "https://astrogeology.usgs.gov/search/map/$s" | grep -oE '(https?:)?//[^" <]+\.(tif|TIF|cub|CUB|lbl|LBL|xml|img|IMG|zip)' | sort -u | head -20
done
} > $O/probe3-usgs.txt 2>&1
{
echo "## sbn pds4 cassini"; hrefs https://sbnarchive.psi.edu/pds4/cassini/
for b in $(g https://sbnarchive.psi.edu/pds4/cassini/ | grep -oE 'href="satellite[^"/]+/' | sed 's/href="//;s/"//' | sort -u); do
  echo "### $b"; for d in $(hrefs https://sbnarchive.psi.edu/pds4/cassini/$b | grep -E '^[a-z_]+/$'); do echo "  $d"; hrefs https://sbnarchive.psi.edu/pds4/cassini/$b$d | grep -vE '^\?|^/' | head -40 | sed 's/^/    /'; done
done
echo "## sbn pds3 cassini"; hrefs https://sbnarchive.psi.edu/pds3/cassini/ | head -80
echo "## sbn pds3 voyager"; hrefs https://sbnarchive.psi.edu/pds3/voyager/ | head -60
echo "## sbn pds3 galileo"; hrefs https://sbnarchive.psi.edu/pds3/galileo/ | head -60
echo "## sbn pds4 galileo"; hrefs https://sbnarchive.psi.edu/pds4/galileo/ | head -60
echo "## sbn pds4 voyager"; hrefs https://sbnarchive.psi.edu/pds4/voyager/ | head -60
} > $O/probe3-sbn.txt 2>&1
