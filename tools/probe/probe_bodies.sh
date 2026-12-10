#!/usr/bin/env bash
# Research probe round 6 (GitHub runner): follow the Io GIS Database paper's
# own download pointers (rpif.asu.edu, PDS) to see whether White et al.'s
# stereo DEM is openly downloadable. Output: _research/probe6-io.txt
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 120 --retry 2 "$@"; }
sudo apt-get install -y -qq poppler-utils >/dev/null 2>&1
{
echo "# probe6 $(date -u +%FT%TZ)"
g https://ntrs.nasa.gov/api/citations/20220001836/downloads/Williams_etal_2021_PSJ_IoDatabase.pdf -o psj.pdf
pdftotext psj.pdf psj.txt; echo "## paper lines 400-440, 600-660"; sed -n '400,440p;600,660p' psj.txt
for u in https://rpif.asu.edu/downloads/ https://rpif.asu.edu/downloads https://rpif.asu.edu/; do
  echo "## $u"; g "$u" | grep -oiE 'href="[^"]*"' | grep -iE 'io|gis|zip|dem|download' | head -40
done
echo "## PDS search hints"
g "https://pds-imaging.jpl.nasa.gov/search/?q=io%20dem" | grep -oiE 'href="[^"]*io[^"]*"' | head -20
g "https://planetarymaps.usgs.gov/mosaic/" | grep -oiE 'href="[^"]*(Io|io_)[^"]*"' | head -20
} > $O/probe6-io.txt 2>&1
