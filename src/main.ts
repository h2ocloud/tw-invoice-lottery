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
  seedDraw,
  shiftTerm,
  termLabel,
  drawDate,
  claimInfo,
  rocDate,
  type Draw,
} from './lottery'
import { checkAll, parseInvoiceList, formatNumber8, winningTails, TAIL_GAP, type Hit } from './prize'
import { dateTimeText } from './status'

/**
 * EvenInvoice — 對統一發票中獎號碼。
 *
 * 使用情境：眼睛盯在紙本發票上、兩手在翻，中獎號碼掛在視野裡。
 * G2 沒有相機，本來就掃不了條碼——這支 app 從頭到尾就是「把號碼放在你看得到的地方」，
 * 不是缺了掃描功能的對獎 app。
 *
 * v0.2.0 依實機回饋重排資訊層級（理由與取捨寫在 docs/UIUX.md §3）：
 *   第一屏＝**末 3 碼中 200 元的完整集合**（六獎＋增開六獎）。真實動線是先掃末 3 碼，
 *   不是從特別獎一路往下看——六獎中獎組數是 27,000 組，特別獎只有 1 組。
 *   完整 8 碼（特別獎／特獎／頭獎）退到第二層，tap 才看得到。
 *
 * 眼鏡端：tap 換下一張卡、上滑看上一期、下滑回最新一期、double-tap 離開。
 *         全手動不自動輪播——對獎的節奏由手上那疊發票決定，不該由計時器決定。
 * 手機端：換期別、重新抓、貼上自己的發票號碼做比對。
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
  /** true＝行數有剩時插入空行把主體推到畫面正中（只有末 3 碼速查卡要，見 renderBody） */
  spread?: boolean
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
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measureTextWrap(text.slice(0, mid) + '…', INNER_W).lineCount <= maxLines) lo = mid
    else hi = mid - 1
  }
  return text.slice(0, lo).trimEnd() + '…'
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

/**
 * 標題 1 行 + 註腳 1 行之後，號碼最多只剩這麼多行。超過就分卡——
 * **中獎號碼被靜默截斷是這支 app 最嚴重的失效**（使用者會以為自己沒中）。
 * 法規允許頭獎 3~10 組，實務上長年 3 組，但不能賭。
 */
const LINES_PER_CARD = 4
/**
 * 一行排幾組末 3 碼。4 組（最寬 `477` × 4 + 3×60px 間距 = 336px）用掉 560px 的 60%，
 * 一次注視就掃得完；再多會逼眼睛橫向掃描，反而變慢。
 * 4 組 × 4 行 = 一張卡 16 組，超過法規上限（頭獎 10 + 增開六獎 3 = 13），所以實務上不會分卡，
 * 但分卡邏輯還是留著——寧可多一張卡也不能少一個號碼。
 */
const TAILS_PER_LINE = 4

/**
 * ⭐ 第一屏：末 3 碼中 200 元的完整集合。
 *
 * 註腳只講「再比下去還有什麼」，而且要**比號碼那行短**——第一版寫了完整的獎金階梯
 * （`末4碼1千 末5碼4千 末6碼1萬 末7碼4萬`，494px），結果整個畫面最寬最密的一行是註腳，
 * 主角反而被壓下去。階梯搬到頭獎卡（那裡才是真的要一位一位比對的地方）。
 *
 * 防呆（「特別獎末 3 碼也算中」是市面上最普遍的誤解）放在特別獎／特獎卡的註腳，
 * 不放這裡——這張卡列出來的本來就是正確集合，在正確的地方講錯誤只會增加雜訊。
 */
function tailCards(d: Draw): Card[] {
  const { sixth, addSixth } = winningTails(d)
  const rows: Array<{ text: string; count: number }> = []
  for (const r of chunk(sixth, TAILS_PER_LINE)) rows.push({ text: r.join(TAIL_GAP), count: r.length })
  // 增開六獎不是從頭獎衍生的，比再多碼也只有 200 元，所以另起一行標明，不跟六獎混排
  for (const r of chunk(addSixth, TAILS_PER_LINE)) rows.push({ text: `增開  ${r.join(TAIL_GAP)}`, count: r.length })
  if (!rows.length) return []

  const total = sixth.length + addSixth.length
  const pages = chunk(rows, LINES_PER_CARD)
  let seen = 0
  return pages.map(page => {
    const from = seen + 1
    seen += page.reduce((s, r) => s + r.count, 0)
    const range = pages.length > 1 ? `   ${from}-${seen}/${total}` : ''
    return {
      head: `末3碼   200元${range}`,
      lines: page.map(r => r.text),
      foot: '末4~7碼再比 1千~4萬',
      spread: true,
    }
  })
}

