# EvenInvoice

對統一發票中獎號碼的 Even Realities G2 眼鏡 app。

眼睛盯在紙本發票上、手在翻，中獎號碼掛在視野裡。**G2 沒有相機，本來就掃不了條碼**——
這支 app 從頭到尾就是「把號碼放在你看得到的地方」，不是缺了掃描功能的對獎 app。

**第一屏就是「末 3 碼是這幾個就中 200 元」的完整集合。** 真實動線是先掃末 3 碼
（六獎中獎組數 27,000 組，特別獎只有 1 組），不是從特別獎一路往下看。完整 8 碼在第二層。

- **眼鏡**：tap 換下一張卡、**上滑看上一期**、**下滑回最新一期**、double-tap 離開。不自動輪播。
  底線常駐兌領期限與剩餘天數。
- **手機**：往回翻更舊的期別、重新抓取、貼上自己的發票號碼做比對（存在本機，不上傳）。

| | |
|---|---|
| package id | `com.howard.invoicedraw` |
| 版本 | 0.2.0 |
| dev server | port **5175** |
| 資料源 | 財政部稅務入口網公告頁（經 r.jina.ai 取得 CORS），免金鑰 |

## 文件

| 檔案 | 內容 |
|---|---|
| [`docs/SA.md`](docs/SA.md) | 真實動線、**資料源調研**（為什麼官方 API 走不通）、開獎規則、**兌領期與兩期重疊窗**、不做清單、風險 |
| [`docs/SD.md`](docs/SD.md) | 架構、資料流、狀態機、容器座標、快取策略、錯誤處理 |
| [`docs/UIUX.md`](docs/UIUX.md) | **資訊層級（為什麼末 3 碼是第一屏）**、市面產品調研、版面稿、**末 3 碼可讀性驗證** |
| [`docs/QA.md`](docs/QA.md) | 測試案例表、截圖、缺陷紀錄、**誠實列出沒驗到的部分** |

## 開發

```bash
npm install
npx vite                                                    # dev server :5175
npx evenhub-simulator http://localhost:5175 --automation-port 9802
npx tsc --noEmit                                            # 型別檢查
node logic_test.mjs                                         # 邏輯自測（120 assertions）
npm run build && npx evenhub pack app.json dist -o EvenInvoice.ehpk
```

QA 輔助腳本：`qa-restart.sh`（重開模擬器）、`shoot.sh`（送手勢 + 截圖）、
`qa-scenario.sh`（注入未開獎／離線／法規上限等難以自然觸發的情境，**跑完務必 `restore`**）。

⚠️ **commit 前一定要跑 `./qa-scenario.sh verify`**：情境注入曾經被 commit 進 git，
之後每次 `restore` 都還原成被污染的版本，後面所有截圖都是錯的（`docs/QA.md` D-13）。

## 換資料源

`src/lottery.ts` 的 `SOURCE_URL` 預設空字串，走公開來源即可運作。
想改自架端點（例如 ToolHub tool-api）時填入 URL，`{term}` 會被替換成期別代碼，
端點必須回 `{ superPrize, spcPrizes[], firstPrizes[], addSixth[], claimPeriod }` 且**帶 CORS 標頭**。
細節與其他選項見 `docs/SA.md` §3.6。

## 更新內建快照

`src/seed.ts` 是完全沒網路時的最後一道防線。新版打包前建議把最上面那一筆換成最新一期
（真實資料，來源 `https://www.etax.nat.gov.tw/etw-main/ETW183W2_{期別}/`）。
