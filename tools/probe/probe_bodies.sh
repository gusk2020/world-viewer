#!/usr/bin/env bash
# Research probe round 5 (GitHub runner): is Io's stereo DEM (White et al.
# 2014, ~75 % of the globe) published anywhere openly? Reads the open Io GIS
# Database paper (Williams et al. 2021, PSJ) and the USGS mosaic directory.
# Output: _research/probe5-io.txt
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 120 --retry 2 "$@"; }
sudo apt-get install -y -qq poppler-utils >/dev/null 2>&1
{
echo "# probe5 $(date -u +%FT%TZ)"
for u in https://ntrs.nasa.gov/api/citations/20220001836/downloads/Williams_etal_2021_PSJ_IoDatabase.pdf https://iopscience.iop.org/article/10.3847/PSJ/ac097f/pdf; do
  echo "## $u"; g "$u" -o psj.pdf; file psj.pdf
  if pdftotext psj.pdf psj.txt 2>/dev/null; then
    grep -n -iE 'http|doi\.org|download|DEM|topograph|stereo|White et al|licen|public domain' psj.txt | head -80; break
  fi
done
echo "## USGS mosaic directory entries naming Io"
g "https://planetarymaps.usgs.gov/mosaic/" | grep -oiE 'href="[^"]*io[^"]*"' | head -40
} > $O/probe5-io.txt 2>&1
