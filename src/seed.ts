import type { Draw } from './lottery'

/**
 * 內建開獎快照——**真實資料**，2026-08-08 直接從財政部稅務入口網公告頁抓下來核對：
 *   https://www.etax.nat.gov.tw/etw-main/ETW183W2_11505/
 *   https://www.etax.nat.gov.tw/etw-main/ETW183W2_11503/
 *
 * 只有兩個用途：(1) 第一次開 app 又沒網路 (2) 抓取全部失敗時的降級顯示。
 * 兩種情況畫面都會標「內建」，絕不冒充當期即時資料。
 * 新版打包前建議更新最上面那一筆（新的一期在前）。
 */
export const SEED_DRAWS: Array<Omit<Draw, 'label' | 'origin' | 'fetchedAt'>> = [
  {
    term: '11505',
    superPrize: '38548029',
    spcPrizes: ['10138845'],
    firstPrizes: ['24121106', '28589937', '83663333'],
    addSixth: [],
    claimPeriod: '115/8/6 - 115/11/5',
  },
  {
    term: '11503',
    superPrize: '19531471',
    spcPrizes: ['85941329'],
    firstPrizes: ['07225810', '20231230', '83518781'],
    addSixth: [],
    // ⚠️ 不是推算的 115/9/5——9/5 週六、9/6 週日，公告順延到 9/7。
    // 兌領期末日一律照公告，不要「順手改成算得出來的那個」（見 docs/SA.md §4）。
    claimPeriod: '115/6/6 - 115/9/7',
  },
]
