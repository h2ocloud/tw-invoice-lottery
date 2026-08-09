/**
 * 中英雙語字串表。
 *
 * `app.json` 從一開始就寫了 `supported_languages: ["zh", "en"]`，但 v0.4.0 為止
 * 畫面全是中文——等於對 store 說謊。v0.5.0 補實。
 *
 * ### 為什麼不用現成的 i18n 套件
 * 這支 app 的字串總量兩百行不到，而且**真正的成本不在翻譯、在版面**：
 * 576×288、行高 27px、字級不可調，中文全形 26px 一個字、ASCII 13px 一個字元，
 * 同一句話英文長度常常是中文的 1.5~2 倍。套件解決的是複數／格式化／載入，
 * 這裡一個 `t()` 加 `{0}` 佔位就夠了，剩下的力氣要花在**每一句英文都量過寬度**（見 logic_test.mjs）。
 *
 * ### 語言怎麼決定（優先序）
 * 1. `?lang=zh|en` — 只給 QA 用，不落地（模擬器截圖要一次拍兩種語言）
 * 2. 使用者在手機那頁選的語言（存 KV，跨裝置就是這一份）
 * 3. `navigator.language` — 手機 WebView 反映的系統語言
 *
 * ⚠️ **SDK 沒有 locale API**：`even_hub_sdk@0.0.13` 整包搜不到 locale/language
 * （`getUserInfo()` 只有 uid/name/avatar/**country**，`getDeviceInfo()` 只有型號與電量狀態）。
 * 沒有拿 country 當語言來源是刻意的——country 是「人在哪」，language 是「他想讀什麼」，
 * 一個把手機設成英文的台灣人應該看到英文。判斷不了的時候讓他自己選，不要猜他的國籍。
 */

export type Lang = 'zh' | 'en'
/** `auto` = 跟隨系統，不是第三種語言 */
export type LangPref = Lang | 'auto'

const ZH = {
  // ---- 獎項名稱（對獎結果、號碼表共用）----
  'prize.super': '特別獎',
  'prize.spc': '特獎',
  'prize.first': '頭獎',
  'prize.second': '二獎',
  'prize.third': '三獎',
  'prize.fourth': '四獎',
  'prize.fifth': '五獎',
  'prize.sixth': '六獎',
  'prize.addSixth': '增開六獎',

  // ---- 獎金全寫（對獎結果用，版面寬鬆）----
  'amount.super': '1,000萬',
  'amount.spc': '200萬',
  'amount.first': '20萬',
  'amount.second': '4萬',
  'amount.third': '1萬',
  'amount.fourth': '4千',
  'amount.fifth': '1千',
  'amount.sixth': '200元',
  'amount.addSixth': '200元',

  // ---- 獎金縮寫（號碼表的獎金欄，寬度直接決定一列排得下幾組號碼）----
  'table.amount.super': '1000萬',
  'table.amount.spc': '200萬',
  'table.amount.first': '20萬',
  'table.amount.addSixth': '200元',

  // ---- 號碼表註腳 ----
  'foot.exact': '特別獎·特獎 8 碼全同 · 末 3 碼不算',
  'foot.first': '頭獎末 3 碼相同即中 200 元',

  // ---- 末碼獎金階梯 ----
  'ladder.head': '末碼對獎   比頭獎號碼',
  'ladder.foot': '同時中多個獎只能領最高的一個',
  'ladder.item': '末{0}碼 {1}',

  // ---- 我的發票 ----
  'my.head': '我的發票   {0} 張',
  'my.none': '這期都沒中',
  'my.checked': '已比對 {0}',
  'my.wins': '中了 {0} 張',
  'my.wins1': '中了 1 張',
  'my.more': '…還有 {0} 張',
  'my.total': '合計 {0} 元',

  // ---- 資料卡 ----
  'info.head': '{0}   資料',
  'info.drawn': '開獎 {0}',
  'info.claim': '兌領 {0} - {1}',
  'info.claimEst': '兌領 {0} - {1}（推算）',
  'info.next': '下期 {0}  {1}',
  'info.srcRemote': '來源 財政部稅務入口網',
  'info.srcSeed': '來源 內建快照（未連線）',

  // ---- 兌領期（底線常駐）----
  'claim.from': '{0} 起可兌領',
  'claim.expired': '已逾兌領期 · {0} 截止',
  'claim.byEst': '兌領至 {0}（推算）',
  'claim.last': '今天是兌領最後一天 · {0}',
  'claim.byDays': '兌領至 {0} · 剩 {1} 天',
  'claim.by': '兌領至 {0}',

  // ---- 狀態 ----
  'hint.pending': '{0} 尚未開獎',
  'hint.seed': '內建快照 · 連上網路後自動更新',
  'hint.offline': '離線 · 顯示 {0} 舊資料',
  'err.noTerm': '{0} 查無資料',
  'err.fetch': '抓不到開獎資料',
  'load.loading': '讀取中獎號碼…',
  'load.failTitle': '讀不到中獎號碼',
  'load.failHint': '連上網路後再開一次',

  // ---- 期別 ----
  'term.label': '{0}年 {1}-{2}月',
  'term.prev': '上期 ',
  'term.old': '舊期 ',
  'draw.next': '{0}/{1} 開獎',

  /** 截斷記號。眼鏡字型印得出 `…`（A1-numbers.png 實測），英文照樣用三個點比較自然。 */
  ellipsis: '…',

  // ---- 手機端 companion ----
  'ui.prev': '◀ 上期',
  'ui.refresh': '重新抓取',
  'ui.refreshing': '抓取中…',
  'ui.next': '下期 ▶',
  'ui.listLabel': '我的發票號碼（一行一組，只取 8 位數字）',
  'ui.save': '存檔並比對',
  'ui.clear': '清空',
  'ui.note1': '存在眼鏡 app 的本機儲存，不會上傳。',
  'ui.note2': '眼鏡：tap 換下一張　·　上滑看上一期　·　下滑回最新一期　·　double-tap 離開',
  'ui.lang': '語言 / Language',
  'ui.langAuto': '自動',
  'ui.srcRemote': '線上',
  'ui.srcCache': '快取',
  'ui.srcSeed': '內建快照',
  'ui.loading': '載入中',
  'ui.nodata': '無資料',
  'ui.fetchFail': '抓取失敗：{0}',
}