function prizeCard(name: string, amountText: string, numbers: string[], foot: string): Card {
  return {
    head: `${name}   ${amountText}`,
    lines: numbers.map(n => formatNumber8(n)),
    foot,
  }
}

function myInvoiceCard(d: Draw): Card {
  if (!hits.length) {
    return {
      head: `我的發票   ${invoices.length} 張`,
      lines: ['這期都沒中'],
      foot: `已比對 ${d.label}`,
    }
  }
  const total = hits.reduce((s, h) => s + h.tier.amount, 0)
  // 6 行配額：標題 1 + 註腳 1，中獎清單最多 4 行，超過就收成一行提示
  const shown = hits.slice(0, 4).map(h => `${formatNumber8(h.invoice)}   ${h.tier.name} ${h.tier.amountText}`)
  if (hits.length > 4) shown[3] = `…還有 ${hits.length - 3} 張`
  return {
    head: `中了 ${hits.length} 張`,
    lines: shown,
    foot: `合計 ${comma(total)} 元`,
  }
}

function firstPrizeCards(d: Draw): Card[] {
  const groups = chunk(d.firstPrizes, LINES_PER_CARD)
  return groups.map((g, i) => {
    const from = i * LINES_PER_CARD + 1
    const range = groups.length > 1 ? `   ${from}-${from + g.length - 1}/${d.firstPrizes.length}` : ''
    return {
      head: `頭獎   20萬${range}`,
      lines: g.map(formatNumber8),
      // 末碼獎金階梯放這張卡：要一位一位往回比對的號碼就在眼前
      foot: '末4碼1千 末5碼4千 末6碼1萬 末7碼4萬',
    }
  })
}

function infoCard(d: Draw): Card {
  const lines: string[] = []
  const c = claimInfo(d)
  lines.push(`開獎 ${rocDate(drawDate(d.term))}`)
  lines.push(`兌領 ${rocDate(c.start)} - ${rocDate(c.end)}${c.exact ? '' : '（推算）'}`)
  lines.push(`下期 ${termLabel(shiftTerm(d.term, 1))}  ${nextDrawText(d.term)}`)
  lines.push(d.origin === 'seed' ? '來源 內建快照（未連線）' : '來源 財政部稅務入口網')
  return { head: `${d.label}   資料`, lines, foot: '' }
}

/**
 * 卡片順序＝資訊層級。第一層是「我中 200 了嗎」，第二層才是完整號碼。
 * 見 docs/UIUX.md §3；v0.1.0 的公告順序（特別獎→特獎→頭獎→六獎）已經廢棄。
 */
function buildCards(): Card[] {
  if (loading) return [{ head: '', lines: ['讀取中獎號碼…'], foot: '' }]
  if (!draw) {
    // 眼鏡上只給「我現在能做什麼」，技術原因留在 console 跟手機那頁——
    // 戴著眼鏡的人對 `Load failed` 這種字串無能為力。
    return [{
      head: '',
      lines: ['讀不到中獎號碼', termError || '連上網路後再開一次'],
      foot: '',
    }]
  }
  const out: Card[] = []
  out.push(...tailCards(draw))
  if (invoices.length) out.push(myInvoiceCard(draw))
  out.push(prizeCard('特別獎', '1,000萬', [draw.superPrize], '8 碼全同 · 末 3 碼不算'))
  // 特獎法規允許 1~3 組（實務上長年 1 組），解析器把抓到的都放進來，一張卡排得下
  out.push(prizeCard('特獎', '200萬', draw.spcPrizes, '8 碼全同 · 末 3 碼不算'))
  out.push(...firstPrizeCards(draw))
  out.push(infoCard(draw))
  return out
}

// ---------- 畫面 ----------

function termPrefix(): string {
  return termOffset === 0 ? '' : termOffset === 1 ? '上期 ' : '舊期 '
}

function renderTopbar() {
  const t = currentTerm()
  const left = t ? termPrefix() + termLabel(t) : ''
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
  const end = rocDate(c.end)
  if (c.state === 'before') return `${rocDate(c.start)} 起可兌領`
  if (c.state === 'expired') return `已逾兌領期 · ${end} 截止`
  if (!c.exact) return `兌領至 ${end}（推算）`
  if (c.daysLeft === 0) return `今天是兌領最後一天 · ${end}`
  if (c.daysLeft <= 30) return `兌領至 ${end} · 剩 ${c.daysLeft} 天`
  return `兌領至 ${end}`
}

