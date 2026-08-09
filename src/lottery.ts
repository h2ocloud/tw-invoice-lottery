/**
 * 統一發票中獎號碼：期別推算、抓取、解析、快取。
 *
 * 為什麼不走財政部官方 API（api.einvoice.nat.gov.tw 的 QryWinningList）：
 *   1. 一定要 appID。實測不帶 appID 直接回 `{"code":998,"msg":"appID 不符合規定"}`。
 *   2. 《電子發票應用程式介面使用規範》第 3 點把「開發者」限定為營業人／組織團體／
 *      政府機關，**自然人不能申請**；第 6 點還要求 ISO27001／CNS27001 認證。
 *   3. 就算拿到 appID 也沒用：OPTIONS preflight 直接回 403 `Invalid CORS request`，
 *      沒有 Access-Control-Allow-Origin。這支 app 是跑在手機 Even app 裡的網頁，
 *      受同源政策管，瀏覽器端呼叫必被擋。
 * 詳細佐證寫在 docs/SA.md。
 *
 * 所以實際走的是「財政部稅務入口網公告頁」：
 *   https://www.etax.nat.gov.tw/etw-main/ETW183W2_{期別}/
 * 免金鑰、可回溯到民國 101 年，但它是 HTML 公告頁、同樣沒有 CORS，
 * 因此透過 r.jina.ai reader 轉成純文字再解析（該服務回 `access-control-allow-origin`，
 * 免金鑰，實測 200）。三層來源見 SOURCES。
 */

import { SEED_DRAWS } from './seed'
import { getLang, isLangPref, t, MONTH_ABBR, type LangPref } from './i18n'

/** 一期的開獎結果。所有號碼都是純數字字串，長度固定（8 碼／末 3 碼）。 */
export interface Draw {
  /** 期別代碼 yyyMM，民國年 3 碼 + 期別起始月 2 碼，例如 11505 = 115 年 5-6 月 */
  term: string
  // ⚠️ v0.5.0 拿掉了 `label`：它是抓取當下算好存進快取的字串，換語言之後會留在舊語言，
  //    而且快取裡的那份永遠不會更新。給人看的期別一律在畫面上現算（`termLabel(term)`）。
  /** 特別獎 8 碼，1000 萬 */
  superPrize: string
  /** 特獎 8 碼，法規允許 1~3 組（實務上長年 1 組），200 萬 */
  spcPrizes: string[]
  /** 頭獎 8 碼，官方 3~10 組（實務上長年都是 3 組），20 萬 */
  firstPrizes: string[]
  /** 增開六獎末 3 碼，0~3 組，200 元。民國 111 年起各期都沒有。 */
  addSixth: string[]
  /** 領獎期間，例如 `115/8/6 - 115/11/5`；解析不到就空字串 */
  claimPeriod: string
  /** 這份資料哪來的，畫面上要誠實標示 */
  origin: 'remote' | 'cache' | 'seed'
  /** 抓下來的時間（ISO），快取顯示用 */
  fetchedAt: string
}

// ---------- 期別推算 ----------

/**
 * 期別＝雙月，起始月一定是奇數月（1/3/5/7/9/11）。
 * 開獎日＝期別結束後的次月 25 日，也就是「起始月 + 2」的 25 日。
 *   11505（5-6 月）→ 115/07/25 開獎；11511（11-12 月）→ 116/01/25 開獎。
 */
export function termParts(term: string): { rocYear: number; startMonth: number } {
  return { rocYear: Number(term.slice(0, 3)), startMonth: Number(term.slice(3)) }
}

/**
 * 期別的人話標籤。中文用民國年（`115年 5-6月`），英文用西元＋月份縮寫（`2026 May-Jun`）——
 * 民國年對英文使用者是無法解讀的數字，換算成西元才是「翻譯」，照抄 115 不是。
 */
export function termLabel(term: string): string {
  const { rocYear, startMonth } = termParts(term)
  return getLang() === 'en'
    ? t('term.label', rocYear + 1911, MONTH_ABBR[startMonth - 1], MONTH_ABBR[startMonth])
    : t('term.label', rocYear, startMonth, startMonth + 1)
}

