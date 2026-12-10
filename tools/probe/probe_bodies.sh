#!/usr/bin/env bash
# Research probe round 7 (GitHub runner): rpif.asu.edu serves an incomplete
# certificate chain (no intermediate). Complete it the standard way -- fetch
# the issuer named in the leaf's Authority Information Access field -- and
# keep full verification on. Then list the Io GIS Database zip named in
# Williams et al. 2021 and inspect any DEM in it. Output: _research/probe7-io.txt
set -u
O=$PWD/anti-kytera/viewer/worlds/_research
sudo apt-get install -y -qq gdal-bin unzip >/dev/null 2>&1
W=$(mktemp -d); cd $W
{
echo "# probe7 $(date -u +%FT%TZ)"
openssl s_client -connect rpif.asu.edu:443 -servername rpif.asu.edu -showcerts </dev/null 2>/dev/null \
  | awk '/BEGIN CERT/{p=1} p{print} /END CERT/{exit}' > leaf.pem
openssl x509 -in leaf.pem -noout -subject -issuer -enddate
AIA=$(openssl x509 -in leaf.pem -noout -text | grep -oE 'CA Issuers - URI:[^ ]+' | sed 's/.*URI://' | head -1)
echo "AIA issuer: $AIA"
curl -sSL -m 60 "$AIA" -o inter.der
openssl x509 -inform DER -in inter.der -out inter.pem 2>/dev/null || cp inter.der inter.pem
openssl x509 -in inter.pem -noout -subject -issuer
cat /etc/ssl/certs/ca-certificates.crt inter.pem > bundle.pem
Z=https://rpif.asu.edu/downloads/PDART_Io_DB_GIS_data_1.0_v2.zip
echo "## HEAD $Z"; curl -sSI --cacert bundle.pem -m 60 "$Z"
curl -sSL --cacert bundle.pem -m 3000 --retry 3 "$Z" -o io.zip; ls -l io.zip
echo "## zip listing"; unzip -l io.zip | head -300
echo "## DEM-like members"
unzip -l io.zip | grep -iE 'dem|topo|elev|stereo|white|\.cub|\.tif|\.img' | head -60
mkdir x; unzip -q io.zip -d x 2>/dev/null
for f in $(find x -type f | grep -iE 'dem|topo|elev|white' | grep -iE '\.(tif|cub|img|lbl|adf)$|hdr.adf' | head -8); do
  echo "## gdalinfo $f"; gdalinfo -stats "$f" 2>&1 | head -60
done
find x -iname '*dem*' -o -iname '*topo*' | head -40
find x -iname '*read*' -o -iname '*.txt' -o -iname '*.xml' | head -20
} > $O/probe7-io.txt 2>&1