export type TKey = keyof typeof ZH

/**
 * 英文不是逐句直譯，是**照同一個資訊層級重寫**：
 * - 獎項用財政部英文公告的說法（Special / Grand / First / Additional Sixth Prize）
 * - 號碼表的獎金欄縮成 `10M / 2M / 200K`：`Special Prize` 就比 `特別獎` 寬 49px，
 *   獎金欄再寫 `NT$200K` 會把標籤欄推到 222px，一列就只排得下 2 組號碼——
 *   而「多組號碼並排」正是這支 app 的主張。幣別由註腳與其他卡片講（那裡寫全 `NT$200`）。
 * - 期別走西元（`2026 May-Jun`）：民國年對英文使用者沒有意義，日期也一併換西元。
 * - 標點**只用 ASCII**：眼鏡字型缺字是整個消失不是豆腐字，`·` 中文版實測印得出來，
 *   英文版一律用 `-` 與 `/`，不賭。
 */
const EN: Record<TKey, string> = {
  'prize.super': 'Special Prize',
  'prize.spc': 'Grand Prize',
  'prize.first': 'First Prize',
  'prize.second': 'Second Prize',
  'prize.third': 'Third Prize',
  'prize.fourth': 'Fourth Prize',
  'prize.fifth': 'Fifth Prize',
  'prize.sixth': 'Sixth Prize',
  'prize.addSixth': 'Additional Sixth Prize',

  'amount.super': 'NT$10,000,000',
  'amount.spc': 'NT$2,000,000',
  'amount.first': 'NT$200,000',
  'amount.second': 'NT$40,000',
  'amount.third': 'NT$10,000',
  'amount.fourth': 'NT$4,000',
  'amount.fifth': 'NT$1,000',
  'amount.sixth': 'NT$200',
  'amount.addSixth': 'NT$200',

  'table.amount.super': '10M',
  'table.amount.spc': '2M',
  'table.amount.first': '200K',
  'table.amount.addSixth': '200',

  'foot.exact': 'Special / Grand Prize: all 8 digits must match',
  'foot.first': 'First Prize: same last 3 digits wins NT$200',

  'ladder.head': 'Last digits   vs First Prize',
  'ladder.foot': 'Only the highest prize can be claimed',
  'ladder.item': 'Last {0}  {1}',

  'my.head': 'My Invoices   {0}',
  'my.none': 'No wins this term',
  'my.checked': 'Checked {0}',
  'my.wins': '{0} winning invoices',
  'my.wins1': '1 winning invoice',
  'my.more': '...and {0} more',
  'my.total': 'Total NT${0}',

  'info.head': '{0}   Info',
  'info.drawn': 'Drawn {0}',
  'info.claim': 'Claim {0} - {1}',
  'info.claimEst': 'Claim {0} - {1} (estimated)',
  'info.next': 'Next {0}  {1}',
  'info.srcRemote': 'Source Ministry of Finance eTax portal',
  'info.srcSeed': 'Source built-in snapshot (offline)',

  'claim.from': 'Claimable from {0}',
  'claim.expired': 'Claim period ended {0}',
  'claim.byEst': 'Claim by {0} (estimated)',
  'claim.last': 'Today is the last day to claim - {0}',
  'claim.byDays': 'Claim by {0} - {1} days left',
  'claim.by': 'Claim by {0}',

  'hint.pending': '{0} not drawn yet',
  'hint.seed': 'Built-in snapshot - updates when online',
  'hint.offline': 'Offline - showing cached {0}',
  'err.noTerm': 'No data for {0}',
  'err.fetch': 'Could not fetch the draw',
  'load.loading': 'Loading winning numbers...',
  'load.failTitle': 'Cannot load winning numbers',
  'load.failHint': 'Reconnect and open the app again',

  'term.label': '{0} {1}-{2}',
  'term.prev': 'Prev ',
  'term.old': 'Old ',
  'draw.next': 'Draw {0}/{1}',

  ellipsis: '...',

  'ui.prev': '◀ Prev',
  'ui.refresh': 'Refresh',
  'ui.refreshing': 'Fetching...',
  'ui.next': 'Next ▶',
  'ui.listLabel': 'My invoice numbers (one per line, 8 digits each)',
  'ui.save': 'Save & check',
  'ui.clear': 'Clear',
  'ui.note1': 'Stored on this device only. Nothing is uploaded.',
  'ui.note2': 'Glasses: tap = next card　·　swipe up = previous term　·　swipe down = latest　·　double-tap = exit',
  'ui.lang': '語言 / Language',
  'ui.langAuto': 'Auto',
  'ui.srcRemote': 'Online',
  'ui.srcCache': 'Cached',
  'ui.srcSeed': 'Built-in',
  'ui.loading': 'Loading',
  'ui.nodata': 'No data',
  'ui.fetchFail': 'Fetch failed: {0}',
}

