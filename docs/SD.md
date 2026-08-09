# SD — 系統設計

EvenInvoice / Even Realities G2 · v0.4.0 · 2026-08-09

---

## 1. 架構

```
┌──────────────────────── 手機 Even app（WebView）─────────────────────────┐
│                                                                          │
│   index.html ── companion 頁（等寬終端風）                                 │
│      ├─ 鏡射眼鏡當下那張卡 + 兌領期限                                      │
│      ├─ 期別前後翻（不受 MAX_BACK 限制）/ 重新抓取                          │
│      └─ 我的發票號碼 textarea → 存檔並比對                                  │
│                                                                          │
│   src/main.ts ── 控制層                                                   │
│      ├─ 容器建立（createStartUpPageContainer）                             │
│      ├─ 事件處理（tap / 上下滑 / double-tap / 前景進出）                     │
│      ├─ 卡片組裝 buildCards()                                             │
│      ├─ 排版工具 center / vcenter / clampLines / threeUp                  │
│      └─ 送畫面佇列 push()（去重 + 序列化）                                  │
│           │                     │                    │                   │
│   src/lottery.ts       src/prize.ts      src/layout.ts    src/status.ts   │
│   期別推算 / 兌領期      對獎規則           ⭐號碼表排版      時間字串       │
│   抓取 / 解析 / 多期快取  號碼 5+3 格式      欄寬/並排/分列                  │
│      │                    └──────────┬─────────┘                          │
│      │                               ▼                                   │
│      │                        src/i18n.ts  ⭐zh/en 字串表 + t()            │
│      └─ src/seed.ts  內建快照（真實資料）                                   │
│                                                                          │
└──────────────────┬────────────────────────────────┬──────────────────────┘
                   │ SDK bridge (protobuf)          │ fetch
                   ▼                                ▼
        ┌──────────────────────┐        ┌───────────────────────────────┐
        │  G2 眼鏡 576×288     │        │ r.jina.ai                     │
        │  4-bit 灰階 · 綠色    │        │   └→ etax.nat.gov.tw 公告頁    │
        │  3 個文字容器         │        │                               │
        └──────────────────────┘        └───────────────────────────────┘
```

### 模組職責

| 檔案 | 職責 | 不負責 |
|---|---|---|
| `main.ts` | 容器、事件、卡片組裝、排版、companion UI | 不知道獎項規則、不知道資料怎麼來 |
| `lottery.ts` | 期別數學、**兌領期計算**、三層抓取、HTML 解析、**多期 KV 快取** | 不做對獎、不碰畫面 |
| `prize.ts` | 對獎規則（含 `Tier.exact`＝要不要 8 碼全同）、清單解析、**號碼格式（空白只給末 3 碼能單獨比對的獎項）** | 不做網路、不碰畫面 |
| `layout.ts` | **⭐ 號碼表排版**：獎項欄寬、一列排幾組、分列與範圍標記 | 不知道獎項規則，只知道「名稱／獎金／號碼」三欄 |
| `seed.ts` | 內建真實快照 | 純資料 |
| `status.ts` | 時間字串（v0.2.0 移除天氣，見 UIUX.md §2） | — |
| `i18n.ts` | **⭐ zh/en 字串表、`t()` 佔位符、語言偵測與偏好解析**（v0.5.0） | 不碰 KV（偏好的讀寫在 `lottery.ts`，那裡才有 KV helper）、不碰畫面 |

`prize.ts` / `lottery.ts` / `layout.ts` / `i18n.ts` 都不碰 DOM／SDK，所以 `logic_test.mjs` 可以在 node 直接測。

> `i18n.ts` **零相依**是刻意的。`lottery.ts` 要 `t()` 取期別格式，`i18n.ts` 又要存偏好——
> 讓 `i18n.ts` 去 import KV helper 就會成環。所以偏好的讀寫留在 `lottery.ts`（KV helper 的所在地），
> `i18n.ts` 只提供 `setLang()` / `detectLang()` / `resolveLang()`，由 `main.ts` 串起來。
> 同理 `detectLang()` 碰 `navigator` 只發生在函式裡，不在模組載入時——否則 node 測試會炸。

> `layout.ts` 是 v0.3.0 抽出來的。這一版唯一「算得出對錯」的東西就是版面
> （會不會溢出 560px、會不會漏印號碼），埋在 `main.ts` 裡就只能靠肉眼看截圖。
> 抽出來之後測試跑的是**真正上眼鏡的那份字串**。

---

## 2. 資料流

### 開 app（冷啟動）

