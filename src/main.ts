import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { getTextWidth, measureTextWrap } from '@evenrealities/pretext'
import {
  fetchTerm,
  fetchDraw,
  latestDrawnTerm,
  nextDrawText,
  readDrawCache,
  readNewestDrawCache,
  writeDrawCache,
  readInvoices,
  writeInvoices,
  readLangPref,
  writeLangPref,
  seedDraw,
  shiftTerm,
  termLabel,
  drawDate,
  claimInfo,
  dateText,
  type Draw,
} from './lottery'
import { checkAll, parseInvoiceList, formatNumber8, type Hit } from './prize'
import { numberTable, ladderRows } from './layout'
import { dateTimeText } from './status'
import { t, setLang, resolveLang, langFromQuery, type LangPref } from './i18n'

/**
 * TW Invoice Lottery — 對統一發票中獎號碼。
 *
 * 使用情境：眼睛盯在紙本發票上、兩手在翻，中獎號碼掛在視野裡。
 * G2 沒有相機，本來就掃不了條碼——這支 app 從頭到尾就是「把號碼放在你看得到的地方」，
 * 不是缺了掃描功能的對獎 app。
 *
 * 第一屏＝**完整號碼表**，長得像財政部官網那張對獎表（v0.3.0 推翻了 v0.2.0 的末 3 碼速查表）：
 *
 *   特別獎  1000萬   38548029                                 ← 8 碼全同才中，不隔
 *   特獎    200萬    10138845
 *   頭獎    20萬     24121 106    28589 937    83663 333       ← 末 3 碼可單獨比對，隔一格
 *
 * v0.4.0 的修正：**末 3 碼那格空白是語意標記，不是排版風格。**
 * 它只出現在「末 3 碼真的可以單獨拿去比」的獎項上（頭獎末 3 碼相同＝六獎 200 元）。
 * 特別獎與特獎必須 8 碼全同，加空白等於用版面暗示一種不存在的比對方式。
 * v0.3.0 為了「一致」全部隔開，是把一個有意義的區別抹掉——完整理由見 docs/UIUX.md §3.4。
 *
 * 眼鏡端：tap 換下一張卡、上滑看上一期、下滑回最新一期、double-tap 離開。
 *         全手動不自動輪播——對獎的節奏由手上那疊發票決定，不該由計時器決定。
 * 手機端：換期別、重新抓、貼上自己的發票號碼做比對、切語言。
 *
 * v0.5.0 補上中英雙語（`app.json` 從首版就宣告支援 en，但畫面一直只有中文）。
 * 換語言不是換字串而已——英文同一句話常常長 1.5~2 倍，每個畫面的換行都要重算，
 * 所以字串表（`i18n.ts`）與寬度測試（`logic_test.mjs` 的英文段）是一起做的。
 */

// ---------- G2 幾何：576×288、LVGL 行高 27px、字級不可調 ----------

const SCREEN_W = 576
const SCREEN_H = 288
const LINE_H = 27
const PAD = 8
const INNER_W = SCREEN_W - 2 * PAD                  // 560
const TOPBAR_H = LINE_H + 2 * 6                     // 39：不足一行高會冒出 LVGL 捲軸
const HINT_H = 40                                   // 27 + padding 餘裕
const BODY_Y = 4 + TOPBAR_H + 6                     // 49
const BODY_H = SCREEN_H - HINT_H - BODY_Y           // 199
const BODY_LINES = Math.floor((BODY_H - 2 * PAD - 4) / LINE_H)  // 6

// ---------- 狀態 ----------

/** 一張卡＝一組要看的東西。標題、主體（號碼）、註腳，三段各自可空。 */
interface Card {
  head: string
  lines: string[]
  foot: string
  /** true＝行數有剩時插入空行，讓主體與標題／註腳拉開（見 renderBody） */
  spread?: boolean
  /**
   * true＝`lines` 已經是排好欄位的表格，整塊共用同一個縮排。
   * 逐行置中會把每一列各自推到中間，欄就對不齊了——表格必須整塊一起移。
   */
  table?: boolean
}

