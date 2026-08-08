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
  writeDrawCache,
  readInvoices,
  writeInvoices,
  seedDraw,
  shiftTerm,
  termLabel,
  type Draw,
} from './lottery'
import { checkAll, parseInvoiceList, formatNumber8, formatTail3, type Hit } from './prize'
import { fetchWeather, weatherText, dateTimeText, type Weather } from './status'

/**
 * EvenInvoice — 對統一發票中獎號碼。
 *
 * 使用情境：眼睛盯在紙本發票上、兩手在翻，中獎號碼掛在視野裡。
 * G2 沒有相機，本來就掃不了條碼——這支 app 從頭到尾就是「把號碼放在你看得到的地方」，
 * 不是缺了掃描功能的對獎 app。
 *
 * 眼鏡端：一次一組號碼，tap 換下一組、上下滑前後翻、double-tap 離開。全手動，不自動輪播——
 *         對獎的節奏由手上那疊發票決定，不該由計時器決定。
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
}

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
/** 手機端手動翻到的期別；null＝跟著自動推算走 */
let viewTerm: string | null = null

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
/** 末 3 碼很短，一行排得下 3 組（3×65 + 2×40 = 275px < 560px）。 */
const TAILS_PER_LINE = 3

function firstPrizeCards(d: Draw): Card[] {
  const groups = chunk(d.firstPrizes, LINES_PER_CARD)
  return groups.map((g, i) => {
    const from = i * LINES_PER_CARD + 1
    const range = groups.length > 1 ? `   ${from}-${from + g.length - 1}/${d.firstPrizes.length}` : ''
    return {
      head: `頭獎   20萬${range}`,
      lines: g.map(formatNumber8),
      foot: '8 碼全同・末 3~7 碼另有獎',
    }
  })
}

/** 二~六獎全部是拿「頭獎」比末 N 碼，所以速查卡掛在頭獎底下而不是自成一套號碼。 */
function tailCard(d: Draw): Card {
  // 組跟組之間拉到 8 格（40px），才明顯大於數字之間的 1 格（5px），不會看成一長串
  const rows = chunk(d.firstPrizes.map(p => formatTail3(p.slice(-3))), TAILS_PER_LINE)
    .map(row => row.join('        '))
  return {
    head: '六獎   200元',
    lines: rows.slice(0, LINES_PER_CARD),
    foot: '末4碼 1千 · 末5碼 4千 · 末6碼 1萬 · 末7碼 4萬',
  }
}

function infoCard(d: Draw): Card {
  const lines: string[] = []
  if (d.claimPeriod) lines.push(`領獎 ${d.claimPeriod}`)
  const upcoming = shiftTerm(d.term, 1)
  lines.push(`下期 ${termLabel(upcoming)}  ${nextDrawText(d.term)}`)
  lines.push(d.origin === 'seed' ? '來源 內建快照（未連線）' : '來源 財政部稅務入口網')
  return { head: `${d.label}   資料`, lines, foot: '' }
}

function buildCards(): Card[] {
  if (loading) return [{ head: '', lines: ['讀取中獎號碼…'], foot: '' }]
  if (!draw) {
    // 眼鏡上只給「我現在能做什麼」，技術原因留在 console 跟手機那頁——
    // 戴著眼鏡的人對 `Load failed` 這種字串無能為力。
    return [{
      head: '',
      lines: ['讀不到中獎號碼', viewTerm ? `${termLabel(viewTerm)} 查無資料` : '連上網路後再開一次'],
      foot: '',
    }]
  }
  const out: Card[] = []
  if (invoices.length) out.push(myInvoiceCard(draw))
  out.push(prizeCard('特別獎', '1,000萬', [draw.superPrize], '8 碼全同'))
  // 特獎法規允許 1~3 組（實務上長年 1 組），解析器把抓到的都放進來，一張卡排得下
  out.push(prizeCard('特獎', '200萬', draw.spcPrizes, '8 碼全同'))
  out.push(...firstPrizeCards(draw))
  out.push(tailCard(draw))
  if (draw.addSixth.length) {
    out.push({
      head: '增開六獎   200元',
      lines: [draw.addSixth.map(formatTail3).join('        ')],
      foot: '末 3 碼相同',
    })
  }
  out.push(infoCard(draw))
  return out
}

// ---------- 畫面 ----------

let weather: Weather | null = null

function renderTopbar() {
  const term = draw ? draw.label : viewTerm ? termLabel(viewTerm) : ''
  const w = weatherText(weather)
  const left = [w, term].filter(Boolean).join('  ')
  const mid = cards.length > 1 ? `${cardIndex + 1}/${cards.length}` : ''
  push(5, 'topbar', threeUp(left, mid, dateTimeText()))
}

