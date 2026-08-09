/**
 * 中獎號碼表的排版。
 *
 * 抽成獨立模組的理由：這裡是 v0.3.0 唯一「算得出對錯」的地方——
 * 一列會不會超過 560px、10 組頭獎會不會少印一個。這兩件事必須有測試守著
 * （`logic_test.mjs`），而 `main.ts` 綁死 SDK 與 DOM，在 node 裡跑不起來。
 * 所以這支只依賴 `@evenrealities/pretext`（純量測），不碰畫面也不碰 SDK。
 */

import { getTextWidth } from '@evenrealities/pretext'
import { formatNumber8 } from './prize'
import { t } from './i18n'
import type { Draw } from './lottery'

const SPACE_W = getTextWidth(' ')

/**
 * 號碼與號碼之間的欄距。
 *
 * 這是兩層分隔中的「外層」：號碼**內部**（末 3 碼之前）只有 1 格空白＝5px，
 * 外層 30px＝6 倍。差距夠大，眼睛才會先把一組 8 碼收成一個整體，再看到組與組的邊界；
 * 兩層要是同一個量級，整行就會塌成一條數字流（v0.2.0 §4.3 在 3 碼上驗過同一個現象）。
 */
export const GRID_GAP = 30
/** 獎項欄與第一個號碼之間 */
const LABEL_GAP = 20
/** 獎項名稱與獎金之間 */
const NAME_GAP = 10

/**
 * 補後綴空白，把 `text` 撐到 `target` 像素寬——沒有等寬字型時做欄位對齊只能這樣。
 * 空白最小粒度 5px，所以對齊誤差最多 ±2.5px（27px 行高下看不出來）。
 */
export function padTo(text: string, target: number): string {
  return text + ' '.repeat(Math.max(0, Math.round((target - getTextWidth(text)) / SPACE_W)))
}

/** 號碼表的一段：一個獎項 + 它的號碼。 */
interface Block {
  name: string
  amount: string
  items: string[]
  /**
   * true＝必須 8 碼全同（特別獎、特獎），末 3 碼**不**隔開；
   * false＝末 3 碼可以單獨比對（頭獎），排成 `24121 106`。
   * 決定的是排版語意，不只是樣式——見 `prize.ts formatNumber8`。
   */
  exact: boolean
}

function blocksOf(d: Draw): Block[] {
  return [
    { name: t('prize.super'), amount: t('table.amount.super'), items: [d.superPrize], exact: true },
    { name: t('prize.spc'), amount: t('table.amount.spc'), items: d.spcPrizes, exact: true },
    { name: t('prize.first'), amount: t('table.amount.first'), items: d.firstPrizes, exact: false },
    // 增開六獎本來就只有 3 碼，照原樣排進同一張表（民國 111 年起各期都沒有）
    { name: t('prize.addSixth'), amount: t('table.amount.addSixth'), items: d.addSixth, exact: false },
  ].filter(b => b.items.length > 0)
}

/** 一個獎項的號碼在畫面上長什麼樣（`exact` 的獎項不隔末 3 碼）。 */
const shown = (b: Block): string[] => b.items.map(n => formatNumber8(n, !b.exact))

export interface TableRow {
  /** 排好欄位、可以直接送上眼鏡的一整列（未置中） */
  text: string
  /** 這一列屬於「必須 8 碼全同」的獎項（註腳要不要出現看這個） */
  exact: boolean
  /** 這一列印出來的號碼，測試用來確認一個都沒漏 */
  items: string[]
}

