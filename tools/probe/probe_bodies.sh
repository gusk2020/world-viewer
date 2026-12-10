#!/usr/bin/env bash
# Research probe round 4 (GitHub runner). Output: worlds/_research/probe4-*.txt
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 120 --retry 2 -A 'Mozilla/5.0 (X11; Linux x86_64) research probe' "$@"; }
hrefs() { g "$1" | grep -oE 'href="[^"]+"' | sed 's/href=//;s/"//g' | grep -vE '^\?|^/pds|nasa.gov/home' | sort -u; }
{
echo "## fdp jupiter around Cube"; g https://fdp.astrogeology.usgs.gov/fdp/jupiter/ | grep -n -i -B3 -A3 'cube' | head -60
echo "## wiley suppl"; g -D - "https://agupubs.onlinelibrary.wiley.com/doi/suppl/10.1002/2013JE004591" -o w1.html | head -5; grep -oiE '[^"]*sup-[^"]*' w1.html | sort -u | head; wc -c w1.html
g "https://agupubs.onlinelibrary.wiley.com/doi/full/10.1002/2013JE004591" -o w2.html; wc -c w2.html; grep -oiE '[^"]*(sup-|downloadSupplement)[^"]*' w2.html | sort -u | head
g "https://api.crossref.org/works/10.1002/2013JE004591" | python3 -c "import json,sys; m=json.load(sys.stdin)['message']; print(m.get('license')); print([l.get('URL') for l in m.get('link',[])])"
g "https://api.unpaywall.org/v2/10.1002/2013JE004591?email=probe@example.org" | head -c 1500; echo
} > $O/probe4-io.txt 2>&1
{
for b in dione tethys; do echo "## $b global"; hrefs https://sbnarchive.psi.edu/pds4/cassini/satellite-$b.cassini.shape-models-maps/data/global/; done
echo "## saturn_satellite_shape_models_V1_0"; hrefs https://sbnarchive.psi.edu/pds4/cassini/saturn_satellite_shape_models_V1_0/
for d in $(hrefs https://sbnarchive.psi.edu/pds4/cassini/saturn_satellite_shape_models_V1_0/ | grep -E '^[a-z_]+/$'); do echo "### $d"; hrefs https://sbnarchive.psi.edu/pds4/cassini/saturn_satellite_shape_models_V1_0/$d | head -60; done
echo "## mimas bundle desc"; g https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/document/bundle_description.txt | head -120
echo "## rhea bundle desc"; g https://sbnarchive.psi.edu/pds4/cassini/satellite-rhea.cassini.shape-models-maps/document/bundle_description.txt | head -80
echo "## mimas radius_g xml"; g https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/data/mimas_radius_g.xml | head -200
echo "## mimas numimg xml"; g https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/data/mimas_numimg_c.xml | grep -iE 'description|unit|scal|offset|elements|data_type' | head -30
echo "## sbn pds4 root"; hrefs https://sbnarchive.psi.edu/pds4/ | head -80
} > $O/probe4-sbn.txt 2>&1
{
sudo apt-get install -y -qq gdal-bin >/dev/null 2>&1
for u in https://asc-astropedia.s3.us-west-2.amazonaws.com/Enceladus/Cassini/Enceladus_Cassini_DEM_global_200m_schenk2024.tif https://asc-astropedia.s3.us-west-2.amazonaws.com/Enceladus/Cassini/Enceladus_Cassini_mosaic_global_100m_schenk2024.tif https://planetarymaps.usgs.gov/mosaic/Vesta_Dawn_HAMO_DTM_DLR_Global_48ppd.tif https://planetarymaps.usgs.gov/mosaic/Vesta_Dawn_FC_HAMO_Mosaic_Global_74ppd.tif https://planetarymaps.usgs.gov/mosaic/Charon_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif https://planetarymaps.usgs.gov/mosaic/Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif https://planetarymaps.usgs.gov/mosaic/Io_GalileoSSI-Voyager_Global_Mosaic_1km.tif https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/data/mimas_radius_g.tif https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/data/mimas_albedo_g.tif https://sbnarchive.psi.edu/pds4/cassini/satellite-mimas.cassini.shape-models-maps/data/mimas_numimg_c.cub https://sbnarchive.psi.edu/pds4/cassini/satellite-phoebe.cassini.shape-models-maps_V1_0/data/phoebe_radius_g.tif; do
  echo "## $u"; curl -sIL -m 60 "$u" | grep -iE '^HTTP|content-length' | tail -2
  gdalinfo -stats "/vsicurl/$u" 2>&1 | grep -vE '^\s+[0-9.-]+,' | head -45
done
g https://astrogeology.usgs.gov/ckan/dataset/811a9e97-16f8-460d-b3aa-a8125ea3a2a5/resource/d4d48dee-9bc0-417b-bd6c-d206582a4089/download/enceladus_cassini_dem_global_200m_schenk2024.lbl | head -120
g https://astrogeology.usgs.gov/ckan/dataset/5f8e2dae-368e-4b47-8252-3c4bb2d99af5/resource/05d69016-1d7f-4b7e-8a83-7870c6d6ad35/download/vesta_dawn_hamo_dtm_dlr_global_48ppd.lbl | head -120
} > $O/probe4-gdal.txt 2>&1
