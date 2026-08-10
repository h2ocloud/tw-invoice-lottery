# TW Invoice Lottery

**Taiwan's invoice lottery, both hands free.**

Every two months Taiwan's Ministry of Finance draws the
[Uniform Invoice Lottery](https://www.etax.nat.gov.tw/) (統一發票給獎辦法): the receipt you get
at any shop carries an eight-digit number, and matching it against the published winning
numbers wins cash prizes. Checking a stack of paper receipts normally means holding them in one
hand and scrolling your phone with the other.

This app for [Even Realities G2](https://www.evenrealities.com/) smart glasses puts the winning
numbers in your field of view, so both hands stay on the receipts.

| | |
|---|---|
| Package id | `com.howard.invoicedraw` |
| Version | 0.7.0 |
| Permissions | `network`, restricted in `app.json` to `https://r.jina.ai` and `https://www.etax.nat.gov.tw` |
| Data source | Ministry of Finance e-Tax portal announcements — no API key, no sign-up |
| Languages | English, Traditional Chinese |
| Licence | MIT |
| Privacy & terms | https://h2ocloud.github.io/tw-invoice-lottery/ |

## ⚠️ Disclaimer

**The winning numbers published by Taiwan's Ministry of Finance are authoritative.** This
application is a convenience for cross-checking only. Always verify against the official
announcement and your physical receipt before claiming a prize. The author is not responsible
for a prize missed or wrongly claimed because of a display error, a stale cache or a failed
update.

**中獎號碼一律以財政部公告為準。**本應用程式僅供對照參考，兌領前請務必以財政部公告與實體發票
核對。因顯示錯誤、快取過期或更新失敗而漏兌或誤兌，作者不負責任。

## Status

**In Review on the Even Hub. Not yet published to the public store.** It runs today by
sideloading the build onto your own glasses (see [Build](#build)). Version numbers, screens and
the privacy page here describe the build that was submitted.

## What it runs on

This is **not a native app**. An Even Realities G2 application is a web page that runs inside a
WebView in the Even companion app on your phone; the phone drives the glasses over Bluetooth.
The project is plain TypeScript + Vite and produces two surfaces from one codebase:

- **The glasses display** — 576 × 288, 4-bit greyscale (16 levels), monochrome green waveguide.
  Input is a temple touch bar: tap, double tap (system-level exit), swipe up / down.
- **The phone page** — browse older draws, re-fetch, paste your own invoice numbers to match
  (stored locally, never uploaded), switch language.

**G2 has no camera**, so scanning a barcode was never on the table. The app's whole job is to
put the numbers where you can read them while your hands are busy — it is not a scanning app
with the scanner missing.

## How it reads

The first screen is the full winning-number table, laid out like the official one:

```
Special Prize   NT$10,000,000   38548029                                ← all 8 digits
Grand Prize     NT$2,000,000    10138845
First Prize     NT$200,000      24121 106   28589 937   83663 333       ← last 3 can win alone
```

Matching a receipt in real life runs **backwards**: check the last three digits first, and only
if they match do you compare the rest. The official site marks that boundary in red; the G2
display is monochrome, so this app marks it with **a single space**.

That space is a semantic marker, not a styling choice: it appears only on prizes where the last
three digits can win on their own (matching the First Prize's last three digits wins the
Additional Sixth Prize, NT$200). The Special and Grand Prizes require all eight digits, so they
are printed unbroken — adding a space there would imply a comparison that does not exist.
Multiple First Prize numbers sit side by side on one row and paginate when they do not fit;
they are never silently truncated.

## Screens

Glasses display, 576 × 288, captured from the official simulator.

| Current draw — full numbers | Match result |
|---|---|
| ![Full numbers](screenshots/en-01.png) | ![Match result](screenshots/en-02.png) |

| Last-three-digit ladder | Multiple numbers side by side |
|---|---|
| ![Ladder](screenshots/en-03.png) | ![Side by side](screenshots/en-04.png) |

## Where the numbers come from

There is no usable public API for the draw, so the app reads the Ministry of Finance
announcement page (`https://www.etax.nat.gov.tw/etw-main/ETW183W2_<term>/`) through
[`r.jina.ai`](https://r.jina.ai), a public service that converts a web page to plain text and
adds the CORS headers a browser needs. No key and no account are involved. Two requests at
most per app launch.

Failure is layered: live fetch → cached draw in the app's own storage → a snapshot compiled
into `src/seed.ts`. The claim deadline for the current period is always on screen.
**Invoice numbers you type never leave the device**; matching runs locally.

`src/lottery.ts` exposes `SOURCE_URL`, empty by default. Point it at your own endpoint (with
`{term}` substituted for the period code) if you would rather not depend on `r.jina.ai`; it
must return `{ superPrize, spcPrizes[], firstPrizes[], addSixth[], claimPeriod }` with CORS
headers. See [`docs/SA.md`](docs/SA.md) §3.6.

## Build

Requires Node 18+. The Even Realities SDK, CLI and simulator come from npm as normal
dependencies.

```bash
npm install
npx vite                                     # dev server on :5175
npm run build                                # tsc --noEmit && vite build -> dist/
npx evenhub pack app.json dist -o TWInvoiceLottery.ehpk
```

Checks and simulator:

```bash
npx tsc --noEmit
node logic_test.mjs                          # 229 assertions on the draw/matching logic
npx evenhub-simulator "http://localhost:5175/?lang=en" --automation-port 9802
```

To try it on real glasses, serve the dev build on your LAN and pair over QR
(`npx evenhub qr --url http://<your-lan-ip>:5175`), then scan it with the Even app.

QA helpers: `qa-restart.sh` (restart the simulator), `shoot.sh` (send a gesture and grab a
screenshot), `qa-scenario.sh` (inject states that are hard to reach naturally — undrawn period,
offline, legal maximum number of prizes). **Always run `./qa-scenario.sh restore` afterwards**,
and before editing anything under `src/`: a scenario that was left injected once got committed,
and every screenshot taken after that was wrong (`docs/QA.md` D-13, D-19).

`.ehpk` packages are build artifacts and are not committed to this repository.

## Controls

**Glasses** — tap for the next card, swipe up for the previous period, swipe down to return to
the latest, double tap to exit. It does not auto-advance. The claim deadline and days remaining
stay on the bottom line.

**Phone** — page back through older periods, re-fetch, paste a list of your own invoice numbers
to match, switch language.

## Privacy

The app reads public data and sends none of yours anywhere. `r.jina.ai` sees only the address
of the public announcement page being requested. Announcements are cached in the app's own
storage so you can check them offline; uninstalling deletes the cache. No account, no
identifier, no analytics, no ads. Full text:
https://h2ocloud.github.io/tw-invoice-lottery/

## Documentation

The design documents are written in Traditional Chinese and kept as they were during
development, including the parts that record mistakes.

| File | Contents |
|---|---|
| [`docs/SA.md`](docs/SA.md) | Real-world flow, data-source research (why the official API does not work), draw rules, claim-period overlap, risks |
| [`docs/SD.md`](docs/SD.md) | Architecture, data flow, state machine, layout coordinates, caching, error handling |
| [`docs/UIUX.md`](docs/UIUX.md) | Why the space is a semantic marker (§3.4), two earlier designs that were wrong, legibility measurements |
| [`docs/QA.md`](docs/QA.md) | Test cases, screenshots, defects, and what was *not* verified |
| [`docs/NOTES-zh.md`](docs/NOTES-zh.md) | The original development README / version history |

## Licence

MIT — see [LICENSE](LICENSE).

Not affiliated with or endorsed by Even Realities, and not affiliated with Taiwan's Ministry of
Finance. "Even Realities" and "G2" are the trademarks of their respective owner and are used
here only to say what hardware this runs on.

---

## 繁體中文

**台灣統一發票對獎，兩手都不用騰出來。**

跑在 [Even Realities G2](https://www.evenrealities.com/) 智慧眼鏡上的統一發票對獎 app。
眼睛盯著紙本發票、手在翻，中獎號碼就掛在視野裡。

**這不是原生 app。** G2 的應用程式是一個網頁，跑在手機 Even app 的 WebView 裡，由手機透過藍牙
驅動眼鏡顯示。眼鏡畫面為 576×288、4-bit 灰階、單色綠波導；**G2 沒有相機**，本來就掃不了條碼，
這支 app 從頭到尾就是「把號碼放在你看得到的地方」。

- **狀態**：目前在 Even Hub **審查中（In Review）**，尚未在公開商店上架。
- **免責聲明**：**中獎號碼以財政部公告為準，本 app 僅供對照參考**，兌領前請務必以財政部公告與
  實體發票核對。因顯示錯誤、快取過期或更新失敗而漏兌或誤兌，作者不負責任。
- **第一屏就是完整的中獎號碼表**：特別獎／特獎／頭獎／增開六獎，多組頭獎並排。號碼末三碼前空一格
  ——**那格空白是語意標記不是排版風格**，只出現在「末三碼真的能單獨中獎」的獎項上（頭獎末三碼相同
  ＝六獎 200 元）；特別獎與特獎必須 8 碼全同，加空白等於暗示一種不存在的比對方式，所以不隔。
- **資料來源**：財政部電子稅務入口網的公告頁，經公開的純文字轉換服務 `r.jina.ai` 取得 CORS，
  **免金鑰、免註冊**。`app.json` 只索取 `network` 一項權限，白名單限定上述兩個網域。
  抓不到就退回本機快取，再退回內建快照。**你輸入的發票號碼完全不會離開裝置**，對獎在本機運算。
- **操作**：眼鏡 tap 換下一張卡、上滑看上一期、下滑回最新一期、double-tap 離開；
  手機頁可往回翻期別、重新抓取、貼上自己的發票號碼比對、切語言。
- **建置**：`npm install` → `npm run build` →
  `npx evenhub pack app.json dist -o TWInvoiceLottery.ehpk`；
  模擬器 `npx evenhub-simulator "http://localhost:5175/?lang=zh" --automation-port 9802`。
- **隱私政策與使用條款**：https://h2ocloud.github.io/tw-invoice-lottery/
- **授權**：MIT。與 Even Realities、財政部均無隸屬關係。

設計文件（`docs/` 底下的 SA／SD／UIUX／QA）全部是中文，維持開發當時的原貌，包含記錄失誤的段落。
