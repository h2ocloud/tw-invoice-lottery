#!/bin/bash
# QA 用：把模擬器整個關掉再開，避開「HMR 不會拆掉已建立的容器」那個坑。
# 只殺自己那一台：同時有別的專案在跑模擬器，pkill -f evenhub-simulator 會把別人的一起殺掉。
#   ./qa-restart.sh [zh|en]   ← 語言用 URL query 指定（模擬器一台只能載一個網址，
#                                英文版截圖就是整台重開成 ?lang=en）
pkill -f "automation-port 9802" 2>/dev/null || true
sleep 2
cd "$(dirname "$0")"
URL="http://localhost:5175/${1:+?lang=$1}"
nohup npx evenhub-simulator "$URL" --automation-port 9802 > /tmp/eveninv_sim.log 2>&1 &
for i in $(seq 1 40); do
  sleep 1
  curl -sS -m 3 -o /dev/null http://127.0.0.1:9802/api/ping 2>/dev/null && break
done
sleep 8
echo "simulator ready"
