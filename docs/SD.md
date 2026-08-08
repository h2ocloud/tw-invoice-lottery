# SD — 系統設計

EvenInvoice / Even Realities G2 · v0.1.0 · 2026-08-08

---

## 1. 架構

```
┌──────────────────────── 手機 Even app（WebView）─────────────────────────┐
│                                                                          │
│   index.html ── companion 頁（等寬終端風）                                 │
│      ├─ 鏡射眼鏡當下那張卡                                                 │
│      ├─ 期別前後翻 / 重新抓取                                              │
│      └─ 我的發票號碼 textarea → 存檔並比對                                  │
│                                                                          │
│   src/main.ts ── 控制層                                                   │
│      ├─ 容器建立（createStartUpPageContainer）                             │
│      ├─ 事件處理（tap / 上下滑 / double-tap / 前景進出）                     │
│      ├─ 卡片組裝 buildCards()                                             │
│      ├─ 排版工具 center / vcenter / clampLines / threeUp                  │
│      └─ 送畫面佇列 push()（去重 + 序列化）                                  │
│           │                     │                    │                   │
│   src/lottery.ts          src/prize.ts          src/status.ts            │
│   期別推算 / 抓取           對獎規則              時間 / 天氣               │
│   解析 / 快取              號碼排版                                        │
│      │                                                                   │
│      └─ src/seed.ts  內建快照（真實資料）                                   │
│                                                                          │
└──────────────────┬────────────────────────────────┬──────────────────────┘
                   │ SDK bridge (protobuf)          │ fetch
                   ▼                                ▼
        ┌──────────────────────┐        ┌───────────────────────────────┐
        │  G2 眼鏡 576×288     │        │ r.jina.ai                     │
        │  4-bit 灰階 · 綠色    │        │   └→ etax.nat.gov.tw 公告頁    │
        │  3 個文字容器         │        │ open-meteo.com（天氣）         │
        └──────────────────────┘        └───────────────────────────────┘
```

### 模組職責

| 檔案 | 職責 | 不負責 |
|---|---|---|
| `main.ts` | 容器、事件、卡片組裝、排版、companion UI | 不知道獎項規則、不知道資料怎麼來 |
| `lottery.ts` | 期別數學、三層抓取、HTML 解析、KV 快取 | 不做對獎、不碰畫面 |
| `prize.ts` | 對獎規則、清單解析、號碼字串排版 | 不做網路、不碰畫面 |
| `seed.ts` | 內建真實快照 | 純資料 |
| `status.ts` | 時間字串、天氣 | — |

`prize.ts` 與 `lottery.ts` 都不碰 DOM／SDK，所以 `logic_test.mjs` 可以在 node 直接測。

---

## 2. 資料流

### 開 app（冷啟動）

```
readInvoices(bridge) ──→ invoices[]
        │
        ▼
load()
  ├─ wanted = viewTerm ?? latestDrawnTerm(now)
  ├─ readDrawCache(bridge)
  │     └─ cache.term === wanted ？ ──是──→ draw = cache（origin='cache'）→ 出畫面，結束
  │                                          ↑ 一期只變一次，命中就完全不碰網路
  ├─ fetchDraw()
  │     ├─ fetchTerm(wanted)
  │     │     ├─ SOURCE_URL（空就跳過）
  │     │     └─ r.jina.ai → etax → parseDrawPage()
  │     └─ 抓不到 → fetchTerm(wanted - 1 期) → 成功則 pendingTerm = wanted
  │
  ├─ 成功 → writeDrawCache() → draw（origin='remote'）
  └─ 失敗 → draw = cache ?? seedDraw()，degraded = true
        │
        ▼
recheck()  hits = checkAll(invoices, draw)  （依獎金由大到小排序）
        ▼
render()   buildCards() → renderBody() / renderTopbar() / hint → mirror()
```

### 使用者互動

