#!/usr/bin/env bash
# Fetches the whole of Samarkand from OpenStreetMap (Overpass API) in four quarters, so that no
# single answer is too large. Output: assets-src/city/samarkand_<n>.osm.json (not shipped;
# tools/city/build-city.mjs turns them into public/city/samarkand.json).
# Map data (c) OpenStreetMap contributors, ODbL.
# usage: bash tools/city/fetch-city.sh
set -u
cd "$(dirname "$0")/../../assets-src/city" || exit 1
S=39.600; M=39.660; N=39.720
W=66.880; C=66.970; E=67.060
n=0
for box in "$S,$W,$M,$C" "$S,$C,$M,$E" "$M,$W,$N,$C" "$M,$C,$N,$E"; do
  n=$((n + 1))
  out="samarkand_$n.osm.json"
  if [ -s "$out" ] && grep -q '"elements"' "$out" && tail -c 20 "$out" | grep -q '}'; then
    echo "$out: already here"
    continue
  fi
  q="[out:json][timeout:170][maxsize:805306368];
(way[\"building\"]($box);way[\"building:part\"]($box);way[\"highway\"]($box);way[\"landuse\"]($box);way[\"leisure\"]($box);way[\"natural\"]($box);way[\"waterway\"]($box);way[\"amenity\"=\"parking\"]($box);way[\"barrier\"~\"^(wall|city_wall|retaining_wall)$\"]($box);way[\"place\"=\"square\"]($box););
out tags geom qt;
(relation[\"building\"]($box);relation[\"building:part\"]($box);relation[\"landuse\"]($box);relation[\"leisure\"]($box);relation[\"natural\"=\"water\"]($box););
out body geom qt;
(node[\"natural\"=\"tree\"]($box);node[\"highway\"=\"crossing\"]($box););
out body qt;"
  for try in 1 2 3; do
    code=$(curl -s --max-time 900 -A "car-show-build/1.0" -o "$out" -w "%{http_code}" --data-urlencode "data=$q" https://overpass-api.de/api/interpreter)
    size=$(wc -c < "$out")
    echo "$out: http $code, $size bytes (try $try)"
    if [ "$code" = "200" ] && grep -q '"elements"' "$out" && ! grep -q 'runtime error' "$out"; then break; fi
    sleep 20
  done
done
ls -la samarkand_*.osm.json | awk '{print $5, $9}'