/** offset 0 那一期的期別碼。可能不是推算值——推算的那期還沒公告時會退一期。 */
let baseTerm = ''
/** 現在看的是往回第幾期。0＝最新。眼鏡上限 1（見 MAX_BACK），手機可以再往回。 */
let termOffset = 0
/** 這次 session 已經載進來的期別 */
const loaded: Record<string, Draw> = {}
/** 同一期別的併發抓取共用一個 promise（預抓上一期與使用者上滑會撞在一起） */
const inflight: Record<string, Promise<Draw | null>> = {}

let draw: Draw | null = null
/** 推算出來「應該開了但抓不到」的那一期；null＝顯示的就是最新一期 */
let pendingTerm: string | null = null
let invoices: string[] = []
let hits: Hit[] = []
let cards: Card[] = []
let cardIndex = 0
let loading = true
let loadError = ''
/** 這次真的連不上、只能拿舊資料頂著。快取命中同一期是正常路徑，不算降級。 */
let degraded = false
/** 切到某一期但那期抓不到（例如太舊、公告頁已下架） */
let termError = ''

const bridge = await waitForEvenAppBridge()

const topbar = new TextContainerProperty({
  xPosition: 0, yPosition: 4, width: SCREEN_W, height: TOPBAR_H,
  borderWidth: 0, borderColor: 5, paddingLength: 6,
  containerID: 5, containerName: 'topbar', content: '', isEventCapture: 0,
})

const body = new TextContainerProperty({
  xPosition: 0, yPosition: BODY_Y, width: SCREEN_W, height: BODY_H,
  borderWidth: 0, borderColor: 5, paddingLength: PAD,
  containerID: 1, containerName: 'body', content: '', isEventCapture: 1,
})

const hint = new TextContainerProperty({
  xPosition: 0, yPosition: SCREEN_H - HINT_H, width: SCREEN_W, height: HINT_H,
  borderWidth: 0, borderColor: 5, paddingLength: 4,
  containerID: 2, containerName: 'hint', content: '', isEventCapture: 0,
})

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 3, textObject: [topbar, body, hint], imageObject: [] }),
)
if (created !== 0) console.error('createStartUpPageContainer failed:', created)

// ---------- 排版：只有文字容器，版面全靠字元本身排 ----------

const SPACE_W = getTextWidth(' ')

function lineCount(text: string): number {
  return text.split('\n').reduce((n, l) => n + (l ? measureTextWrap(l, INNER_W).lineCount : 1), 0)
}

/** 前導空白置中（LVGL 沒有 text-align，實測前導空白會被保留）。 */
function center(line: string, inner = INNER_W): string {
  if (!line) return ''
  const pad = Math.max(0, Math.round((inner - getTextWidth(line)) / 2 / SPACE_W))
  return ' '.repeat(pad) + line
}

/**
 * 整塊置中：所有列共用同一個縮排（用最寬那一列算），欄位才不會因為逐行置中而錯開。
 * 空字串保持空的，不要塞出一行只有空白的內容（LVGL 會把它算進捲動高度）。
 */
function centerBlock(lines: string[]): string[] {
  const widest = Math.max(0, ...lines.map(getTextWidth))
  const pad = ' '.repeat(Math.max(0, Math.round((INNER_W - widest) / 2 / SPACE_W)))
  return lines.map(l => (l ? pad + l : l))
}

/**
 * 用前導空行把整段推到區塊中央（LVGL 沒有垂直對齊）。
 * 餘數往下取（ceil 不是 floor）：G2 的舒適視區偏下，內容置中偏上會逼人把眼睛往上抬。
 * 行數用滿時 blanks=0，不會溢出容器。
 */
function vcenter(text: string): string {
  const blanks = Math.max(0, Math.ceil((BODY_LINES - lineCount(text)) / 2))
  return '\n'.repeat(blanks) + text
}

/** 超出行數配額就二分法截斷，寧可少字也不要溢出容器（溢出＝角落長出 LVGL 捲軸）。 */
function clampLines(text: string, maxLines: number): string {
  if (!text || measureTextWrap(text, INNER_W).lineCount <= maxLines) return text
  const dots = t('ellipsis')
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measureTextWrap(text.slice(0, mid) + dots, INNER_W).lineCount <= maxLines) lo = mid
    else hi = mid - 1
  }
  return text.slice(0, lo).trimEnd() + dots
}

