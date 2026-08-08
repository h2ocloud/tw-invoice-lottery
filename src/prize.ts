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
 * 8 碼中獎號碼的顯示格式。
 *
 * 眼鏡字型是**比例字**不是等寬：實測 `1`=8px、`4`/`7`=13px、其餘 12px，
 * 所以 8 碼原樣只佔 94px／可用寬 560px（17%），一行絕對放得下，
 * 問題從來不是「塞不塞得下」而是「一串 8 個數字在單色 HUD 上會不會看串行」。
 *
 * 拆成 4+4 並用 3 格空白（15px）拉開：每組 4 碼是人眼一次抓得住的長度，
 * 中間的空隙比字距明顯得多，掃視時不會把兩組看成一串。
 * 沒有用「每個數字都加空白」（`3 8 5 4 8 0 2 9`）——那樣每個字元都獨立，
 * 反而失去分組、要一個一個讀，跟紙本發票上的連續 8 碼對起來更慢。
 * 完整比較與截圖見 docs/UIUX.md。
 */
export function formatNumber8(n: string): string {
  return /^\d{8}$/.test(n) ? `${n.slice(0, 4)}   ${n.slice(4)}` : n
}

/** 末 3 碼（六獎／增開六獎）；短號碼不分組，加寬字距就夠。 */
export function formatTail3(n: string): string {
  return n.split('').join(' ')
}
