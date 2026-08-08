#!/bin/bash
# QA 截圖工具：對模擬器送動作、抓眼鏡畫面。用法 ./shoot.sh <輸出檔名> [click|double_click|up|down ...]
set -e
API=http://127.0.0.1:9802/api
OUT="shots/$1"; shift
for act in "$@"; do
  curl -sS -m 10 -X POST "$API/input" -H 'Content-Type: application/json' -d "{\"action\":\"$act\"}" > /dev/null
  sleep 0.7
done
sleep 0.5
curl -sS -m 20 "$API/screenshot/glasses" -o "$OUT"
echo "$OUT  $(wc -c < "$OUT") bytes"