```
readInvoices(bridge) ──→ invoices[]
        │
        ▼
loadBase()                                   ← 只負責 offset 0（最新一期）
  ├─ wanted = latestDrawnTerm(now)
  ├─ readDrawCache(bridge, wanted)
  │     └─ 命中 ？ ──是──→ baseTerm = wanted，draw = cache → 出畫面，結束
  │                        ↑ 一期只變一次，命中就完全不碰網路
  ├─ fetchDraw()
  │     ├─ fetchTerm(wanted)
  │     │     ├─ SOURCE_URL（空就跳過）
  │     │     └─ r.jina.ai → etax → parseDrawPage()
  │     └─ 抓不到 → fetchTerm(wanted - 1 期) → 成功則 pendingTerm = wanted
  │
  ├─ 成功 → writeDrawCache() → baseTerm = 實際抓到的那期
  └─ 失敗 → readNewestDrawCache() ?? seedDraw()，degraded = true
        │
        ▼
recheck()  hits = checkAll(invoices, draw)  （依獎金由大到小排序）
        ▼
render()   buildCards() → renderBody() / renderTopbar() / hint → mirror()
        ▼
prefetchPrev()   背景 ensureTerm(baseTerm − 1 期)   ← 上滑時才不用等網路
```

### 換期別（v0.2.0 新增）

```
上滑 ──→ goTerm(+1) ──→ 擋在 MAX_BACK=1 ──→ setOffset(1)
下滑 ──→ goTerm(-1) ──→ 擋在 0          ──→ setOffset(0)
手機 ◀ 上期 / 下期 ▶ ──→ setOffset(termOffset ± 1)   ← 不受 MAX_BACK 限制

setOffset(n)
  ├─ term = shiftTerm(baseTerm, -n)
  ├─ loaded[term] 有 ？ ──是──→ 直接切（背景已預抓，通常是這條）
  ├─ 否 → loading=true → 出「讀取中」→ ensureTerm(term)
  │        └─ 記憶體 → 快取 → 連線；同期別的併發呼叫共用同一個 promise
  ├─ 抓不到 → termError = 'XX 期查無資料'
  └─ cardIndex = 0（每期都從號碼表那張開始）→ recheck() → render()
```

### 使用者互動

兩個正交軸：**卡片走 tap、期別走上下滑**。v0.1.0 的上下滑是反向翻卡，跟 tap 重複
（4 個手勢裡有 2 個做同一件事），改掉之後手勢預算才夠用。

```
眼鏡 tap        ──→ step(+1) ──→ cardIndex 循環 ──→ render()
眼鏡 上滑       ──→ goTerm(+1)  上一期
眼鏡 下滑       ──→ goTerm(-1)  回最新一期
眼鏡 double-tap ──→ shutDownPageContainer(1)
眼鏡 前景進入   ──→ render()，若在 offset 0 且期別已跳號則重新 loadBase()

手機 存檔並比對 ──→ parseInvoiceList() → writeInvoices() → recheck() → render()
手機 上期/下期  ──→ setOffset(termOffset ± 1)
手機 重新抓取   ──→ loadBase(force=true)   ← 略過快取捷徑，強制回源
```

---

## 3. 狀態機

```
                      ┌──────────────┐
         開 app  ───→ │   LOADING    │  body='讀取中獎號碼…'  hint=''
                      └──────┬───────┘
                             │ load() 結束
             ┌───────────────┼────────────────┬─────────────────┐
             ▼               ▼                ▼                 ▼
      ┌────────────┐  ┌────────────┐  ┌─────────────┐  ┌──────────────┐
      │   READY    │  │  PENDING   │  │  DEGRADED   │  │   NO_DATA    │
      │ origin=    │  │ 退了一期    │  │ 抓失敗，用    │  │ 網路+快取+   │
      │ remote或   │  │            │  │ 快取或內建    │  │ 內建全沒有    │
      │ cache      │  │            │  │             │  │              │
      └─────┬──────┘  └─────┬──────┘  └──────┬──────┘  └──────┬───────┘
     hint=''       hint='XX期尚未開獎'  hint='離線·顯示…舊資料'  單張錯誤卡
                                        或 '內建快照·連上網路後自動更新'
            └───────────────┴────────────────┴─────────────────┘
                             │ tap / 上下滑
                             ▼
                    cardIndex = (cardIndex ± 1 + n) % n     ← 循環，不會撞牆
```

`LOADING` / `NO_DATA` 只有 1 張卡，`step()` 直接 return（`cards.length < 2`），
所以在這兩個狀態下按 tap 不會有任何反應也不會出錯。

### 卡片組成（依序）

| 條件 | 卡片 |
|---|---|
| 一律（**第一張**） | ⭐ 完整號碼表：特別獎 / 特獎（不隔末 3 碼）/ 頭獎（隔，多組並排）/ 增開六獎，一張 5 列，超過自動分頁 |
| `invoices.length > 0` | 我的發票（中了 N 張 / 這期都沒中） |
| 一律 | 末碼對獎（末 3~7 碼的獎金階梯） |
| 一律 | 資料（期別 / 開獎日 / 兌領期間 / 下期開獎 / 來源） |