/** 期別的開獎日（西元 Date，當地時間 00:00）。 */
export function drawDate(term: string): Date {
  const { rocYear, startMonth } = termParts(term)
  const m = startMonth + 2
  // 11 月期的開獎落在隔年 1 月
  return m > 12
    ? new Date(rocYear + 1911 + 1, m - 12 - 1, 25)
    : new Date(rocYear + 1911, m - 1, 25)
}

/** 往前／往後推 N 期（一期 2 個月）。 */
export function shiftTerm(term: string, periods: number): string {
  const { rocYear, startMonth } = termParts(term)
  const total = rocYear * 6 + (startMonth - 1) / 2 + periods
  const y = Math.floor(total / 6)
  const s = (total % 6) * 2 + 1
  return `${y}${String(s).padStart(2, '0')}`
}

/** 某個日期落在哪一期（該期可能還沒開獎）。 */
export function termOfDate(d: Date): string {
  const roc = d.getFullYear() - 1911
  const m = d.getMonth() + 1
  const start = m % 2 === 1 ? m : m - 1
  return `${roc}${String(start).padStart(2, '0')}`
}

/**
 * 到 `now` 為止「應該已經開獎」的最新一期。
 *
 * 開獎日遇假日是否順延，法規原文查不到明文（只有二手來源這樣說），所以不猜：
 * 這裡只算出「最有可能的那一期」，真的抓不到（公告頁 404）就由 fetchDraw 自動往前退一期，
 * 用實際抓得到的結果當真相。
 */
export function latestDrawnTerm(now = new Date()): string {
  let term = termOfDate(now)
  for (let i = 0; i < 8; i++) {
    if (drawDate(term).getTime() <= now.getTime()) return term
    term = shiftTerm(term, -1)
  }
  return term
}

/** 下一期的開獎日文字，用在「尚未開獎」的畫面上。 */
export function nextDrawText(term: string): string {
  const d = drawDate(shiftTerm(term, 1))
  return t('draw.next', d.getMonth() + 1, d.getDate())
}

// ---------- 兌領期 ----------

/**
 * 兌領期間。《統一發票給獎辦法》第 8 條第 1 項原文：
 *   「中獎人應於開獎日之次月六日起三個月內，向代發獎金單位領獎」
 *
 * ⚠️ **算出來的日期不保證等於公告日期。** 期間末日遇例假日會順延，而順延規則
 * 並未寫在給獎辦法裡（是行政期間計算的一般原則），財政部逐期公告才是準的：
 *   11505：算 115/8/6 - 115/11/5，公告也是 115/11/5 ✅
 *   11503：算 115/6/6 - 115/9/5， 公告是 **115/9/7**（9/5 週六、9/6 週日 → 順延） ❌
 * 所以有公告字串就一律以公告為準（`claimInfo` 先 parse 再 fallback），
 * 只有 fallback 時 `exact` 才是 false，畫面上不顯示「剩 N 天」倒數。
 */
export function estimateClaimWindow(term: string): { start: Date; end: Date } {
  const d = drawDate(term)
  const start = new Date(d.getFullYear(), d.getMonth() + 1, 6)
  return { start, end: new Date(start.getFullYear(), start.getMonth() + 3, 5) }
}

/** 解析公告頁那行的產出（`115/8/6 - 115/11/5`，民國年）。 */
export function parseClaimWindow(text: string): { start: Date; end: Date } | null {
  const m = text.match(/^\s*(\d+)\/(\d+)\/(\d+)\s*-\s*(\d+)\/(\d+)\/(\d+)\s*$/)
  if (!m) return null
  const n = m.slice(1).map(Number)
  return {
    start: new Date(n[0] + 1911, n[1] - 1, n[2]),
    end: new Date(n[3] + 1911, n[4] - 1, n[5]),
  }
}

export interface ClaimInfo {
  start: Date
  end: Date
  /** `before`＝還沒開始領、`open`＝可以領、`expired`＝過期 */
  state: 'before' | 'open' | 'expired'
  /** 距截止日還有幾天（過期為負） */
  daysLeft: number
  /** true＝來自公告字串；false＝自己推算的，可能因假日順延而早 1~3 天 */
  exact: boolean
}