interface Cell {
  label: string
  items: string[]
  exact: boolean
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * 把每個獎項切成「一列 perLine 組」。
 *
 * 一個獎項排不完時，**續行標範圍**（`頭獎 4-6/10`）——第一列印獎金，之後每一列都印範圍。
 * 續行一定要標，因為分頁之後第二張卡的第一列可能就是續行，
 * 沒有範圍的話使用者無從得知自己看到的是第幾組、還有沒有下文。
 * **中獎號碼被靜默截斷是這支 app 最嚴重的失效**（人會以為自己沒中），
 * 法規允許頭獎 3~10 組、增開六獎 0~3 組，實務上長年 3 組，但不能賭。
 *
 * 範圍**佔用獎金那一欄**，不是接在獎金後面。試過接在後面（`頭獎 20萬 1-3/10`），
 * 標籤欄被撐到 191px，一列就只排得下 2 組號碼、右邊空掉 119px——
 * 為了多印一次「20萬」把 Howard 要的並排犧牲掉，划不來。
 * 第一列因此只印獎金不印範圍；總組數由續行的 `/10` 講。分頁不會剛好切在第一列後面：
 * 特別獎 1 列 + 特獎最多 1 列（3 組並排）＝ 頭獎第一列最晚落在第 3 列，5 列的配額還有續行的位置。
 */
function cells(blocks: Block[], perLine: number, nameW: number): Cell[] {
  const out: Cell[] = []
  for (const b of blocks) {
    const parts = chunk(shown(b), perLine)
    let seen = 0
    parts.forEach((part, i) => {
      const from = seen + 1
      seen += part.length
      const col = i === 0 ? b.amount : `${from === seen ? from : `${from}-${seen}`}/${b.items.length}`
      out.push({ label: padTo(b.name, nameW) + col, items: part, exact: b.exact })
    })
  }
  return out
}

/**
 * ⭐ 完整號碼表：長得像財政部官網那張對獎表，多組號碼並排。
 *
 * ```
 * 特別獎  1000萬   38548029                                   ← 8 碼全同才中，不隔
 * 特獎    200萬    10138845
 * 頭獎    20萬     24121 106    28589 937    83663 333         ← 末 3 碼可單獨比對，隔一格
 * ```
 *
 * 一行排幾組是**算出來的**不是寫死的：先量出最寬的號碼與最寬的獎項標籤，
 * 再看可用寬度塞得下幾格。號碼寬度要用**排版後**的字串量（隔了空白的比沒隔的寬 6px），
 * 所以 v0.4.0 讓特別獎／特獎不隔之後，欄寬會自己重算，不需要另外調常數。
 *
 * 標籤帶了範圍（`頭獎 20萬 1-3/10`）會變寬、變寬又可能讓每列少一組、
 * 少一組又會讓更多獎項需要標範圍——所以往下收斂到不動點為止（單調遞減，必收斂）。
 * 寫死 3 組的話，哪天標籤變長就會靜靜地溢出容器（角落長出 LVGL 捲軸）。
 */
export function numberTable(d: Draw, innerW: number): TableRow[] {
  const blocks = blocksOf(d)
  if (!blocks.length) return []

  const nameW = Math.max(...blocks.map(b => getTextWidth(b.name))) + NAME_GAP
  // 欄距是全表共用的，所以用「排版後最寬的那個號碼」定節距，上下列才對得成欄
  const cellW = Math.max(...blocks.flatMap(b => shown(b).map(getTextWidth))) + GRID_GAP
  const labelW = (perLine: number) =>
    Math.max(...cells(blocks, perLine, nameW).map(c => getTextWidth(c.label))) + LABEL_GAP

  let perLine = blocks.reduce((n, b) => Math.max(n, b.items.length), 1)
  for (let i = 0; i < 6; i++) {
    // 一列的寬度＝標籤 + n 格，最後一格不含欄距
    const next = Math.max(1, Math.floor((innerW - labelW(perLine) + GRID_GAP) / cellW))
    if (next >= perLine) break
    perLine = next
  }

  const w = labelW(perLine)
  return cells(blocks, perLine, nameW).map(c => ({
    text: padTo(c.label, w) + c.items.map((n, i) => (i === c.items.length - 1 ? n : padTo(n, cellW))).join(''),
    exact: c.exact,
    items: c.items,
  }))
}

/**
 * 末碼獎金階梯，一列 3 格。
 * v0.2.0 把它壓成一行註腳塞在第一屏，結果整個畫面最寬最密的一行是註腳（QA.md D-10）；
 * 這裡讓它自己成為一張卡，號碼表就乾淨了。
 *
 * 英文的 `Last 7  NT$40,000` 比中文的 `末7碼 4萬` 寬 91px，一列 3 格＝549px，
 * 剛好還在 560px 內（測試守著）。再長就得改成一列 2 格。
 */
export function ladderRows(): string[] {
  const items = ([[3, 'amount.sixth'], [4, 'amount.fifth'], [5, 'amount.fourth'], [6, 'amount.third'], [7, 'amount.second']] as const)
    .map(([digits, amountKey]) => t('ladder.item', digits, t(amountKey)))
  const w = Math.max(...items.map(getTextWidth)) + GRID_GAP
  return chunk(items, 3).map(r => r.map((c, i) => (i === r.length - 1 ? c : padTo(c, w))).join(''))
}