/**
 * 一行三段：左、中、右。容器不能疊層，所以三段靠空白排在同一行。
 * 填滿到容器邊會被擠成兩行並長出捲軸，所以先留兩格餘裕；擠不下時中間那段讓位。
 */
function threeUp(left: string, mid: string, right: string): string {
  const inner = INNER_W - Math.ceil(SPACE_W * 2)
  const [lw, mw, rw] = [left, mid, right].map(getTextWidth)
  if (lw + mw + rw + SPACE_W * 2 > inner) {
    const gap = Math.max(1, Math.round((inner - lw - rw) / SPACE_W))
    return left + ' '.repeat(gap) + right
  }
  const midStart = (inner - mw) / 2
  const gap1 = Math.max(1, Math.round((midStart - lw) / SPACE_W))
  const gap2 = Math.max(1, Math.round((inner - midStart - mw - rw) / SPACE_W))
  return left + ' '.repeat(gap1) + mid + ' '.repeat(gap2) + right
}

// ---------- 送畫面：內容沒變就不重送，省 BLE 頻寬 ----------

const sent: Record<number, string> = {}
let queue: Promise<unknown> = Promise.resolve()

function push(containerID: 1 | 2 | 5, containerName: string, content: string) {
  if (sent[containerID] === content) return
  sent[containerID] = content
  queue = queue.then(() =>
    bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID, containerName, content })),
  ).catch(err => console.error('textContainerUpgrade failed:', err))
}

// ---------- 卡片 ----------

