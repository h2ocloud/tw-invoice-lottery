// 邏輯自測：期別推算、公告頁解析、對獎規則。跑 node logic_test.mjs
// 這支不進 .ehpk（vite 只打包 index.html 進入點的相依）
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// 把 src/*.ts 就地轉成 data: URL 模組載進來。相對 import 遞迴內嵌；
// 裸模組名（pretext）在 data: URL 裡解不了，所以先換成絕對的 file: URL。
const PRETEXT = import.meta.resolve('@evenrealities/pretext')
const compile = (f) => ts.transpileModule(
  readFileSync(new URL(`./src/${f}`, import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText
const built = {}
const bundle = (f) => built[f] ??= 'data:text/javascript;base64,' + Buffer.from(
  compile(f)
    .replace(/from '@evenrealities\/pretext'/g, `from '${PRETEXT}'`)
    .replace(/from '\.\/(\w+)'/g, (_, dep) => `from '${bundle(`${dep}.ts`)}'`),
).toString('base64')
const load = (f) => import(bundle(f))

const L = await load('lottery.ts')
const P = await load('prize.ts')
const Y = await load('layout.ts')
const I = await load('i18n.ts')

let pass = 0, fail = 0
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { pass++; console.log('  ok   ', name) }
  else { fail++; console.log('  FAIL ', name, '\n         got ', g, '\n         want', w) }
}

console.log('\n=== 期別推算 ===')
eq('termOfDate 2026-08-08 → 11507（當期，尚未開獎）', L.termOfDate(new Date(2026, 7, 8)), '11507')
eq('termOfDate 2026-01-03 → 11501', L.termOfDate(new Date(2026, 0, 3)), '11501')
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
eq('drawDate 11505 = 2026-07-25', ymd(L.drawDate('11505')), '2026-07-25')
eq('drawDate 11511 = 2027-01-25（跨年）', ymd(L.drawDate('11511')), '2027-01-25')
eq('shiftTerm 11501 -1 → 11411（退到前一年）', L.shiftTerm('11501', -1), '11411')
eq('shiftTerm 11511 +1 → 11601（進到下一年）', L.shiftTerm('11511', 1), '11601')
eq('latestDrawnTerm 2026-08-08 → 11505', L.latestDrawnTerm(new Date(2026, 7, 8)), '11505')
eq('latestDrawnTerm 2026-07-24（開獎前一天）→ 11503', L.latestDrawnTerm(new Date(2026, 6, 24)), '11503')
eq('latestDrawnTerm 2026-07-25（開獎當天）→ 11505', L.latestDrawnTerm(new Date(2026, 6, 25)), '11505')
eq('latestDrawnTerm 2027-01-24（跨年前）→ 11509', L.latestDrawnTerm(new Date(2027, 0, 24)), '11509')
eq('latestDrawnTerm 2027-01-25（跨年開獎）→ 11511', L.latestDrawnTerm(new Date(2027, 0, 25)), '11511')
eq('termLabel 11505', L.termLabel('11505'), '115年 5-6月')
eq('nextDrawText 11505', L.nextDrawText('11505'), '9/25 開獎')
eq('nextDrawText 11511（跨年）', L.nextDrawText('11511'), '3/25 開獎')

console.log('\n=== 公告頁解析（真實 HTML，離線 fixture）===')
for (const [term, want] of Object.entries({
  '11505': { superPrize: '38548029', spcPrizes: ['10138845'], firstPrizes: ['24121106', '28589937', '83663333'], addSixth: [] },
  '11003': { superPrize: '59518250', spcPrizes: ['81016847'], firstPrizes: ['22884739', '80660537', '62637675'], addSixth: ['187'] },
  '10711': { superPrize: '88515559', spcPrizes: ['47551146'], firstPrizes: ['83513656', '85250862', '61472404'], addSixth: ['185', '079', '442'] },
})) {
  const html = readFileSync(new URL(`./fixtures/${term}.html`, import.meta.url), 'utf8')
  const d = L.parseDrawPage(html, term)
  eq(`parse ${term}`, d && { superPrize: d.superPrize, spcPrizes: d.spcPrizes, firstPrizes: d.firstPrizes, addSixth: d.addSixth }, want)
}
eq('parse 空字串 → null', L.parseDrawPage('', '11505'), null)
eq('parse 404 頁 → null', L.parseDrawPage('<html><body>404 Not Found</body></html>', '11507'), null)
eq('11505 領獎期間', L.parseDrawPage(readFileSync(new URL('./fixtures/11505.html', import.meta.url), 'utf8'), '11505').claimPeriod, '115/8/6 - 115/11/5')

console.log('\n=== 對獎規則（用 11505 真實號碼）===')
const draw = { term: '11505', label: '115年 5-6月', superPrize: '38548029', spcPrizes: ['10138845'],
  firstPrizes: ['24121106', '28589937', '83663333'], addSixth: [], claimPeriod: '', origin: 'seed', fetchedAt: '' }
const t = (n) => { const h = P.checkInvoice(n, draw); return h ? `${h.tier.name} ${h.tier.amount}` : null }
eq('特別獎 38548029', t('38548029'), '特別獎 10000000')
eq('特獎 10138845', t('10138845'), '特獎 2000000')
eq('頭獎 24121106', t('24121106'), '頭獎 200000')
eq('二獎 末7 (94121106)', t('94121106'), '二獎 40000')
eq('三獎 末6 (99121106)', t('99121106'), '三獎 10000')
eq('四獎 末5 (99921106)', t('99921106'), '四獎 4000')
eq('五獎 末4 (99991106)', t('99991106'), '五獎 1000')
eq('六獎 末3 (99999106)', t('99999106'), '六獎 200')
eq('沒中 (00000000)', t('00000000'), null)
eq('特別獎末3碼不算六獎 (99999029)', t('99999029'), null)
eq('同時中多獎只取最高（頭獎本身末3也對）', t('24121106'), '頭獎 200000')
eq('長度不對 (1234567)', t('1234567'), null)
eq('非數字 (AB123456)', t('AB123456'), null)
const multiSpc = { ...draw, spcPrizes: ['10138845', '11112222', '33334444'] }
eq('特獎多組：第 2 組也算特獎', (h => h && h.tier.name)(P.checkInvoice('11112222', multiSpc)), '特獎')
eq('特獎多組：第 3 組也算特獎', (h => h && h.tier.name)(P.checkInvoice('33334444', multiSpc)), '特獎')
const manyFirst = { ...draw, firstPrizes: ['24121106', '28589937', '83663333', '11110001', '22220002', '33330003', '44440004', '55550005', '66660006', '77770007'] }
eq('頭獎 10 組：第 10 組也算頭獎', (h => h && h.tier.name)(P.checkInvoice('77770007', manyFirst)), '頭獎')
eq('頭獎 10 組：第 10 組末 3 碼算六獎', (h => h && h.tier.name)(P.checkInvoice('99999007', manyFirst)), '六獎')
const withAdd = { ...draw, addSixth: ['187'] }
eq('增開六獎 末3 (00000187)', (h => h && `${h.tier.name} ${h.tier.amount}`)(P.checkInvoice('00000187', withAdd)), '增開六獎 200')
eq('六獎優先於增開六獎（同額，名稱取六獎）', (h => h && h.tier.name)(P.checkInvoice('00000106', withAdd)), '六獎')

console.log('\n=== 兌領期 ===')
const ci = (term, claimPeriod, now) => L.claimInfo({ term, claimPeriod }, now)
eq('11505 公告字串照用（115/8/6 - 115/11/5）',
  (c => [ymd(c.start), ymd(c.end), c.exact])(ci('11505', '115/8/6 - 115/11/5')), ['2026-08-06', '2026-11-05', true])
eq('11503 公告有順延（9/5 週六 → 9/7），照公告不照推算',
  (c => [ymd(c.end), c.exact])(ci('11503', '115/6/6 - 115/9/7')), ['2026-09-07', true])
eq('沒有公告字串就推算，並標 exact=false',
  (c => [ymd(c.start), ymd(c.end), c.exact])(ci('11505', '')), ['2026-08-06', '2026-11-05', false])
eq('11511 推算跨年（116/2/6 - 116/5/5）',
  (c => [ymd(c.start), ymd(c.end)])(ci('11511', '')), ['2027-02-06', '2027-05-05'])
eq('今天 115/8/8 看 11505 → 可兌領', ci('11505', '115/8/6 - 115/11/5', new Date(2026, 7, 8)).state, 'open')
eq('今天 115/8/8 看上一期 11503 → 還可兌領（重疊窗）', ci('11503', '115/6/6 - 115/9/7', new Date(2026, 7, 8)).state, 'open')
eq('11503 剩餘天數 = 30', ci('11503', '115/6/6 - 115/9/7', new Date(2026, 7, 8)).daysLeft, 30)
eq('115/9/7 當天仍是 open（截止日含當天）', ci('11503', '115/6/6 - 115/9/7', new Date(2026, 8, 7)).state, 'open')
eq('115/9/8 → expired', ci('11503', '115/6/6 - 115/9/7', new Date(2026, 8, 8)).state, 'expired')
eq('開獎後、兌領開始前（115/7/26）→ before', ci('11505', '115/8/6 - 115/11/5', new Date(2026, 6, 26)).state, 'before')
eq('壞掉的公告字串退回推算', L.parseClaimWindow('115年8月6日起'), null)
eq('rocDate', L.rocDate(new Date(2026, 10, 5)), '115/11/5')

console.log('\n=== 快取形狀驗證（schema 漂移防護）===')
const fakeKv = (raw) => ({ getLocalStorage: async () => raw, setLocalStorage: async () => true })
globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const wrap = (obj) => JSON.stringify({ 11505: obj })
eq('舊 schema（spcPrize 字串）被拒絕', await L.readDrawCache(fakeKv(wrap(
  { term: '11505', superPrize: '38548029', spcPrize: '10138845', firstPrizes: ['24121106'], addSixth: [] })), '11505'), null)
eq('新 schema 通過並標成 cache', (d => d && d.origin)(await L.readDrawCache(fakeKv(wrap(
  { term: '11505', superPrize: '38548029', spcPrizes: ['10138845'], firstPrizes: ['24121106'], addSixth: [] })), '11505')), 'cache')
eq('firstPrizes 空陣列被拒絕', await L.readDrawCache(fakeKv(wrap(
  { term: '11505', superPrize: '38548029', spcPrizes: [], firstPrizes: [], addSixth: [] })), '11505'), null)
eq('壞掉的 JSON 被拒絕', await L.readDrawCache(fakeKv('{not json'), '11505'), null)
eq('v0.1.0 的單筆 schema（沒有期別鍵）被整包忽略，不會崩',
  await L.readDrawCache(fakeKv(JSON.stringify(
    { term: '11505', superPrize: '38548029', spcPrizes: ['10138845'], firstPrizes: ['24121106'], addSixth: [] })), '11505'), null)
const twoTerms = fakeKv(JSON.stringify({
  11503: { term: '11503', superPrize: '19531471', spcPrizes: ['85941329'], firstPrizes: ['07225810'], addSixth: [] },
  11505: { term: '11505', superPrize: '38548029', spcPrizes: ['10138845'], firstPrizes: ['24121106'], addSixth: [] },
}))
eq('多期快取：讀得到上一期', (d => d && d.term)(await L.readDrawCache(twoTerms, '11503')), '11503')
eq('多期快取：讀不存在的期別回 null', await L.readDrawCache(twoTerms, '11501'), null)
eq('readNewestDrawCache 回最新一期', (d => d && d.term)(await L.readNewestDrawCache(twoTerms)), '11505')

console.log('\n=== 發票清單解析 ===')
eq('多種分隔', P.parseInvoiceList('AB-12345678\nCD87654321, 24121106'), ['12345678', '87654321', '24121106'])
eq('去重', P.parseInvoiceList('12345678 12345678'), ['12345678'])
eq('手機號 0912345678 不切出 8 碼', P.parseInvoiceList('0912345678'), [])
eq('7 碼與 9 碼都丟掉', P.parseInvoiceList('1234567 123456789'), [])
eq('空字串', P.parseInvoiceList(''), [])
eq('checkAll 只回中獎的', P.checkAll(['38548029', '00000000', '99999106'], draw).map(h => h.tier.name), ['特別獎', '六獎'])

console.log('\n=== 號碼排版（v0.4.0：空白＝「末 3 碼可以單獨比對」的語意標記）===')
eq('末 3 碼算數 → 隔一格（頭獎）', P.formatNumber8('24121106', true), '24121 106')
eq('末 3 碼不算 → 連續 8 碼（特別獎/特獎）', P.formatNumber8('38548029', false), '38548029')
eq('formatNumber8 非 8 碼原樣（增開六獎的 3 碼）', P.formatNumber8('187', true), '187')
eq('formatNumber8 非數字原樣', P.formatNumber8('AB123456', true), 'AB123456')
// 獎項自己帶著「要不要 8 碼全同」，排版與對獎規則同一個來源，不會各自漂移
eq('必須 8 碼全同的獎項只有特別獎與特獎',
  ['特別獎', '特獎', '頭獎', '二獎', '三獎', '四獎', '五獎', '六獎', '增開六獎']
    .map(n => [n, P.checkAll(['38548029', '10138845', '24121106', '94121106', '99121106',
      '99921106', '99991106', '99999106'], { ...draw, addSixth: ['187'] })
      .find(h => h.tier.name === n)?.tier.exact])
    .filter(([, e]) => e === true).map(([n]) => n),
  ['特別獎', '特獎'])

console.log('\n=== 版面寬度（眼鏡實際字型量測，可用寬 560px、行高 27px）===')
const { getTextWidth, measureTextWrap } = await import('@evenrealities/pretext')
const INNER = 560
// 兩層分隔：號碼「內部」末 3 碼前只有 1 格空白，號碼「之間」是 GRID_GAP。
// 外層必須遠大於內層，整行才不會塌成一條數字流。改小會被這條擋下來。
eq(`號碼間欄距(${Y.GRID_GAP}px) ≥ 內部空格(${getTextWidth(' ')}px) 的 6 倍`, Y.GRID_GAP >= 6 * getTextWidth(' '), true)

const table = (d) => Y.numberTable(d, INNER)
const rows = table(draw)
eq('11505 號碼表 3 列（特別獎/特獎/頭獎）', rows.length, 3)
eq('頭獎 3 組並排在同一列', rows[2].items, ['24121 106', '28589 937', '83663 333'])
eq('特別獎那列標記為「要 8 碼全同」', [rows[0].exact, rows[1].exact, rows[2].exact], [true, true, false])
// ⭐ v0.4.0 的核心：空白只出現在「末 3 碼真的能對」的獎項上
eq('特別獎不隔末 3 碼（末 3 碼對它沒有意義）', rows[0].items, ['38548029'])
eq('特獎不隔末 3 碼', rows[1].items, ['10138845'])
eq('隔不隔跟 exact 旗標完全一致', rows.map(r => [r.exact, r.items.some(s => s.includes(' '))]),
  [[true, false], [true, false], [false, true]])
for (const r of rows) eq(`號碼表一列放得下(${String(getTextWidth(r.text)).padStart(3)}px) ${r.text.trimEnd()}`, measureTextWrap(r.text, INNER).lineCount, 1)

// ⭐ 靜默截斷是這支 app 最嚴重的失效：法規上限的資料丟進去，印出來的號碼必須一個不少
const legalMax = {
  ...draw,
  spcPrizes: ['10138845', '11112222', '33334444'],
  firstPrizes: manyFirst.firstPrizes,
  addSixth: ['185', '079', '442'],
}
const maxRows = table(legalMax)
const printed = maxRows.flatMap(r => r.items).map(s => s.replace(/ /g, ''))
eq('法規上限（特別獎1+特獎3+頭獎10+增開3）一個號碼都不漏',
  printed, ['38548029', ...legalMax.spcPrizes, ...legalMax.firstPrizes, ...legalMax.addSixth])
for (const r of maxRows) eq(`上限資料一列放得下(${String(getTextWidth(r.text)).padStart(3)}px)`, measureTextWrap(r.text, INNER).lineCount, 1)
eq('頭獎第一列印獎金、續行印範圍（分頁後才知道自己在第幾組）',
  maxRows.filter(r => r.text.startsWith('頭獎')).map(r => r.text.match(/(20萬|\d+(-\d+)?\/10)/)[1]), ['20萬', '4-6/10', '7-9/10', '10/10'])
eq('增開六獎 3 碼原樣不加空格', maxRows.at(-1).items, ['185', '079', '442'])
// 一張卡 5 列，超過就分卡（main.ts ROWS_PER_CARD）。上限資料 1+1+4+1 = 7 列 → 2 張卡
eq('上限資料共 7 列 → 分成 2 張卡', [maxRows.length, Math.ceil(maxRows.length / 5)], [7, 2])
// 極端假資料：20 組頭獎，純粹確認分頁邏輯不會吃掉號碼
const absurd = { ...draw, firstPrizes: Array.from({ length: 20 }, (_, i) => String(11110000 + i * 111)) }
eq('20 組頭獎（超出法規上限）也一個不漏', table(absurd).flatMap(r => r.items).length, 22)
for (const r of table(absurd)) eq(`20 組頭獎一列放得下(${String(getTextWidth(r.text)).padStart(3)}px)`, measureTextWrap(r.text, INNER).lineCount, 1)
// 最寬的號碼（4/7 都是 13px）：欄寬是量出來的，不是寫死 3 組
const widest = { ...draw, superPrize: '47774777', spcPrizes: ['77447744'], firstPrizes: ['47474747', '77774444', '44447777'] }
for (const r of table(widest)) eq(`最寬號碼一列放得下(${String(getTextWidth(r.text)).padStart(3)}px)`, measureTextWrap(r.text, INNER).lineCount, 1)
for (const r of Y.ladderRows()) eq(`末碼階梯一列放得下(${String(getTextWidth(r)).padStart(3)}px) ${r}`, measureTextWrap(r, INNER).lineCount, 1)

for (const s of [
  // 號碼表註腳
  '特別獎·特獎 8 碼全同 · 末 3 碼不算', '頭獎末 3 碼相同即中 200 元',
  // 末碼對獎卡
  '末碼對獎   比頭獎號碼', '同時中多個獎只能領最高的一個',
  // 我的發票
  '中了 2 張', '24121 106   六獎 200元', '38548029   特別獎 1,000萬', '合計 400 元',
  '我的發票   12 張', '這期都沒中', '已比對 115年 5-6月', '…還有 7 張',
  // 資料卡
  '115年 5-6月   資料', '開獎 115/7/25', '兌領 115/8/6 - 115/11/5', '兌領 115/8/6 - 115/11/5（推算）',
  '下期 115年 7-8月  9/25 開獎', '來源 財政部稅務入口網', '來源 內建快照（未連線）',
  // 底線
  '兌領至 115/11/5', '兌領至 115/11/5 · 剩 30 天', '今天是兌領最後一天 · 115/11/5',
  '已逾兌領期 · 115/9/7 截止', '115/8/6 起可兌領', '兌領至 115/11/5（推算）',
  '115年 7-8月 尚未開獎', '115年 3-4月 查無資料', '內建快照 · 連上網路後自動更新',
  '離線 · 顯示 115年 5-6月 舊資料',
  '讀取中獎號碼…', '讀不到中獎號碼', '連上網路後再開一次',
]) eq(`一行放得下(${String(getTextWidth(s)).padStart(3)}px) ${s}`, measureTextWrap(s, INNER).lineCount, 1)

// 頂列是 threeUp 排的三段，擠不下時中段會讓位；驗證最寬的組合還留得住中段
for (const left of ['115年 5-6月', '上期 115年 3-4月', '舊期 110年 11-12月']) {
  const [mid, right] = ['1/6', '12/28 WED 18:29']
  const total = [left, mid, right].reduce((n, s) => n + getTextWidth(s), 0) + 2 * getTextWidth(' ')
  eq(`頂列三段放得下(${String(total).padStart(3)}px) ${left}`, total <= INNER - Math.ceil(getTextWidth(' ') * 2), true)
}

// ============================================================================
// 英文版（v0.5.0）。
//
// 換語言真正的風險不是翻錯字，是**版面爆掉**：同一句話英文常常是中文的 1.5~2 倍寬
// （`Special Prize` 109px vs `特別獎` 60px），而 G2 的字級不可調、行高固定 27px、
// 一行只有 560px。所以英文段做的事跟中文段一樣——每一句都量、號碼表重新算欄位。
// ============================================================================

console.log('\n=== 英文：字串表完整性 ===')
{
  const missing = I.KEYS.filter(k => { I.setLang('en'); const en = I.t(k); I.setLang('zh'); return !en })
  eq('每個 key 都有英文', missing, [])
}

I.setLang('en')

console.log('\n=== 英文：期別與日期改西元 ===')
eq('termLabel 11505 → 2026 May-Jun', L.termLabel('11505'), '2026 May-Jun')
eq('termLabel 11511 → 2026 Nov-Dec', L.termLabel('11511'), '2026 Nov-Dec')
eq('termLabel 11001 → 2021 Jan-Feb', L.termLabel('11001'), '2021 Jan-Feb')
eq('nextDrawText 11505 → Draw 9/25', L.nextDrawText('11505'), 'Draw 9/25')
eq('dateText 走西元（中文那邊仍是民國）', L.dateText(new Date(2026, 10, 5)), '2026/11/5')
eq('rocDate 不受語言影響（發票上印的是民國年）', L.rocDate(new Date(2026, 10, 5)), '115/11/5')
eq('獎項名稱走官方英文', ['super', 'spc', 'first', 'addSixth'].map(id => P.tier(id).name),
  ['Special Prize', 'Grand Prize', 'First Prize', 'Additional Sixth Prize'])
eq('對獎結果的獎金寫全（NT$）', P.tier('sixth').amountText, 'NT$200')

console.log('\n=== 英文：號碼表（欄寬要自己重算，不是照抄中文的）===')
const enRows = table(draw)
eq('英文仍然 3 列', enRows.length, 3)
eq('英文仍然三組頭獎並排在同一列', enRows[2].items, ['24121 106', '28589 937', '83663 333'])
eq('標籤欄換成英文', enRows.map(r => r.text.trimEnd().split(/\s{2,}/)[0]),
  ['Special Prize', 'Grand Prize', 'First Prize'])
for (const d of [draw, legalMax, absurd, widest]) {
  for (const r of table(d)) {
    eq(`英文號碼表一列放得下(${String(getTextWidth(r.text)).padStart(3)}px) ${r.text.trimEnd().slice(0, 46)}`,
      measureTextWrap(r.text, INNER).lineCount, 1)
  }
}
eq('英文的法規上限一樣一個號碼都不漏',
  table(legalMax).flatMap(r => r.items).map(s => s.replace(/ /g, '')),
  ['38548029', ...legalMax.spcPrizes, ...legalMax.firstPrizes, ...legalMax.addSixth])
for (const r of Y.ladderRows()) {
  eq(`英文末碼階梯一列放得下(${String(getTextWidth(r)).padStart(3)}px) ${r.trimEnd()}`, measureTextWrap(r, INNER).lineCount, 1)
}

console.log('\n=== 英文：每一句都量過寬度 ===')
// 手機那頁是一般網頁，會自己換行，不受 560px 管；片語是拼進別的句子裡的零件，單獨量沒有意義。
const PHONE_ONLY = new Set(I.KEYS.filter(k => k.startsWith('ui.')).concat(['err.fetch']))
const FRAGMENT = new Set([...I.KEYS.filter(k => /^(prize|amount|table\.amount)\./.test(k)),
  'term.label', 'term.prev', 'term.old', 'draw.next', 'ladder.item', 'ellipsis'])
/** 最寬的期別（11 月期：兩位數月份 + Nov-Dec）與最寬的日期，全部用最壞情況帶進去。 */
const wTerm = L.termLabel('11011')
const wDate = L.dateText(new Date(2021, 11, 28))
const SAMPLES = {
  'foot.exact': [], 'foot.first': [],
  'ladder.head': [], 'ladder.foot': [],
  'my.head': [12], 'my.none': [], 'my.checked': [wTerm], 'my.wins': [12], 'my.wins1': [],
  'my.more': [7], 'my.total': ['10,200,400'],
  'info.head': [wTerm], 'info.drawn': [wDate], 'info.claim': [wDate, wDate], 'info.claimEst': [wDate, wDate],
  'info.next': [wTerm, L.nextDrawText('11011')], 'info.srcRemote': [], 'info.srcSeed': [],
  'claim.from': [wDate], 'claim.expired': [wDate], 'claim.byEst': [wDate], 'claim.last': [wDate],
  'claim.byDays': [wDate, 30], 'claim.by': [wDate],
  'hint.pending': [wTerm], 'hint.seed': [], 'hint.offline': [wTerm], 'err.noTerm': [wTerm],
  'load.loading': [], 'load.failTitle': [], 'load.failHint': [],
}
// 沒被分類的 key 一律當成錯誤：新增字串卻沒量寬度，正是換語言最常見的破法
eq('每個上眼鏡的 key 都被量過', I.KEYS.filter(k => !PHONE_ONLY.has(k) && !FRAGMENT.has(k) && !(k in SAMPLES)), [])
for (const [key, args] of Object.entries(SAMPLES)) {
  const s = I.t(key, ...args)
  eq(`一行放得下(${String(getTextWidth(s)).padStart(3)}px) ${s}`, measureTextWrap(s, INNER).lineCount, 1)
}
// 中獎清單那一行是「號碼 + 獎項 + 獎金」拼出來的，最長的組合是增開六獎
for (const id of ['super', 'spc', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'addSixth']) {
  const tier = P.tier(id)
  const line = `${P.formatNumber8('24121106', !tier.exact)}   ${tier.name} ${tier.amountText}`
  eq(`中獎列放得下(${String(getTextWidth(line)).padStart(3)}px) ${line}`, measureTextWrap(line, INNER).lineCount, 1)
}
// 頂列三段（左期別 / 中頁碼 / 右時間）
for (const left of [L.termLabel('11505'), I.t('term.prev') + L.termLabel('11503'), I.t('term.old') + wTerm]) {
  const [mid, right] = ['1/6', '12/28 WED 18:29']
  const total = [left, mid, right].reduce((n, s) => n + getTextWidth(s), 0) + 2 * getTextWidth(' ')
  eq(`英文頂列三段放得下(${String(total).padStart(3)}px) ${left}`, total <= INNER - Math.ceil(getTextWidth(' ') * 2), true)
}

I.setLang('zh')
eq('切回中文（預設語言不會被測試污染）', L.termLabel('11505'), '115年 5-6月')

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