/**
 * 底部只放「這份資料可不可信」的狀態，沒事就空著——常駐的操作提示會一直吃版面。
 * 只有真的抓失敗才提示；快取命中同一期是設計上的正常路徑（開獎資料一期只變一次），
 * 每次開都跳「使用快取」等於在正常情況下喊狼來了。
 */
function hintText(): string {
  if (loading) return ''
  if (pendingTerm) return center(`${termLabel(pendingTerm)} 尚未開獎`)
  if (draw?.origin === 'seed') return center('內建快照 · 連上網路後自動更新')
  if (degraded) return center(`離線 · 顯示 ${draw?.label ?? ''} 舊資料`)
  return ''
}

function renderBody() {
  const card = cards[cardIndex]
  if (!card) return
  const budget = BODY_LINES - (card.head ? 1 : 0) - (card.foot ? 1 : 0)
  const lines = [
    ...(card.head ? [center(card.head)] : []),
    ...card.lines.slice(0, Math.max(1, budget)).map(l => center(clampLines(l, 1))),
    ...(card.foot ? [center(clampLines(card.foot, 1))] : []),
  ]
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

// ---------- 頂列時鐘／天氣 ----------

function startStatus() {
  fetchWeather().then(w => { weather = w; renderTopbar() })
  // 對齊分鐘邊界再每分鐘跳一次，省得整分鐘沒到就重畫
  const toNextMinute = 60_000 - (Date.now() % 60_000)
  window.setTimeout(() => {
    renderTopbar()
    window.setInterval(renderTopbar, 60_000)
  }, toNextMinute)
  window.setInterval(() => fetchWeather().then(w => { if (w) { weather = w; renderTopbar() } }), 30 * 60_000)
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
  if (sysType === OsEventTypeList.SCROLL_TOP_EVENT || textType === OsEventTypeList.SCROLL_TOP_EVENT) { step(-1); return }
  if (sysType === OsEventTypeList.SCROLL_BOTTOM_EVENT || textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) { step(1); return }
  if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) { step(1); return }
  if (sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
    render()
    // 回到前景時順手看一下是不是已經跳到下一期了（開獎日過了才會成立）
    if (!viewTerm && draw && draw.term !== latestDrawnTerm()) void load()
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

/**
 * 取資料的順序：快取（同一期就直接用，開獎資料一期只變一次）→ 連線抓 → 內建快照。
 * 任何一層成功都會立刻出畫面，不會停在「讀取中」。
 */
async function load(force = false) {
  loading = true
  loadError = ''
  degraded = false
  render()

  const wanted = viewTerm ?? latestDrawnTerm()
  const cached = await readDrawCache(bridge)
  if (!force && cached && cached.term === wanted) {
    draw = cached
    pendingTerm = null
    loading = false
    recheck()
    render()
    console.log('[load] cache hit', cached.term)
    return
  }

  try {
    if (viewTerm) {
      const one = await fetchTerm(viewTerm)
      if (!one) throw new Error(`${termLabel(viewTerm)} 查無資料`)
      draw = one
      pendingTerm = null
    } else {
      const res = await fetchDraw()
      if (!res) throw new Error('抓不到開獎資料')
      draw = res.draw
      pendingTerm = res.pendingTerm
      await writeDrawCache(bridge, res.draw)
    }
    console.log('[load] fetched', draw.term, 'pending=', pendingTerm)
  } catch (err) {
    console.warn('[load] fetch failed:', err)
    loadError = err instanceof Error ? err.message : String(err)
    // 有快取就用快取（就算不是想看的那期，也比空白畫面有用），否則退到內建快照
    draw = cached ?? seedDraw()
    pendingTerm = null
    degraded = draw !== null
  }

  loading = false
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
      眼鏡：tap 換下一組　·　上下滑前後翻　·　double-tap 離開</p>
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
    : cards.length > 1 ? `${cardIndex + 1} / ${cards.length}` : ''
  statusEl.classList.toggle('warn', Boolean(loadError))
  const origin = !draw ? '' : draw.origin === 'remote' ? '線上' : draw.origin === 'cache' ? '快取' : '內建快照'
  srcEl.textContent = draw ? `${draw.label} · ${origin}` : loading ? '載入中' : '無資料'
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
  await load(true)
  refreshBtn.textContent = '重新抓取'
  refreshBtn.disabled = false
})

for (const [id, delta] of [['prev', -1], ['next', 1]] as const) {
  el<HTMLButtonElement>(id).addEventListener('click', () => {
    const base = viewTerm ?? draw?.term ?? latestDrawnTerm()
    const target = shiftTerm(base, delta)
    // 往後翻超過最新一期就交還給自動推算，不要停在還沒開獎的空期別
    viewTerm = target > latestDrawnTerm() ? null : target
    cardIndex = 0
    void load(true)
  })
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

startStatus()
invoices = await readInvoices(bridge)
listEl.value = invoices.join('\n')
await load()