→ 3 張（無發票、頭獎 3 組）到 6 張（頭獎 20 組 + 我的發票）。
四個獎項排在同一張表，因為官網那張對獎表就是這樣，而對獎的動作是「拿一張發票掃過整份清單」，
不是「先決定要對哪一個獎」。增開六獎只有 3 碼、沒有末 3 碼可以隔，照原樣印在自己那一列。

---

## 4. 容器佈局

G2：576 × 288，LVGL 行高固定 27px，`TextContainerProperty` **沒有字級／顏色／透明度**欄位。
容器**不支援疊層**，所以同一行要放多段資訊只能用空白排。

| ID | name | x | y | w | h | padding | isEventCapture | 內容 |
|---|---|---|---|---|---|---|---|---|
| 5 | topbar | 0 | 4 | 576 | 39 | 6 | 0 | `[上期] 期別` … `i/N` … `日期 星期 時間` |
| 1 | body | 0 | 49 | 576 | 199 | 8 | **1** | 卡片本體 |
| 2 | hint | 0 | 248 | 576 | 40 | 4 | 0 | 兌領期限；降級狀態優先蓋掉 |

推導：

```
TOPBAR_H = 27 + 2×6  = 39     ← 高度不足一行（27 + 2×padding）會冒出 LVGL 捲軸
BODY_Y   = 4 + 39 + 6 = 49
HINT_H   = 40                 ← 27 + padding 餘裕
BODY_H   = 288 − 40 − 49 = 199
BODY_LINES = ⌊(199 − 2×8 − 4) / 27⌋ = 6
INNER_W  = 576 − 2×8 = 560
```

- `isEventCapture` 只有 body 開著。三個容器都開會收到重複事件。
- `borderWidth: 0`（模擬器 v0.7.0 起 `border_color` 預設 0＝隱形，與眼鏡一致）。
- **垂直位置**：`vcenter()` 的餘數往下取（`ceil` 不是 `floor`）。G2 舒適視區偏下，
  置中偏上會逼使用者把眼睛往上抬。實測差一行（27px）觀感差很多。
- **`spread` 旗標**：6 行配額有剩時先在標題後插一個空行，還有剩就在註腳前再插一個，
  把主體推向畫面中線（144）。行數用滿時空行自動消失，退化成緊排而不是溢出。
- **`table` 旗標**（v0.3.0）：主體整塊共用一個縮排（`centerBlock()`），
  不逐行置中——逐行置中會把每一列各自推到中間，欄位就錯開了。
  號碼表與末碼階梯用它，其餘卡片仍逐行置中。

---

## 5. 快取策略

**開獎資料一期只變一次**——這是本 app 最重要的設計前提，快取因此可以非常積極。

| Key | 內容 | 失效條件 | 寫入時機 |
|---|---|---|---|
| `eveninvoice.draws.v3` | **`{ 期別: Draw }` 字典，保留最新 4 期** | 查不到該期別、或該筆形狀驗證不過 | 每次成功抓取（合併進字典後整包寫回） |
| `eveninvoice.invoices.v1` | 使用者的發票號碼字串陣列 | 永不（使用者自己清） | 按「存檔並比對」／「清空」 |

**v2 → v3 為什麼要跳版**：眼鏡上要能上滑切到上一期，兩期都得留著，所以快取從「單筆 `Draw`」
改成「期別 → `Draw` 的字典」。這是 schema 變更，不跳版的話舊 key 的單筆物件會被當成字典讀，
每個欄位名（`term`、`superPrize`…）都會變成一個假期別。跳版之後舊 key 連讀都不會讀到。

- **命中即完全不碰網路**：`cache.term === wanted` 就直接出畫面，連 fetch 都不發。
  好處是離線、地下室、飛航模式全都正常；代價是官方若事後更正號碼不會自動更新
  → 手機頁「重新抓取」會帶 `force=true` 略過捷徑強制回源。
- **兩層儲存**：`bridge.setLocalStorage`（只吃字串，Even app 內保證可用）優先，
  失敗才退瀏覽器 `localStorage`；讀取時反過來。這樣在瀏覽器直開 dev server 也能用。
- 快取只寫「真的抓成功」的資料。內建快照 (`origin='seed'`) **不會**寫進快取，
  避免假資料把自己洗成看起來像真的。
- **schema 改了就要跳 key 版號**。v1→v2 是特獎從單一字串改成陣列，v2→v3 是單筆改成多期字典。
  v1→v2 那次忘了跳版，舊快取以舊形狀被讀進來，對獎時 `spcPrizes.includes` 直接崩潰
  （實測踩過，見 QA.md D-7），而且會打到每一個從舊版升級上來的使用者。
  除了跳版，`readDrawMap()` 還會逐筆用 `isDraw()` 驗形狀——以後再忘了跳版，
  最壞情況只是多抓一次而不是白畫面。