/** 獎金合計用的千分位，眼鏡字型印得出逗號。 */
function comma(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ---------- ⭐ 第一屏：完整號碼表 ----------

/** 一張卡的號碼列上限＝6 行配額扣掉註腳 1 行。 */
const ROWS_PER_CARD = BODY_LINES - 1

/**
 * ⭐ 完整號碼表，排版本身在 `layout.ts`（那裡有測試守著寬度與「一個號碼都不漏」）。
 * 這裡只負責把列切成卡片，並決定每一頁的註腳。
 */
function numberTableCards(d: Draw): Card[] {
  return chunk(numberTable(d, INNER_W), ROWS_PER_CARD).map(page => ({
    head: '',
    lines: page.map(r => r.text),
    // 「特別獎末 3 碼也算中」是市面上最普遍的誤解。v0.4.0 起版面自己就講對了
    // （這兩個獎的號碼不隔末 3 碼），註腳的角色從「滅火」變成「印證」——
    // 讀者看到 38548029 沒有空白、註腳說要 8 碼全同，兩邊互相確認。
    // 只有頭獎的續頁講的是另一件事：那裡末 3 碼真的算。
    foot: page.some(r => r.exact) ? t('foot.exact') : t('foot.first'),
    spread: true,
    table: true,
  }))
}

/** 末碼獎金階梯自己一張卡（v0.2.0 是第一屏的註腳，把主角壓下去了，見 QA.md D-10）。 */
function ladderCard(): Card {
  return {
    head: t('ladder.head'),
    lines: ladderRows(),
    foot: t('ladder.foot'),
    spread: true,
    table: true,
  }
}

function myInvoiceCard(d: Draw): Card {
  if (!hits.length) {
    return {
      head: t('my.head', invoices.length),
      lines: [t('my.none')],
      foot: t('my.checked', termLabel(d.term)),
    }
  }
  const total = hits.reduce((s, h) => s + h.tier.amount, 0)
  // 6 行配額：標題 1 + 註腳 1，中獎清單最多 4 行，超過就收成一行提示
  // 號碼排版跟著中的那個獎走：中特別獎／特獎的印連續 8 碼，跟號碼表上那一列長得一模一樣。
  // 同一串數字在同一支 app 裡出現兩種形狀，等於自己拆自己的招牌（v0.4.0）。
  const shown = hits.slice(0, 4).map(h => `${formatNumber8(h.invoice, !h.tier.exact)}   ${h.tier.name} ${h.tier.amountText}`)
  if (hits.length > 4) shown[3] = t('my.more', hits.length - 3)
  return {
    head: hits.length === 1 ? t('my.wins1') : t('my.wins', hits.length),
    lines: shown,
    foot: t('my.total', comma(total)),
  }
}

function infoCard(d: Draw): Card {
  const lines: string[] = []
  const c = claimInfo(d)
  lines.push(t('info.drawn', dateText(drawDate(d.term))))
  lines.push(t(c.exact ? 'info.claim' : 'info.claimEst', dateText(c.start), dateText(c.end)))
  lines.push(t('info.next', termLabel(shiftTerm(d.term, 1)), nextDrawText(d.term)))
  lines.push(t(d.origin === 'seed' ? 'info.srcSeed' : 'info.srcRemote'))
  return { head: t('info.head', termLabel(d.term)), lines, foot: '' }
}

/**
 * 卡片順序＝資訊層級。第一屏就是完整號碼表（v0.3.0 的核心改動，見 docs/UIUX.md §3）；
 * 衍生規則（末碼階梯）跟自己的發票排在後面，因為它們都不是「拿發票在比」的那一刻要看的東西。
 */
function buildCards(): Card[] {
  if (loading) return [{ head: '', lines: [t('load.loading')], foot: '' }]
  if (!draw) {
    // 眼鏡上只給「我現在能做什麼」，技術原因留在 console 跟手機那頁——
    // 戴著眼鏡的人對 `Load failed` 這種字串無能為力。
    return [{
      head: '',
      lines: [t('load.failTitle'), termError || t('load.failHint')],
      foot: '',
    }]
  }
  const out: Card[] = []
  out.push(...numberTableCards(draw))
  if (invoices.length) out.push(myInvoiceCard(draw))
  out.push(ladderCard())
  out.push(infoCard(draw))
  return out
}

// ---------- 畫面 ----------

function termPrefix(): string {
  return termOffset === 0 ? '' : t(termOffset === 1 ? 'term.prev' : 'term.old')
}

function renderTopbar() {
  const term = currentTerm()
  const left = term ? termPrefix() + termLabel(term) : ''
  const mid = cards.length > 1 ? `${cardIndex + 1}/${cards.length}` : ''
  push(5, 'topbar', threeUp(left, mid, dateTimeText()))
}

/**
 * 兌領期是這支 app 唯一「會過期」的資訊，所以常駐在底線。
 *
 * v0.1.0 的底線平常是空的（怕常駐提示吃版面），但實際上「上一期還能不能領」
 * 正是使用者翻到上一期時唯一要問的問題，空著等於把問題丟回去給人。
 * 調研過的對獎 app／官網全部只印靜態日期區間，沒有一家做倒數——這是這裡刻意做的差異。
 */
function claimText(d: Draw): string {
  const c = claimInfo(d)
  const end = dateText(c.end)
  if (c.state === 'before') return t('claim.from', dateText(c.start))
  if (c.state === 'expired') return t('claim.expired', end)
  if (!c.exact) return t('claim.byEst', end)
  if (c.daysLeft === 0) return t('claim.last', end)
  if (c.daysLeft <= 30) return t('claim.byDays', end, c.daysLeft)
  return t('claim.by', end)
}

function hintText(): string {
  if (loading) return ''
  if (termError) return center(termError)
  if (pendingTerm) return center(t('hint.pending', termLabel(pendingTerm)))
  if (draw?.origin === 'seed') return center(t('hint.seed'))
  if (degraded) return center(t('hint.offline', draw ? termLabel(draw.term) : ''))
  return draw ? center(claimText(draw)) : ''
}

/**
 * 卡片是「標題 / 主體 / 註腳」三段，行數有剩時 `spread` 卡會把空行插在段與段之間，
 * 讓主體落在畫面垂直正中（576×288 的中線是 144）——眼睛從發票抬起來就對到號碼，不用先找。
 *
 * `table` 卡的主體整塊共用一個縮排；其餘卡片逐行置中。
 */
function renderBody() {
  const card = cards[cardIndex]
  if (!card) return
  const head = card.head ? [center(card.head)] : []
  const foot = card.foot ? [center(clampLines(card.foot, 1))] : []
  const budget = BODY_LINES - head.length - foot.length
  const body = card.lines.slice(0, Math.max(1, budget)).map(l => clampLines(l, 1))
  const mid = card.table ? centerBlock(body) : body.map(l => center(l))
  const lines = [...head, ...mid, ...foot]
  if (card.spread) {
    let spare = BODY_LINES - lines.length
    if (spare > 0 && head.length) { lines.splice(head.length, 0, ''); spare-- }
    if (spare > 0 && foot.length) lines.splice(lines.length - foot.length, 0, '')
  }
  push(1, 'body', vcenter(lines.join('\n')))
}

function render() {
  cards = buildCards()
  if (cardIndex >= cards.length) cardIndex = 0
  renderBody()
  renderTopbar()
  push(2, 'hint', hintText())
  mirror()
}

function step(delta: number) {
  if (cards.length < 2) return
  cardIndex = (cardIndex + delta + cards.length) % cards.length
  render()
}

// ---------- 頂列時鐘 ----------

function startClock() {
  // 對齊分鐘邊界再每分鐘跳一次，省得整分鐘沒到就重畫
  const toNextMinute = 60_000 - (Date.now() % 60_000)
  window.setTimeout(() => {
    renderTopbar()
    window.setInterval(renderTopbar, 60_000)
  }, toNextMinute)
}

// ---------- 眼鏡事件 ----------

function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  // CLICK_EVENT 是 0，protobuf 省略零值欄位 → 預設值要在信封存在的前提下才補
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)

  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1); return
  }
  // 上下滑改成換期別（v0.1.0 是反向翻卡，跟 tap 重複）。卡在 tap 那一軸、期別在滑那一軸，
  // 兩軸正交才不會「翻一翻不知道自己在哪一期」。
  if (sysType === OsEventTypeList.SCROLL_TOP_EVENT || textType === OsEventTypeList.SCROLL_TOP_EVENT) { void goTerm(1); return }
  if (sysType === OsEventTypeList.SCROLL_BOTTOM_EVENT || textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) { void goTerm(-1); return }
  if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) { step(1); return }
  if (sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
    render()
    // 回到前景時順手看一下是不是已經跳到下一期了（開獎日過了才會成立）
    if (termOffset === 0 && baseTerm && baseTerm !== latestDrawnTerm()) void loadBase()
    return
  }
  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) cleanup()
})

