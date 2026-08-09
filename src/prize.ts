/**
 * 對獎規則與號碼排版。
 *
 * 規則出處：《統一發票給獎辦法》第 3 條（law-out.mof.gov.tw/LawContent.aspx?id=FL006085），
 * 並與 etax 公告頁上逐條寫的說明文字核對一致。
 * 二~六獎都是「跟**頭獎**號碼比末 N 碼」，跟特別獎／特獎的號碼無關——這點很容易寫錯。
 */

import type { Draw } from './lottery'

export interface Tier {
  /** 獎項名稱 */
  name: string
  /** 獎金（元） */
  amount: number
  /** 給人看的獎金，例如 `1,000萬` */
  amountText: string
}

const TIERS = {
  super: { name: '特別獎', amount: 10_000_000, amountText: '1,000萬' },
  spc: { name: '特獎', amount: 2_000_000, amountText: '200萬' },
  first: { name: '頭獎', amount: 200_000, amountText: '20萬' },
  second: { name: '二獎', amount: 40_000, amountText: '4萬' },
  third: { name: '三獎', amount: 10_000, amountText: '1萬' },
  fourth: { name: '四獎', amount: 4_000, amountText: '4千' },
  fifth: { name: '五獎', amount: 1_000, amountText: '1千' },
  sixth: { name: '六獎', amount: 200, amountText: '200元' },
  addSixth: { name: '增開六獎', amount: 200, amountText: '200元' },
} as const satisfies Record<string, Tier>

/** 二~六獎：比對末 N 碼，由高到低排好，第一個中的就是最高獎。 */
const TAIL_TIERS: Array<{ digits: number; tier: Tier }> = [
  { digits: 7, tier: TIERS.second },
  { digits: 6, tier: TIERS.third },
  { digits: 5, tier: TIERS.fourth },
  { digits: 4, tier: TIERS.fifth },
  { digits: 3, tier: TIERS.sixth },
]

export interface Hit {
  /** 使用者那張發票的 8 碼 */
  invoice: string
  tier: Tier
}

/**
 * 一張發票對一期。
 * 「中獎之統一發票如同時對中多數獎項，以兌領一個獎項為限」——所以只回最高的那個。
 * 沒中回 null。
 */
export function checkInvoice(invoice: string, draw: Draw): Hit | null {
  if (!/^\d{8}$/.test(invoice)) return null
  const hit = (tier: Tier): Hit => ({ invoice, tier })

  if (invoice === draw.superPrize) return hit(TIERS.super)
  if (draw.spcPrizes.includes(invoice)) return hit(TIERS.spc)
  if (draw.firstPrizes.includes(invoice)) return hit(TIERS.first)

  for (const { digits, tier } of TAIL_TIERS) {
    const tail = invoice.slice(-digits)
    if (draw.firstPrizes.some(p => p.slice(-digits) === tail)) return hit(tier)
  }
  // 增開六獎跟六獎同額，排在六獎之後判定不影響金額，但名稱要顯示正確的那一個
  if (draw.addSixth.includes(invoice.slice(-3))) return hit(TIERS.addSixth)
  return null
}

/** 中獎清單依獎金由大到小——版面只放得下前幾張，被截掉的必須是最不重要的那些。 */
export function checkAll(invoices: string[], draw: Draw): Hit[] {
  return invoices
    .map(n => checkInvoice(n, draw))
    .filter((h): h is Hit => h !== null)
    .sort((a, b) => b.tier.amount - a.tier.amount)
}

/**
 * 從使用者貼上的文字抽出發票號碼。
 *
 * 用「切成非數字分隔的 token、只留剛好 8 位」而不是 regex 掃描：
 * 掃描會從 `0912345678` 這種手機號碼中間硬切出 8 碼，token 比對則會整個丟掉。
 * 代價是像 `20260715` 這種純 8 位日期會被誤收——所以 companion 頁會把解析結果列出來給人確認。
 */
export function parseInvoiceList(text: string): string[] {
  const seen = new Set<string>()
  for (const token of text.split(/[^0-9]+/)) {
    if (token.length === 8) seen.add(token)
  }
  return [...seen]
}

// ---------- 號碼排版 ----------

/**
 * 8 碼中獎號碼的顯示格式：**5 碼 + 1 格空白 + 末 3 碼**（`24121 106`）。
 *
 * 這個切點是 v0.3.0 推翻 v0.1.0/v0.2.0 的地方，理由值得寫清楚（完整脈絡見 docs/UIUX.md §3）：
 *
 * v0.1.0 選 4+4，並在 UIUX.md §4.2 明確**否決**了 5|3，寫的理由是
 * 「5|3 的切點暗示『末 3 碼有意義』——對特別獎／特獎是錯的」。
 * 那句話單看沒錯，但它把「防止一種誤解」排在「支援真正的動作」前面，順序反了：
 * 真實對獎是拿著紙本發票**從後往前比**——先看末 3 碼對不對，對了再往前比。
 * 財政部官網也是這樣呈現的（把末三碼標成紅色）。所以末 3 碼在**每一個**獎項上都有意義，
 * 差別只在「末 3 碼中了之後還要不要往前比」：
 *   頭獎 → 末 3 碼相同就中 200 元
 *   特別獎／特獎 → 末 3 碼相同不算，得 8 碼全同
 * 這個差別是**規則**，該用一句註腳講（卡片註腳「8 碼全同 · 末 3 碼不算」），
 * 不該用「拒絕分段」來暗示——拒絕分段的代價是每個人每次對獎都要自己數位數。
 *
 * 為什麼是 1 格空白（5px）而不是 v0.2.0 的 3 格（15px）：Howard 的原話是「隔一個空格」。
 * 量測後也支持：`38548029` 94px → `38548 029` 100px，只多 6px，
 * 但 5px 的空隙已經是字元間距的數倍（數字之間幾乎沒有間隙），一眼就看得到分界；
 * 空隙再拉大就會開始像「兩個獨立的數字」，反而破壞「這是一組 8 碼」的整體感。
 * 號碼**之間**的分隔改由排版的 30px 欄距負責（`layout.ts` `GRID_GAP`），6 倍差距，兩層分得很開。
 *
 * 實機上要是覺得 1 格不夠明顯，`TAIL_SPACE` 多加一格就好（截圖比較見 docs/UIUX.md §4.2）：
 * 模擬器量到 1 格＝墨跡間隔 8px、數字之間 3px（2.7 倍），2 格＝13px（4.3 倍）。
 *
 * 非 8 碼（增開六獎的 3 碼）原樣回傳——它本來就只有 3 碼，沒有末 3 碼可以隔。
 */
export const TAIL_SPACE = ' '

export function formatNumber8(n: string): string {
  return /^\d{8}$/.test(n) ? n.slice(0, 5) + TAIL_SPACE + n.slice(5) : n
}