const TABLE: Record<Lang, Record<TKey, string>> = { zh: ZH, en: EN }

/**
 * 給 `logic_test.mjs` 用：測試會走過**每一個** key，沒被分類（眼鏡上量寬度／手機頁／片語）
 * 的就讓測試失敗。新增字串卻忘了量寬度是這支 app 換語言之後最容易發生的事，
 * 靠人記得不如靠測試擋。
 */
export const KEYS = Object.keys(ZH) as TKey[]

/** 預設中文：這支 app 的內容是台灣統一發票，猜不到語言時中文比英文合理。 */
let current: Lang = 'zh'

export function getLang(): Lang {
  return current
}

export function setLang(lang: Lang): void {
  current = lang
}

/** 取字串並填佔位符 `{0}`、`{1}`。 */
export function t(key: TKey, ...args: Array<string | number>): string {
  const s = TABLE[current][key]
  return args.length ? s.replace(/\{(\d)\}/g, (m, i) => String(args[Number(i)] ?? m)) : s
}

/** 英文期別／日期用的月份縮寫（3 個字母，全 ASCII）。 */
export const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * 跟隨系統語言。WebView 的 `navigator.language` 反映的是手機的系統語言，
 * 這是 SDK 沒給 locale 之後唯一拿得到的訊號。
 *
 * ⚠️ iOS 的 WKWebView 回的是「宿主 app 的偏好在地化」——Even app 本身若沒有中文在地化，
 * 台灣使用者也可能拿到 `en`。所以手機那頁一定要留手動切換，不能只靠自動偵測。
 */
export function detectLang(): Lang {
  const nav = typeof navigator === 'undefined' ? null : navigator
  const first = (nav?.languages?.[0] ?? nav?.language ?? '').toLowerCase()
  return first.startsWith('zh') ? 'zh' : first ? 'en' : 'zh'
}

/** URL 的 `?lang=` 覆寫。只給 QA 截圖用（模擬器一次只能載一個網址）。 */
export function langFromQuery(): Lang | null {
  if (typeof location === 'undefined') return null
  const v = new URLSearchParams(location.search).get('lang')
  return v === 'zh' || v === 'en' ? v : null
}

export function isLangPref(v: unknown): v is LangPref {
  return v === 'zh' || v === 'en' || v === 'auto'
}

/** 偏好設定（`auto` 也算一種要存下來的選擇：使用者可能是特地切回自動的）。 */
export function resolveLang(pref: LangPref): Lang {
  return pref === 'auto' ? detectLang() : pref
}
