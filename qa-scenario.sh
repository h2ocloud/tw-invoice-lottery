#!/bin/bash
# QA 情境注入：正常路徑進不去的分支（未開獎、離線、內建快照、我的發票、舊期別），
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
  verify)   # commit 前跑這個。**曾經把 many 情境的假號碼 commit 進 git**，
            # 之後每次 restore 都還原成被污染的版本，後面所有截圖都是錯的（QA.md §5）。
            # 所以每個注入點現在都帶 QA-TEMP 標記，這裡連工作目錄與 HEAD 一起檢查。
    ok=0
    if grep -rq "QA-TEMP" src 2>/dev/null; then echo "!! 工作目錄 src/ 有 QA-TEMP 殘留" >&2; ok=1; fi
    if git grep -q "QA-TEMP" HEAD -- src/ 2>/dev/null; then echo "!! HEAD 的 src/ 有 QA-TEMP 殘留（已被 commit 進去）" >&2; ok=1; fi
    [ "$ok" = 0 ] && echo "verify: src 乾淨"
    exit $ok ;;
  hits)     # 預先塞一份會中獎的發票清單
    restore
    perl -0pi -e "s/invoices = await readInvoices\(bridge\)/invoices = ['38548029','99999106','24121106','00000000','12345678'] \/\/ QA-TEMP/" src/main.ts ;;
  nohit)    # 預先塞一份全沒中的清單
    restore
    perl -0pi -e "s/invoices = await readInvoices\(bridge\)/invoices = ['11111111','22222222','12345678'] \/\/ QA-TEMP/" src/main.ts ;;
  addsixth) # 有增開六獎的舊期別（110年3-4月，11505 往回 31 期）
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 切到有增開六獎的舊期別
await setOffset(31)
EOF
    ;;
  oldterm)  # 往回兩期（11501），兌領期已過 → 驗證「已逾兌領期」
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 切到兌領期已過的舊期別
await setOffset(2)
EOF
    ;;
  pending)  # 把「現在」推到下一次開獎日，讓 11507 抓不到而退回 11505
    restore   # 換 cache key 就等於乾淨快取，不用去清 localStorage
    perl -0pi -e "s/latestDrawnTerm\(\)/latestDrawnTerm(new Date(2026, 8, 25))/g" src/main.ts
    perl -0pi -e "s/const res = await fetchDraw\(\)/const res = await fetchDraw(new Date(2026, 8, 25)) \/\/ QA-TEMP/" src/main.ts
    perl -0pi -e "s/^const DRAW_KEY = .*\$/const DRAW_KEY = 'eveninvoice.draws.QA-TEMP'/m" src/lottery.ts ;;
  offline)  # 網路斷（來源指到不存在的主機），但快取還在
    restore
    perl -0pi -e "s#const READER_URL = #\/\/ QA-TEMP\nconst READER_URL = #; s#https://r.jina.ai/#http://127.0.0.1:9/#" src/lottery.ts ;;
  seed)     # 網路斷 + 沒有快取 → 內建快照
    restore
    perl -0pi -e "s#const READER_URL = #\/\/ QA-TEMP\nconst READER_URL = #; s#https://r.jina.ai/#http://127.0.0.1:9/#" src/lottery.ts
    perl -0pi -e "s/^  const raw = await kvGet\(kv, DRAW_KEY\)/  const raw = '' \/\/ QA-TEMP/m" src/lottery.ts ;;
  nodata)   # 網路斷 + 沒快取 + 沒內建快照 → 錯誤畫面
    restore
    perl -0pi -e "s#const READER_URL = #\/\/ QA-TEMP\nconst READER_URL = #; s#https://r.jina.ai/#http://127.0.0.1:9/#" src/lottery.ts
    perl -0pi -e "s/^  const raw = await kvGet\(kv, DRAW_KEY\)/  const raw = '' \/\/ QA-TEMP/m" src/lottery.ts
    perl -0pi -e "s/SEED_DRAWS\.find\(d => d\.term === wanted\) \?\? SEED_DRAWS\[0\]/SEED_DRAWS.find(d => d.term === wanted \&\& false) \/\/ QA-TEMP/" src/lottery.ts ;;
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
  tails)    # ⭐ UIUX 核心驗證：末 3 碼集合的六種排法，同屏比較「一眼分不分得開」
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 末 3 碼分隔方案比較（106 / 333 / 937）
const T = ['106', '333', '937']
cards = [{ head: '', foot: '', lines: [
  T.map(n => n.split('').join(' ')).join(' '.repeat(8)),   // ① v0.1.0：每位加空白 + 8 格
  T.join(' '.repeat(4)),                                   // ② 緊排 + 4 格（20px）
  T.join(' '.repeat(8)),                                   // ③ 緊排 + 8 格（40px）
  T.join(' '.repeat(12)),                                  // ④ 緊排 + 12 格（60px）
  T.join('   ·   '),                                       // ⑤ 緊排 + 中點分隔
  T.map(n => n.split('').join(' ')).join(' '.repeat(4)),   // ⑥ 每位加空白 + 4 格
] }]
cardIndex = 0
renderBody()
EOF
    ;;
  many)     # 法規上限：頭獎 10 組 + 特獎 3 組 + 增開六獎 3 組（末 3 碼集合 13 個）
    restore   # 注入點放在 buildCards()：loadBase() 有快取命中的提前 return，改那裡會漏
    perl -0pi -e "s/^  const out: Card\[\] = \[\]\$/  draw.firstPrizes = ['24121106','28589937','83663333','11110001','22220002','33330003','44440004','55550005','66660006','77770007']\n  draw.spcPrizes = ['10138845','11112222','33334444']\n  draw.addSixth = ['185','079','442'] \/\/ QA-TEMP\n  const out: Card[] = []/m" src/main.ts ;;
  toomany)  # 超出法規上限的假資料（20 組頭獎 → 20 個末 3 碼），純粹驗證分頁不會靜默截斷
    restore
    perl -0pi -e "s/^  const out: Card\[\] = \[\]\$/  draw.firstPrizes = Array.from({length: 20}, (_, i) => String(11110000 + i * 111)) \/\/ QA-TEMP\n  const out: Card[] = []/m" src/main.ts ;;
  clearlist) # 清掉模擬器裡存的發票清單，回到「沒存過號碼」的乾淨起始狀態
    restore
    cat >> src/main.ts <<'EOF'

// [QA-TEMP] 清空已存的發票清單
el<HTMLButtonElement>('clear').click()
EOF
    ;;
  *) echo "usage: $0 {hits|nohit|addsixth|oldterm|pending|offline|seed|nodata|save|prevterm|fmt|tails|many|toomany|clearlist|restore|verify}"; exit 1 ;;
esac
echo "scenario: $1"