let cleanedUp = false
function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  unsubscribe()
}
window.addEventListener('beforeunload', cleanup)

// ---------- 載入 ----------

function recheck() {
  hits = draw ? checkAll(invoices, draw) : []
}

function currentTerm(): string {
  return baseTerm ? shiftTerm(baseTerm, -termOffset) : ''
}

/**
 * 抓某一期（記憶體 → 快取 → 連線）。同一期的併發呼叫共用一個 promise：
 * 背景預抓上一期跟使用者上滑很容易撞在一起，抓兩次是白費頻寬。
 */
function ensureTerm(term: string, force = false): Promise<Draw | null> {
  if (!force && loaded[term]) return Promise.resolve(loaded[term])
  const existing = inflight[term]
  if (existing) return existing
  const job = (async () => {
    const cached = force ? null : await readDrawCache(bridge, term)
    if (cached) return (loaded[term] = cached)
    const got = await fetchTerm(term)
    if (got) {
      loaded[term] = got
      await writeDrawCache(bridge, got)
      return got
    }
    const fallback = await readDrawCache(bridge, term)
    return fallback ? (loaded[term] = fallback) : null
  })().finally(() => { delete inflight[term] })
  inflight[term] = job
  return job
}

/**
 * 載入 offset 0（最新一期）。順序：快取（同一期就直接用，開獎資料一期只變一次）
 * → 連線抓 → 任一期的舊快取 → 內建快照。任何一層成功都會立刻出畫面。
 */
async function loadBase(force = false) {
  loading = true
  loadError = ''
  degraded = false
  termError = ''
  render()

  const wanted = latestDrawnTerm()
  const cached = force ? null : await readDrawCache(bridge, wanted)
  if (cached) {
    baseTerm = wanted
    pendingTerm = null
    loaded[wanted] = cached
    console.log('[load] cache hit', wanted)
  } else {
    try {
      const res = await fetchDraw()
      if (!res) throw new Error(t('err.fetch'))
      baseTerm = res.draw.term
      pendingTerm = res.pendingTerm
      loaded[baseTerm] = res.draw
      await writeDrawCache(bridge, res.draw)
      console.log('[load] fetched', baseTerm, 'pending=', pendingTerm)
    } catch (err) {
      console.warn('[load] fetch failed:', err)
      loadError = err instanceof Error ? err.message : String(err)
      // 有快取就用（就算不是想看的那期，也比空白畫面有用），否則退到內建快照
      const fallback = (await readNewestDrawCache(bridge)) ?? seedDraw()
      pendingTerm = null
      degraded = fallback !== null
      baseTerm = fallback?.term ?? ''
      if (fallback) loaded[fallback.term] = fallback
    }
  }

  termOffset = 0
  cardIndex = 0
  draw = loaded[currentTerm()] ?? null
  loading = false
  recheck()
  render()
  void prefetchPrev()
}

