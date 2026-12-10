#!/usr/bin/env bash
# Research probe 12 (GitHub runner): the Dryad file API needs a token, so use
# the public per-file stream and the public dataset zip (CC0 deposit).
set -u
O=anti-kytera/viewer/worlds/_research
g() { curl -sSL -m 600 --retry 2 -A "Mozilla/5.0 (research probe; world-viewer)" "$@"; }
mkdir -p $O/io-shape; rm -f $O/io-shape/*
{
echo "# probe12 $(date -u +%FT%TZ)"
g "https://datadryad.org/api/v2/versions/287665/files" > files.json
python3 -c "
import json
for f in json.load(open('files.json'))['_embedded']['stash:files']:
    print(f['path'], f['size'], f['_links']['self']['href'].rstrip('/').split('/')[-1])
" | while read p s id; do
  for u in "https://datadryad.org/stash/downloads/file_stream/$id" "https://datadryad.org/api/v2/files/$id/download"; do
    g -o "$O/io-shape/$p" "$u"; n=$(stat -c%s "$O/io-shape/$p")
    echo "## $p expected $s got $n from $u"; [ "$n" = "$s" ] && break
  done
done
if [ "$(ls -A $O/io-shape | wc -l)" -lt 3 ] || grep -q Unauthorized $O/io-shape/README.md 2>/dev/null; then
  g -o ds.zip "https://datadryad.org/api/v2/datasets/doi%3A10.5061%2Fdryad.b8gtht7k6/download"; file ds.zip; unzip -o ds.zip -d $O/io-shape && ls -la $O/io-shape
fi
} > $O/probe12.txt 2>&1
exit 0