```
眼鏡 tap / 下滑 ──→ step(+1) ──→ cardIndex 循環 ──→ render()
眼鏡 上滑       ──→ step(-1)
眼鏡 double-tap ──→ shutDownPageContainer(1)
眼鏡 前景進入   ──→ render()，若期別已跳號則重新 load()

手機 存檔並比對 ──→ parseInvoiceList() → writeInvoices() → recheck() → render()
手機 上期/下期  ──→ viewTerm = ±1 期 → load(force)
手機 重新抓取   ──→ load(force=true)   ← 略過快取捷徑，強制回源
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
| `invoices.length > 0` | 我的發票（中了 N 張 / 這期都沒中） |
| 一律 | 特別獎 |
| 一律 | 特獎（1~3 組同屏） |
| 一律 | 頭獎（每張最多 4 組，超過自動分卡並標 `1-4/10`） |
| 一律 | 六獎末碼速查（每行 3 組，最多 4 行） |
| `addSixth.length > 0` | 增開六獎 |
| 一律 | 資料（期別 / 領獎期限 / 下期開獎 / 來源） |

→ 5 張（無發票、無增開六獎、頭獎 3 組）到 9 張（頭獎 10 組 + 增開六獎 + 我的發票）。

---

## 4. 容器佈局

G2：576 × 288，LVGL 行高固定 27px，`TextContainerProperty` **沒有字級／顏色／透明度**欄位。
容器**不支援疊層**，所以同一行要放多段資訊只能用空白排。

| ID | name | x | y | w | h | padding | isEventCapture | 內容 |
|---|---|---|---|---|---|---|---|---|
| 5 | topbar | 0 | 4 | 576 | 39 | 6 | 0 | `天氣 期別` … `i/N` … `日期 星期 時間` |
| 1 | body | 0 | 49 | 576 | 199 | 8 | **1** | 卡片本體 |
| 2 | hint | 0 | 248 | 576 | 40 | 4 | 0 | 資料狀態（正常時空白） |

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

---

## 5. 快取策略

**開獎資料一期只變一次**——這是本 app 最重要的設計前提，快取因此可以非常積極。

| Key | 內容 | 失效條件 | 寫入時機 |
|---|---|---|---|
| `eveninvoice.draw.v2` | 一整期的 `Draw` | `cache.term !== 期別推算結果`、或形狀驗證不過 | 每次成功抓取 |
| `eveninvoice.invoices.v1` | 使用者的發票號碼字串陣列 | 永不（使用者自己清） | 按「存檔並比對」／「清空」 |

- **命中即完全不碰網路**：`cache.term === wanted` 就直接出畫面，連 fetch 都不發。
  好處是離線、地下室、飛航模式全都正常；代價是官方若事後更正號碼不會自動更新
  → 手機頁「重新抓取」會帶 `force=true` 略過捷徑強制回源。
- **兩層儲存**：`bridge.setLocalStorage`（只吃字串，Even app 內保證可用）優先，
  失敗才退瀏覽器 `localStorage`；讀取時反過來。這樣在瀏覽器直開 dev server 也能用。
- 快取只寫「真的抓成功」的資料。內建快照 (`origin='seed'`) **不會**寫進快取，
  避免假資料把自己洗成看起來像真的。
- **schema 改了就要跳 key 版號**。v1→v2 是因為特獎從單一字串改成陣列；沒跳版的話
  舊快取會以舊形狀被讀進來，對獎時 `spcPrizes.includes` 直接崩潰（實測踩過，見 QA.md D-7）。
  除了跳版，`readDrawCache()` 還會用 `isDraw()` 驗一次形狀——以後再忘了跳版，
  最壞情況只是多抓一次而不是白畫面。

---

## 6. 錯誤處理

| 情況 | 偵測 | 畫面 | 底線提示 |
|---|---|---|---|
| 當期尚未開獎（公告頁 404） | `fetchTerm(wanted)` 回 null，退一期成功 | 顯示上一期全部卡片 | `115年 7-8月 尚未開獎` |
| 抓不到但有快取 | fetch throw，`cached` 有值 | 顯示快取內容 | `離線 · 顯示 115年 5-6月 舊資料` |
| 抓不到也沒快取 | fetch throw，`cached` 為 null | 顯示內建快照 | `內建快照 · 連上網路後自動更新` |
| 網路 + 快取 + 內建全沒有 | `seedDraw()` 也回 null | `讀不到中獎號碼` / `連上網路後再開一次` | — |
| 手動指定期別查無資料 | `viewTerm` 有值且 fetchTerm 回 null | `讀不到中獎號碼` / `115年 7-8月 查無資料` | — |
| 解析失敗（頁面改版） | `parseDrawPage` 回 null | 同「抓不到」 | 同上 |
| 快取格式不符（schema 漂移） | `isDraw()` 驗證不過 | 忽略快取直接重抓 | — |
| 天氣抓不到 | `fetchWeather` catch | 頂列左側不顯示溫度，其餘照常 | — |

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
| `api.open-meteo.com` | 頂列天氣 | ✅（回應帶 CORS） | 頂列少一段溫度 | 無（非核心） |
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
  唯一的計時器是頂列時鐘（每分鐘）與天氣（每 30 分鐘），停了也不影響核心功能。
- **快取命中就不回源**：見第 5 節，用手機頁「重新抓取」補。