/** 背景先把上一期抓進來，使用者上滑時才是瞬間切換而不是等網路。 */
async function prefetchPrev() {
  if (!baseTerm || degraded) return
  const prev = shiftTerm(baseTerm, -1)
  if (loaded[prev]) return
  await ensureTerm(prev)
}

/** 眼鏡上最多退到上一期：再往前的期別都已過兌領期，看了也不能領（docs/SA.md §4）。 */
const MAX_BACK = 1

/**
 * 換期別。`delta` +1＝往回一期、-1＝往新一期。
 * 上限只擋眼鏡自己往回的方向；手機端翻得比較深時，下滑一樣能一期一期走回最新。
 */
async function goTerm(delta: number) {
  const target = termOffset + delta
  if (target < 0) return
  if (delta > 0 && target > Math.max(MAX_BACK, termOffset)) return
  await setOffset(target)
}

async function setOffset(offset: number) {
  if (!baseTerm) return
  const term = shiftTerm(baseTerm, -offset)
  termOffset = offset
  cardIndex = 0
  termError = ''
  if (!loaded[term]) {
    loading = true
    draw = null
    render()
    await ensureTerm(term)
    loading = false
  }
  draw = loaded[term] ?? null
  if (!draw) termError = t('err.noTerm', termLabel(term))
  recheck()
  render()
}

// ---------- 手機端 companion ----------

const app = document.querySelector<HTMLDivElement>('#app')!
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

// 換語言要整頁重掛（標籤、按鈕、提示全在字串表裡），所以這些是 let 不是 const。
let mirrorEl!: HTMLPreElement
let statusEl!: HTMLDivElement
let srcEl!: HTMLSpanElement
let listEl!: HTMLTextAreaElement
let hitsEl!: HTMLUListElement
let refreshBtn!: HTMLButtonElement

/**
 * 手機那頁整頁重掛＋重綁事件。
 * 只改 textContent 的話，每加一個字串就要多記得改一處；重掛只有一份真相（模板本身）。
 * 使用者輸入中的內容由 `invoices` 帶回來，不會因為換語言而掉字。
 */
function mountApp() {
  app.innerHTML = `
  <main class="term">
    <div class="row"><span class="brand">TW INVOICE LOTTERY</span><span id="src" class="dim"></span></div>

    <pre id="mirror" class="mirror"></pre>
    <div id="status" class="status"></div>

    <div class="grid3">
      <button id="prev" class="btn sm">${t('ui.prev')}</button>
      <button id="refresh" class="btn sm">${t('ui.refresh')}</button>
      <button id="next" class="btn sm">${t('ui.next')}</button>
    </div>

    <section class="sect">
      <div class="label">${t('ui.listLabel')}</div>
      <textarea id="list" placeholder="AB-12345678&#10;CD-87654321&#10;24121106" spellcheck="false" inputmode="numeric"></textarea>
      <div class="grid2">
        <button id="save" class="btn sm">${t('ui.save')}</button>
        <button id="clear" class="btn sm">${t('ui.clear')}</button>
      </div>
      <ul id="hits" class="hits"></ul>
      <p class="note">${t('ui.note1')}<br>${t('ui.note2')}</p>
    </section>

    <section class="sect">
      <div class="label">${t('ui.lang')}</div>
      <div class="grid3">
        <button id="lang-zh" class="btn sm${langPref === 'zh' ? ' on' : ''}">中文</button>
        <button id="lang-en" class="btn sm${langPref === 'en' ? ' on' : ''}">English</button>
        <button id="lang-auto" class="btn sm${langPref === 'auto' ? ' on' : ''}">${t('ui.langAuto')}</button>
      </div>
    </section>
  </main>
`
  mirrorEl = el<HTMLPreElement>('mirror')
  statusEl = el<HTMLDivElement>('status')
  srcEl = el<HTMLSpanElement>('src')
  listEl = el<HTMLTextAreaElement>('list')
  hitsEl = el<HTMLUListElement>('hits')
  refreshBtn = el<HTMLButtonElement>('refresh')
  listEl.value = invoices.join('\n')

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true
    refreshBtn.textContent = t('ui.refreshing')
    await loadBase(true)
    refreshBtn.textContent = t('ui.refresh')
    refreshBtn.disabled = false
  })

  // 手機端不受 MAX_BACK 限制（要查更舊的期別是在手機上做的事，不是戴著眼鏡做的事）
  for (const [id, delta] of [['prev', 1], ['next', -1]] as const) {
    el<HTMLButtonElement>(id).addEventListener('click', () => { void setOffset(Math.max(0, termOffset + delta)) })
  }

  el<HTMLButtonElement>('save').addEventListener('click', async () => {
    invoices = parseInvoiceList(listEl.value)
    await writeInvoices(bridge, invoices)
    listEl.value = invoices.join('\n')
    cardIndex = 0
    recheck()
    render()
  })

  el<HTMLButtonElement>('clear').addEventListener('click', async () => {
    invoices = []
    hits = []
    listEl.value = ''
    await writeInvoices(bridge, [])
    cardIndex = 0
    render()
  })

  for (const pref of ['zh', 'en', 'auto'] as const) {
    el<HTMLButtonElement>(`lang-${pref}`).addEventListener('click', () => { void applyLangPref(pref) })
  }
}