function hintText(): string {
  if (loading) return ''
  if (termError) return center(termError)
  if (pendingTerm) return center(`${termLabel(pendingTerm)} 尚未開獎`)
  if (draw?.origin === 'seed') return center('內建快照 · 連上網路後自動更新')
  if (degraded) return center(`離線 · 顯示 ${draw?.label ?? ''} 舊資料`)
  return draw ? center(claimText(draw)) : ''
}

/**
 * 卡片是「標題 / 主體 / 註腳」三段，行數有剩時 `spread` 卡會把空行插在段與段之間，
 * 讓主體那一行剛好落在畫面垂直正中（y≈138-165，576×288 的中線是 144）——
 * 末 3 碼速查卡靠的就是這個落點，眼睛從發票抬起來就對到號碼，不用先找。
 */
function renderBody() {
  const card = cards[cardIndex]
  if (!card) return
  const head = card.head ? [center(card.head)] : []
  const foot = card.foot ? [center(clampLines(card.foot, 1))] : []
  const budget = BODY_LINES - head.length - foot.length
  const mid = card.lines.slice(0, Math.max(1, budget)).map(l => center(clampLines(l, 1)))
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
      if (!res) throw new Error('抓不到開獎資料')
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
  if (!draw) termError = `${termLabel(term)} 查無資料`
  recheck()
  render()
}

// ---------- 手機端 companion ----------

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = `
  <main class="term">
    <div class="row"><span class="brand">EVENINVOICE</span><span id="src" class="dim"></span></div>

    <pre id="mirror" class="mirror"></pre>
    <div id="status" class="status"></div>

    <div class="grid3">
      <button id="prev" class="btn sm">◀ 上期</button>
      <button id="refresh" class="btn sm">重新抓取</button>
      <button id="next" class="btn sm">下期 ▶</button>
    </div>

    <section class="sect">
      <div class="label">我的發票號碼（一行一組，只取 8 位數字）</div>
      <textarea id="list" placeholder="AB-12345678&#10;CD-87654321&#10;24121106" spellcheck="false" inputmode="numeric"></textarea>
      <div class="grid2">
        <button id="save" class="btn sm">存檔並比對</button>
        <button id="clear" class="btn sm">清空</button>
      </div>
      <ul id="hits" class="hits"></ul>
      <p class="note">存在眼鏡 app 的本機儲存，不會上傳。<br>
      眼鏡：tap 換下一張　·　上滑看上一期　·　下滑回最新一期　·　double-tap 離開</p>
    </section>
  </main>
`

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const mirrorEl = el<HTMLPreElement>('mirror')
const statusEl = el<HTMLDivElement>('status')
const srcEl = el<HTMLSpanElement>('src')
const listEl = el<HTMLTextAreaElement>('list')
const hitsEl = el<HTMLUListElement>('hits')
const refreshBtn = el<HTMLButtonElement>('refresh')

/** 手機那頁鏡射眼鏡當下那張卡，調版面時不用一直看模擬器。 */
function mirror() {
  const card = cards[cardIndex]
  mirrorEl.textContent = card
    ? [card.head, ...card.lines, card.foot].filter(Boolean).join('\n')
    : ''
  // 技術性的失敗原因只出現在手機這頁（眼鏡上放的是「怎麼辦」）
  statusEl.textContent = loadError
    ? `抓取失敗：${loadError}`
    : draw ? claimText(draw) : ''
  statusEl.classList.toggle('warn', Boolean(loadError) || (!!draw && claimInfo(draw).state === 'expired'))
  const origin = !draw ? '' : draw.origin === 'remote' ? '線上' : draw.origin === 'cache' ? '快取' : '內建快照'
  srcEl.textContent = draw ? `${termPrefix()}${draw.label} · ${origin}` : loading ? '載入中' : '無資料'
  srcEl.classList.toggle('warn', draw?.origin === 'seed' || (!draw && !loading))
  renderHits()
}

function renderHits() {
  if (!invoices.length) { hitsEl.innerHTML = ''; return }
  const byNumber = new Map(hits.map(h => [h.invoice, h]))
  hitsEl.innerHTML = invoices.map(n => {
    const h = byNumber.get(n)
    return `<li><span class="num">${formatNumber8(n)}</span>` +
      `<span class="${h ? 'win' : 'dim'}">${h ? `${h.tier.name} ${h.tier.amountText}` : '—'}</span></li>`
  }).join('')
}

refreshBtn.addEventListener('click', async () => {
  refreshBtn.disabled = true
  refreshBtn.textContent = '抓取中…'
  await loadBase(true)
  refreshBtn.textContent = '重新抓取'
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

// ---------- 起手 ----------

startClock()
invoices = await readInvoices(bridge)
listEl.value = invoices.join('\n')
await loadBase()