- **背景預抓上一期**：`loadBase()` 出畫面之後才跑 `prefetchPrev()`，不擋首屏。
  同一期別的併發抓取（預抓 vs 使用者上滑）共用同一個 promise，不會抓兩次。

---

## 6. 錯誤處理

| 情況 | 偵測 | 畫面 | 底線提示 |
|---|---|---|---|
| 當期尚未開獎（公告頁 404） | `fetchTerm(wanted)` 回 null，退一期成功 | 顯示上一期全部卡片 | `115年 7-8月 尚未開獎` |
| 抓不到但有快取 | fetch throw，`cached` 有值 | 顯示快取內容 | `離線 · 顯示 115年 5-6月 舊資料` |
| 抓不到也沒快取 | fetch throw，`cached` 為 null | 顯示內建快照 | `內建快照 · 連上網路後自動更新` |
| 網路 + 快取 + 內建全沒有 | `seedDraw()` 也回 null | `讀不到中獎號碼` / `連上網路後再開一次` | — |
| 切到某期查無資料 | `setOffset()` 後 `ensureTerm` 回 null | `讀不到中獎號碼` / `115年 7-8月 查無資料` | 同左（`termError`） |
| 解析失敗（頁面改版） | `parseDrawPage` 回 null | 同「抓不到」 | 同上 |
| 快取格式不符（schema 漂移） | `isDraw()` 驗證不過 | 忽略快取直接重抓 | — |
| 兌領期字串解析不到 | `parseClaimWindow` 回 null | 改用推算值，標「（推算）」 | 不顯示「剩 N 天」倒數 |

**原則：眼鏡上只顯示「我現在能做什麼」，技術原因（`Load failed`、HTTP status）留在 console
與手機那頁。**戴著眼鏡的人對錯誤字串無能為力。

其他防護：

- `push()` 內容沒變就不重送，省 BLE 頻寬；所有推送走同一條 Promise 佇列序列化，
  不會因為併發而亂序。
- `clampLines()` 用二分法把過長的行截到剛好，寧可少字也不讓內容溢出容器
  （溢出＝角落長出 LVGL 捲軸那個經典坑）。
- `fetch` 一律帶 12 秒 `AbortController` timeout，不會卡在「讀取中」不動。

---

## 7. 外部相依

| 相依 | 用途 | 免金鑰 | 失效影響 | 備援 |
|---|---|---|---|---|
| `r.jina.ai` | 把 etax 公告頁轉純文字並補 CORS | ✅（未登入約 20 req/min） | 抓不到新期別 | 快取 → 內建快照；`SOURCE_URL` 可切自架 |
| `etax.nat.gov.tw` | 中獎號碼原始來源 | ✅ | 同上 | 同上 |
| `@evenrealities/even_hub_sdk` | bridge | — | app 起不來 | 無 |
| `@evenrealities/pretext` | 眼鏡字型像素級量測 | — | 排版失準 | 無 |

**沒有任何憑證、token、API key 進到前端或 `.ehpk`。**資料源全是公開的，
所以從頭就不需要在建置設定裡放任何帳密。

---

## 8. 已知取捨

- **不用影像容器畫大字**：`ImageContainerProperty` 可以畫任意字級（EvenVocab 的 `bigword.ts` 走過這條），
  但官方文件指出 BLE 影像大約 **0.5–2s 一幀**。本 app 是 tap 驅動、每次 tap 都換卡，
  0.5–2s 的延遲會讓「換下一組」變得很鈍。文字容器是瞬時的。
  實測 8 碼號碼在 27px 下只佔 560px 可用寬的 17%，一行綽綽有餘（詳見 UIUX.md），
  不值得為了字級犧牲反應速度。
- **不自動輪播**：所以完全沒有換卡計時器，也就完全不受「模擬器計時器節流」影響。
  唯一的計時器是頂列時鐘（每分鐘），停了也不影響核心功能。
- **眼鏡上只退一期（`MAX_BACK = 1`）**：兌領期 3 個月、開獎週期 2 個月，
  再往前一期一定過期（SA.md §4）。要查更舊的期別是手機上的事，眼鏡上限制住才不會迷路。
- **不用兌領期去擋期別切換**：末日順延規則不在法規裡，推算值可能差 1~3 天。
  切到上一期永遠允許，只是把狀態誠實標出來（`已逾兌領期 · 115/7/6 截止`）——
  日期算錯時最壞是多顯示一屏，而不是把還能領的資料藏起來。
- **快取命中就不回源**：見第 5 節，用手機頁「重新抓取」補。