export function claimInfo(d: Pick<Draw, 'term' | 'claimPeriod'>, now = new Date()): ClaimInfo {
  const parsed = parseClaimWindow(d.claimPeriod ?? '')
  const w = parsed ?? estimateClaimWindow(d.term)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const daysLeft = Math.round((w.end.getTime() - today.getTime()) / 86_400_000)
  return {
    ...w,
    state: today < w.start ? 'before' : daysLeft < 0 ? 'expired' : 'open',
    daysLeft,
    exact: parsed !== null,
  }
}

/** 民國年月日，例如 `115/11/5`。 */
export function rocDate(d: Date): string {
  return `${d.getFullYear() - 1911}/${d.getMonth() + 1}/${d.getDate()}`
}

/**
 * 畫面上的日期。中文走民國年（發票、兌領期公告都是民國年，換成西元反而對不上手上那張紙），
 * 英文走西元。
 */
export function dateText(d: Date): string {
  return getLang() === 'en'
    ? `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
    : rocDate(d)
}

// ---------- 解析 ----------

/**
 * 公告頁的版型從民國 101 年到現在都沒變，欄位順序固定：
 *   年月份 → 特別獎 → 特獎 → 頭獎(空白分隔多組) → 二~六獎(只有文字說明) → 增開六獎(可有可無)
 * 所以先把標記全清掉、空白壓成一格，再用區段切割取號碼——比逐個 regex 抓穩，
 * 因為「特別獎」「特獎」的說明文字裡也有數字（獎金 1,000 萬 / 200 萬）。
 */
export function parseDrawPage(raw: string, term: string): Draw | null {
  const text = raw
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[|*#]/g, ' ')
    .replace(/\s+/g, ' ')

  /** 取 `from` 之後、`stops` 之中最先出現者之前的那一段。 */
  const between = (from: string, stops: string[]): string => {
    const i = text.indexOf(from)
    if (i < 0) return ''
    const start = i + from.length
    const end = stops
      .map(s => text.indexOf(s, start))
      .filter(p => p >= 0)
      .reduce((a, b) => Math.min(a, b), text.length)
    return text.slice(start, end)
  }

  // 「特別獎」的區段一定要在「特獎」之前切掉，否則 indexOf('特獎') 會落在後面那個真正的特獎，
  // 這點剛好成立（版面順序就是特別獎在前），但仍以 stops 明確標界，換版才不會靜默抓錯。
  const superPrize = (between('特別獎', ['特獎', '頭獎']).match(/\d{8}/) ?? [])[0] ?? ''
  const spcPrizes = between('特獎', ['頭獎', '二獎']).match(/\d{8}/g) ?? []
  const firstPrizes = between('頭獎', ['二獎', '三獎']).match(/\d{8}/g) ?? []
  // 增開六獎是末 3 碼、0~3 組（111 年起各期皆無）；後面接的是「領獎注意事項」
  const addSixth = (between('增開六獎', ['領獎注意事項', '注意事項']).match(/\b\d{3}\b/g) ?? []).slice(0, 3)

  if (!superPrize || spcPrizes.length === 0 || firstPrizes.length === 0) return null

  const claim = text.match(/領獎期間自\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日起至\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日止/)
  const claimPeriod = claim ? `${claim[1]}/${claim[2]}/${claim[3]} - ${claim[4]}/${claim[5]}/${claim[6]}` : ''

  return {
    term,
    superPrize,
    spcPrizes,
    firstPrizes,
    addSixth,
    claimPeriod,
    origin: 'remote',
    fetchedAt: new Date().toISOString(),
  }
}

// ---------- 抓取 ----------

/**
 * 自架來源（選用）。留空就跳過這層。
 *
 * 想擺脫對 r.jina.ai 的依賴時，把任何一個「回我們這份 JSON schema、且帶 CORS 標頭」的
 * 端點填進來即可（例如 toolhubmaster 的 tool-api 一張表）；URL 裡的 `{term}` 會被替換成期別。
 * 回傳格式＝ Draw 的子集：{ superPrize, spcPrizes[], firstPrizes[], addSixth[], claimPeriod }。
 * 申請與架設步驟寫在 docs/SA.md。
 */
export const SOURCE_URL: string = ''

const ETAX_URL = (term: string) => `https://www.etax.nat.gov.tw/etw-main/ETW183W2_${term}/`
/** r.jina.ai 把任意網頁轉成純文字並補上 CORS 標頭；免金鑰、未登入約 20 req/min。 */
const READER_URL = (term: string) => `https://r.jina.ai/${ETAX_URL(term)}`

const TIMEOUT_MS = 12_000

async function getText(url: string): Promise<string> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: ctl.signal })
    if (!res.ok) throw new Error(`${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(t)
  }
}

async function fromSourceUrl(term: string): Promise<Draw | null> {
  if (!SOURCE_URL) return null
  const raw = await getText(SOURCE_URL.replace('{term}', term))
  const j = JSON.parse(raw)
  const firstPrizes: string[] = (j.firstPrizes ?? []).map(String).filter((s: string) => /^\d{8}$/.test(s))
  if (!/^\d{8}$/.test(String(j.superPrize ?? '')) || firstPrizes.length === 0) return null
  return {
    term,
    superPrize: String(j.superPrize),
    spcPrizes: (j.spcPrizes ?? []).map(String).filter((s: string) => /^\d{8}$/.test(s)),
    firstPrizes,
    addSixth: (j.addSixth ?? []).map(String).filter((s: string) => /^\d{3}$/.test(s)),
    claimPeriod: String(j.claimPeriod ?? ''),
    origin: 'remote',
    fetchedAt: new Date().toISOString(),
  }
}

/**
 * 抓某一期。抓不到就回 null——**不要在這裡自動退期**，
 * 退期是上層 loadDraw 的決策，因為畫面要能區分「這期還沒開」和「這期抓不到」。
 */
export async function fetchTerm(term: string): Promise<Draw | null> {
  try {
    const custom = await fromSourceUrl(term)
    if (custom) return custom
  } catch (err) {
    console.warn('[lottery] SOURCE_URL failed:', err)
  }
  try {
    return parseDrawPage(await getText(READER_URL(term)), term)
  } catch (err) {
    console.warn('[lottery] reader failed:', term, err)
    return null
  }
}

export interface LoadResult {
  draw: Draw
  /** 推算中的當期尚未開獎（或公告延後），畫面上顯示的是上一期 */
  pendingTerm: string | null
}

/**
 * 取得要顯示的那一期：先試推算出來的最新一期，抓不到就退一期。
 * 退期成功時把「還沒開的那一期」一併回傳，畫面才能誠實說明。
 */
export async function fetchDraw(now = new Date()): Promise<LoadResult | null> {
  const wanted = latestDrawnTerm(now)
  const hit = await fetchTerm(wanted)
  if (hit) return { draw: hit, pendingTerm: null }
  const prev = shiftTerm(wanted, -1)
  const fallback = await fetchTerm(prev)
  return fallback ? { draw: fallback, pendingTerm: wanted } : null
}

// ---------- 內建快照 ----------

/**
 * 打包在 app 裡的最後一道防線：第一次開、又剛好沒網路時至少有東西看。
 * 一定會標成 origin='seed' 顯示「內建」，不會假裝成當期。
 */
export function seedDraw(now = new Date()): Draw | null {
  const wanted = latestDrawnTerm(now)
  const pick = SEED_DRAWS.find(d => d.term === wanted) ?? SEED_DRAWS[0]
  if (!pick) return null
  return { ...pick, origin: 'seed', fetchedAt: '' }
}

// ---------- 快取：一期只變一次，過期點就是下一次開獎 ----------

// v3：從「單一期別」改成「期別 → Draw 的字典」（眼鏡上要能上滑切到上一期，兩期都得留著）。
// **schema 一改就要跳版**——v1→v2 那次忘了跳版，舊快取以舊形狀被讀進來，
// 對獎時 `spcPrizes.includes` 直接炸掉，打到每個從舊版升級上來的使用者（QA.md D-7）。
// 跳版之後舊 key 自然被忽略（連讀都不會讀到），第一次開會重抓一次，不會崩。
const DRAW_KEY = 'eveninvoice.draws.v3'
const LIST_KEY = 'eveninvoice.invoices.v1'
const LANG_KEY = 'eveninvoice.lang.v1'
/** 快取保留幾期。眼鏡只會用到當期＋上一期，多留兩期給手機端往回翻。 */
const CACHE_KEEP = 4

/** SDK 的 KV 只吃字串。 */
export interface Kv {
  setLocalStorage(key: string, value: string): Promise<boolean>
  getLocalStorage(key: string): Promise<string>
}

async function kvGet(kv: Kv, key: string): Promise<string> {
  let raw = ''
  try {
    raw = (await kv.getLocalStorage(key)) ?? ''
  } catch {
    raw = ''
  }
  if (!raw) raw = localStorage.getItem(key) ?? ''
  return raw
}

async function kvSet(kv: Kv, key: string, value: string): Promise<void> {
  try {
    await kv.setLocalStorage(key, value)
  } catch {
    /* 不在 Even app 裡（例如瀏覽器直開）就只留 localStorage 那份 */
  }
  try {
    localStorage.setItem(key, value)
  } catch {
    /* 配額滿了也不該讓對獎中斷 */
  }
}

/**
 * 快取內容一律當成不可信的外來資料驗一次形狀。
 * 光跳 key 版號不夠：以後再改 schema 又忘了跳版時，這裡會讓它安靜地重抓，
 * 而不是把半個舊物件餵進對獎邏輯。
 */
function isDraw(d: unknown): d is Draw {
  const x = d as Draw
  return !!x && typeof x.term === 'string'
    && /^\d{8}$/.test(x.superPrize ?? '')
    && Array.isArray(x.spcPrizes)
    && Array.isArray(x.firstPrizes) && x.firstPrizes.length > 0
    && Array.isArray(x.addSixth)
}

async function readDrawMap(kv: Kv): Promise<Record<string, Draw>> {
  const raw = await kvGet(kv, DRAW_KEY)
  if (!raw) return {}
  const out: Record<string, Draw> = {}
  try {
    const j: unknown = JSON.parse(raw)
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
    const bad: string[] = []
    for (const [term, d] of Object.entries(j as Record<string, unknown>)) {
      if (isDraw(d)) out[term] = { ...d, origin: 'cache' }
      else bad.push(term)
    }
    // 舊版的單筆 schema 會讓每個欄位都變成一個「壞期別」，一次講完就好
    if (bad.length) console.warn('[lottery] 快取格式不符，忽略並重抓:', bad.join(','))
  } catch {
    return {}
  }
  return out
}

/** 讀某一期的快取。 */
export async function readDrawCache(kv: Kv, term: string): Promise<Draw | null> {
  return (await readDrawMap(kv))[term] ?? null
}

/** 讀快取裡最新的一期（全部抓失敗時的降級來源，至少有東西看）。 */
export async function readNewestDrawCache(kv: Kv): Promise<Draw | null> {
  const map = await readDrawMap(kv)
  // 期別碼 yyyMM 是零填補的定長字串，字典序＝時間序
  const newest = Object.keys(map).sort().pop()
  return newest ? map[newest] : null
}

export async function writeDrawCache(kv: Kv, draw: Draw): Promise<void> {
  const map = await readDrawMap(kv)
  map[draw.term] = draw
  const keep = Object.keys(map).sort().slice(-CACHE_KEEP)
  const trimmed: Record<string, Draw> = {}
  for (const t of keep) trimmed[t] = map[t]
  await kvSet(kv, DRAW_KEY, JSON.stringify(trimmed))
}

export async function readInvoices(kv: Kv): Promise<string[]> {
  const raw = await kvGet(kv, LIST_KEY)
  if (!raw) return []
  try {
    const list = JSON.parse(raw)
    return Array.isArray(list) ? list.filter((s: unknown) => typeof s === 'string') : []
  } catch {
    return []
  }
}

export async function writeInvoices(kv: Kv, list: string[]): Promise<void> {
  await kvSet(kv, LIST_KEY, JSON.stringify(list))
}

/**
 * 語言偏好。存的是 `zh` / `en` / `auto` 三種，`auto` 也要存下來——
 * 使用者從英文切回「自動」是一個明確的選擇，不能跟「還沒選過」混為一談。
 */
export async function readLangPref(kv: Kv): Promise<LangPref> {
  const raw = await kvGet(kv, LANG_KEY)
  return isLangPref(raw) ? raw : 'auto'
}

export async function writeLangPref(kv: Kv, pref: LangPref): Promise<void> {
  await kvSet(kv, LANG_KEY, pref)
}