/** 手機那頁鏡射眼鏡當下那張卡，調版面時不用一直看模擬器。 */
function mirror() {
  const card = cards[cardIndex]
  mirrorEl.textContent = card
    ? [card.head, ...card.lines, card.foot].filter(Boolean).join('\n')
    : ''
  // 技術性的失敗原因只出現在手機這頁（眼鏡上放的是「怎麼辦」）
  statusEl.textContent = loadError
    ? t('ui.fetchFail', loadError)
    : draw ? claimText(draw) : ''
  statusEl.classList.toggle('warn', Boolean(loadError) || (!!draw && claimInfo(draw).state === 'expired'))
  const origin = !draw ? '' : t(draw.origin === 'remote' ? 'ui.srcRemote' : draw.origin === 'cache' ? 'ui.srcCache' : 'ui.srcSeed')
  srcEl.textContent = draw
    ? `${termPrefix()}${termLabel(draw.term)} · ${origin}`
    : t(loading ? 'ui.loading' : 'ui.nodata')
  srcEl.classList.toggle('warn', draw?.origin === 'seed' || (!draw && !loading))
  renderHits()
}

function renderHits() {
  if (!invoices.length) { hitsEl.innerHTML = ''; return }
  const byNumber = new Map(hits.map(h => [h.invoice, h]))
  hitsEl.innerHTML = invoices.map(n => {
    const h = byNumber.get(n)
    // 沒中的號碼一律隔開末 3 碼：那是使用者下一步會去比的地方（頭獎末 3 碼＝200 元）
    return `<li><span class="num">${formatNumber8(n, !h?.tier.exact)}</span>` +
      `<span class="${h ? 'win' : 'dim'}">${h ? `${h.tier.name} ${h.tier.amountText}` : '—'}</span></li>`
  }).join('')
}

// ---------- 語言 ----------

let langPref: LangPref = 'auto'

/**
 * 切語言＝改偏好、重掛手機頁、重畫眼鏡。
 * `?lang=` 在的時候仍然存偏好（使用者按了就是按了），只是這個 session 的顯示由 query 決定。
 */
async function applyLangPref(pref: LangPref) {
  langPref = pref
  await writeLangPref(bridge, pref)
  setLang(langFromQuery() ?? resolveLang(pref))
  document.documentElement.lang = resolveLang(pref) === 'en' ? 'en' : 'zh-Hant'
  mountApp()
  render()
}

// ---------- 起手 ----------

langPref = await readLangPref(bridge)
setLang(langFromQuery() ?? resolveLang(langPref))
document.documentElement.lang = langFromQuery() === 'en' || resolveLang(langPref) === 'en' ? 'en' : 'zh-Hant'

startClock()
invoices = await readInvoices(bridge)
mountApp()
await loadBase()
