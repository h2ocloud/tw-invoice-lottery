/**
 * 對獎規則與號碼排版。
 *
 * 規則出處：《統一發票給獎辦法》第 3 條（law-out.mof.gov.tw/LawContent.aspx?id=FL006085），
 * 並與 etax 公告頁上逐條寫的說明文字核對一致。
 * 二~六獎都是「跟**頭獎**號碼比末 N 碼」，跟特別獎／特獎的號碼無關——這點很容易寫錯。
 */

import type { Draw } from './lottery'
import { t, type TKey } from './i18n'

export interface Tier {
  /** 獎項名稱 */
  name: string
  /** 獎金（元） */
  amount: number
  /** 給人看的獎金，例如 `1,000萬` / `NT$10,000,000` */
  amountText: string
  /**
   * true＝必須 **8 碼全同**才中，末 3 碼單獨相同不算（特別獎、特獎）。
   * 這個旗標同時決定號碼怎麼排版——見 `formatNumber8`，末 3 碼的空白是有語意的。
   */
  exact: boolean
}

/**
 * 獎項的**不變量**（金額、比對規則）與**字串**分開放：
 * 語言可以在執行中切換，所以 `Tier` 必須是呼叫當下才組出來的，不能是模組載入時就凍好的常數。
 */
const TIER_DEFS = {
  super: { name: 'prize.super', amount: 10_000_000, amountText: 'amount.super', exact: true },
  spc: { name: 'prize.spc', amount: 2_000_000, amountText: 'amount.spc', exact: true },
  first: { name: 'prize.first', amount: 200_000, amountText: 'amount.first', exact: false },
  second: { name: 'prize.second', amount: 40_000, amountText: 'amount.second', exact: false },
  third: { name: 'prize.third', amount: 10_000, amountText: 'amount.third', exact: false },
  fourth: { name: 'prize.fourth', amount: 4_000, amountText: 'amount.fourth', exact: false },
  fifth: { name: 'prize.fifth', amount: 1_000, amountText: 'amount.fifth', exact: false },
  sixth: { name: 'prize.sixth', amount: 200, amountText: 'amount.sixth', exact: false },
  addSixth: { name: 'prize.addSixth', amount: 200, amountText: 'amount.addSixth', exact: false },
} as const satisfies Record<string, { name: TKey; amount: number; amountText: TKey; exact: boolean }>

export type TierId = keyof typeof TIER_DEFS

export function tier(id: TierId): Tier {
  const d = TIER_DEFS[id]
  return { name: t(d.name), amount: d.amount, amountText: t(d.amountText), exact: d.exact }
}

/** 二~六獎：比對末 N 碼，由高到低排好，第一個中的就是最高獎。 */
const TAIL_TIERS: Array<{ digits: number; id: TierId }> = [
  { digits: 7, id: 'second' },
  { digits: 6, id: 'third' },
  { digits: 5, id: 'fourth' },
  { digits: 4, id: 'fifth' },
  { digits: 3, id: 'sixth' },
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
  const hit = (id: TierId): Hit => ({ invoice, tier: tier(id) })

  if (invoice === draw.superPrize) return hit('super')
  if (draw.spcPrizes.includes(invoice)) return hit('spc')
  if (draw.firstPrizes.includes(invoice)) return hit('first')

  for (const { digits, id } of TAIL_TIERS) {
    const tail = invoice.slice(-digits)
    if (draw.firstPrizes.some(p => p.slice(-digits) === tail)) return hit(id)
  }
  // 增開六獎跟六獎同額，排在六獎之後判定不影響金額，但名稱要顯示正確的那一個
  if (draw.addSixth.includes(invoice.slice(-3))) return hit('addSixth')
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

export const TAIL_SPACE = ' '

/**
 * 8 碼中獎號碼的顯示格式。**空白是有語意的標記，不是排版風格。**
 *
 * ```
 * tailMatters = true    24121 106     末 3 碼可以單獨比對（頭獎：末 3 碼相同就中 200 元）
 * tailMatters = false   38548029      必須 8 碼全同（特別獎、特獎）
 * ```
 *
 * ### 為什麼不統一（v0.4.0 修正 v0.3.0）
 *
 * v0.3.0 把**所有** 8 碼號碼都排成 `xxxxx xxx`，理由是「眼睛只需要學一種形狀」。
 * Howard 一眼看出這是錯的：
 *
 * > 「一千萬跟兩百萬又不能對末三碼，你那個不用空出來啦。頭獎的部分才要列在一起。」
 *
 * 那個空白在使用者眼裡的意思是「**這三碼可以單獨拿去比**」——因為對頭獎來說它真的可以
 * （末 3 碼相同＝六獎 200 元）。但特別獎與特獎必須 8 碼全同，末 3 碼相同一毛錢都沒有。
 * 在它們身上加空白，等於用版面暗示一種**不存在的比對方式**。
 * 「所有號碼排版一致」聽起來像原則，其實是把一個**有意義的區別**抹掉——
 * 一致性在這裡是錯的，因為這兩種號碼本來就不是同一種東西。
 *
 * 這也剛好補上 v0.3.0 自己承認的風險（UIUX.md §3.6）：當時只用註腳
 * 「特別獎·特獎 8 碼全同 · 末 3 碼不算」去對抗版面給出的錯誤暗示，
 * 是用文字去抵銷版面。v0.4.0 讓版面直接說對的話，註腳退回它該有的角色——印證，不是滅火。
 *
 * ### 為什麼是 1 格空白
 *
 * Howard 的原話是「隔一個空格」，量測也支持：`24121106` 94px → `24121 106` 100px，
 * 只多 6px，但墨跡間隔從 3px（數字之間）跳到 8px，2.7 倍，一眼就看得到分界；
 * 再拉大就會開始像「兩個獨立的數字」，破壞「這是一組 8 碼」的整體感。
 * 號碼**之間**的分隔由排版的 30px 欄距負責（`layout.ts` `GRID_GAP`），差 6 倍，兩層分得很開。
 * 實機上覺得不夠明顯的話，`TAIL_SPACE` 多加一格即可，欄寬是量出來的會自動重算。
 *
 * 非 8 碼（增開六獎的 3 碼）原樣回傳——它本來就只有 3 碼，沒有末 3 碼可以隔。
 */
export function formatNumber8(n: string, tailMatters: boolean): string {
  if (!/^\d{8}$/.test(n)) return n
  return tailMatters ? n.slice(0, 5) + TAIL_SPACE + n.slice(5) : n
}
