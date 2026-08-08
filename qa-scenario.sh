#!/bin/bash
# QA 情境注入：正常路徑進不去的分支（未開獎、離線、內建快照、我的發票），
# 用暫時改碼模擬，跑完一定 restore。所有情境與截圖對應寫在 docs/QA.md。
set -e
cd "$(dirname "$0")"
# 還原一律走 git，不用自己維護備份目錄——開發期間用過備份目錄，備份本身被注入污染過一次，
# 害後續截圖全部拍到錯的畫面才發現。git 是唯一可信的乾淨版本。
restore() {
  git checkout -- src/
  if grep -rq "QA-TEMP" src 2>/dev/null; then echo "!! src 仍有 QA-TEMP 殘留" >&2; exit 1; fi
}

# 情境注入前先擋下未提交的正常改動，免得 restore 把還沒存檔的工作洗掉
if [ "$1" != "restore" ] && ! git diff --quiet -- src/ 2>/dev/null; then
  if grep -rq "QA-TEMP" src 2>/dev/null || [ -n "$QA_FORCE" ]; then
    : # 只是上一個情境的殘留，蓋掉沒關係
  else
    echo "!! src/ 有未提交的改動，restore 會洗掉。先 commit，或設 QA_FORCE=1 硬跑。" >&2
    exit 1
  fi
fi
case "$1" in
  restore) restore ;;
  hits)     # 預先塞一份會中獎的發票清單
    restore
    perl -0pi -e "s/invoices = await readInvoices\(bridge\)/invoices = ['38548029','99999106','24121106','00000000','12345678']/" src/main.ts ;;
  nohit)    # 預先塞一份全沒中的清單
    restore
    perl -0pi -e "s/invoices = await readInvoices\(bridge\)/invoices = ['11111111','22222222','12345678']/" src/main.ts ;;
  addsixth) # 有增開六獎的舊期別（110年3-4月）
    restore
    perl -0pi -e "s/let viewTerm: string \| null = null/let viewTerm: string | null = '11003'/" src/main.ts ;;
  pending)  # 把「現在」推到下一次開獎日，讓 11507 抓不到而退回 11505
    restore
    perl -0pi -e "s/const res = await fetchDraw\(\)/const res = await fetchDraw(new Date(2026, 8, 25))/" src/main.ts
    perl -0pi -e "s/const wanted = viewTerm \?\? latestDrawnTerm\(\)/const wanted = viewTerm ?? latestDrawnTerm(new Date(2026, 8, 25))/" src/main.ts
    perl -0pi -e "s/^const cached = /localStorage.clear()\nconst cached = /m" src/lottery.ts ;;
  offline)  # 網路斷（來源指到不存在的主機），但快取還在
    restore
    perl -0pi -e "s#https://r.jina.ai/#http://127.0.0.1:9/#" src/lottery.ts ;;
  seed)     # 網路斷 + 沒有快取 → 內建快照
    restore
    perl -0pi -e "s#https://r.jina.ai/#http://127.0.0.1:9/#" src/lottery.ts
    perl -0pi -e "s/^  const raw = await kvGet\(kv, DRAW_KEY\)/  const raw = ''/m" src/lottery.ts ;;
  nodata)   # 網路斷 + 沒快取 + 沒內建快照 → 錯誤畫面
    restore
    perl -0pi -e "s#https://r.jina.ai/#http://127.0.0.1:9/#" src/lottery.ts
    perl -0pi -e "s/^  const raw = await kvGet\(kv, DRAW_KEY\)/  const raw = ''/m" src/lottery.ts
    perl -0pi -e "s/SEED_DRAWS\.find\(d => d\.term === wanted\) \?\? SEED_DRAWS\[0\]/SEED_DRAWS.find(d => d.term === wanted \&\& false)/" src/lottery.ts ;;
  save)     # 手機那頁「存檔並比對」：自動化 API 只能送眼鏡手勢，所以直接觸發 click 驗證接線
    restore    # 注意不能用 setTimeout——模擬器會把計時器排隊節流，不會照時間觸發
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 驗證手機頁「存檔並比對」按鈕接線
listEl.value = 'AB-38548029\nCD-99999106\n11111111'
el<HTMLButtonElement>('save').click()
EOF
    ;;
  prevterm) # 手機那頁「◀ 上期」：驗證換期別 + 重新抓取的接線
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 驗證手機頁「◀ 上期」按鈕接線
el<HTMLButtonElement>('prev').click()
EOF
    ;;
  fmt)      # UIUX：8 位數號碼各種分組方案，同屏渲染做視覺比較
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 號碼分組方案比較
cards = [{ head: '', foot: '', lines: [
  '38548029', '3854   8029', '38548   029',
  '3 8 5 4 8 0 2 9', '3 8 5 4 8   0 2 9', '385 480 29',
] }]
cardIndex = 0
renderBody()
EOF
    ;;
  many)     # 法規上限：頭獎 10 組 + 特獎 3 組，驗證分卡不會靜默截斷號碼
    restore   # 注入點放在 buildCards()：load() 有快取命中的提前 return，改那裡會漏
    perl -0pi -e "s/^  const out: Card\[\] = \[\]\$/  draw.firstPrizes = ['24121106','28589937','83663333','11110001','22220002','33330003','44440004','55550005','66660006','77770007']\n  draw.spcPrizes = ['10138845','11112222','33334444']\n  const out: Card[] = []/m" src/main.ts ;;
  clearlist) # 清掉模擬器裡存的發票清單，回到「沒存過號碼」的乾淨起始狀態
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 清空已存的發票清單
el<HTMLButtonElement>('clear').click()
EOF
    ;;
  *) echo "usage: $0 {hits|nohit|addsixth|pending|offline|seed|nodata|save|prevterm|fmt|many|clearlist|restore}"; exit 1 ;;
esac
echo "scenario: $1"
