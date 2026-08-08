// 邏輯自測：期別推算、公告頁解析、對獎規則。跑 node logic_test.mjs
// 這支不進 .ehpk（vite 只打包 index.html 進入點的相依）
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const load = async (f) => {
  const src = readFileSync(new URL(`./src/${f}`, import.meta.url), 'utf8')
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  return import('data:text/javascript;base64,' + Buffer.from(
    js.replace(/from '\.\/seed'/g, `from 'data:text/javascript;base64,${Buffer.from(
      ts.transpileModule(readFileSync(new URL('./src/seed.ts', import.meta.url), 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64')}'`)
  ).toString('base64'))
}

const L = await load('lottery.ts')
const P = await load('prize.ts')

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

console.log('\n=== 末 3 碼集合（第一屏的全部內容）===')
eq('11505 六獎末3碼（去重 + 升冪）', P.winningTails(draw).sixth, ['106', '333', '937'])
eq('11505 沒有增開六獎', P.winningTails(draw).addSixth, [])
eq('頭獎撞末3碼只留一個', P.winningTails({ ...draw, firstPrizes: ['24121106', '99999106', '83663333'] }).sixth, ['106', '333'])
eq('增開六獎併進集合並排序', P.winningTails({ ...draw, addSixth: ['442', '079'] }).addSixth, ['079', '442'])
eq('增開六獎與六獎重覆時算六獎（集合不出現兩次）',
  (r => [r.sixth, r.addSixth])(P.winningTails({ ...draw, addSixth: ['106', '079'] })), [['106', '333', '937'], ['079']])
eq('頭獎 10 組 → 10 個末 3 碼全在集合裡', P.winningTails(manyFirst).sixth.length, 10)
eq('法規上限 13 組（頭獎10+增開3）不會少一個',
  (r => r.sixth.length + r.addSixth.length)(P.winningTails({ ...manyFirst, addSixth: ['185', '079', '442'] })), 13)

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

console.log('\n=== 號碼排版 ===')
eq('formatNumber8', P.formatNumber8('38548029'), '3854   8029')
eq('formatNumber8 非 8 碼原樣', P.formatNumber8('123'), '123')
eq('TAIL_GAP 是 12 格（60px）', P.TAIL_GAP.length, 12)

console.log('\n=== 版面寬度（眼鏡實際字型量測，可用寬 560px、行高 27px）===')
const { getTextWidth, measureTextWrap } = await import('@evenrealities/pretext')
const INNER = 560
const G = P.TAIL_GAP
// 本次改版的核心可讀性主張：組間空隙必須比「一整組末 3 碼」還寬，才不可能被看成一串
eq(`組間空隙(${getTextWidth(G)}px) > 一組末 3 碼最寬(${getTextWidth('477')}px)`, getTextWidth(G) > getTextWidth('477'), true)
for (const s of [
  // 末 3 碼速查卡（第一屏）
  '末3碼   200元', '末3碼   200元   1-16/20',
  ['106', '333', '937'].join(G),
  ['477', '477', '477', '477'].join(G),            // 4 組最寬的情況
  `增開  ${['185', '079', '442'].join(G)}`,
  '末4~7碼再比 1千~4萬',
  // 完整號碼卡
  '特別獎   1,000萬', '3854   8029', '8 碼全同 · 末 3 碼不算',
  '頭獎   20萬', '頭獎   20萬   1-4/10', '2412   1106', '末4碼1千 末5碼4千 末6碼1萬 末7碼4萬',
  '特獎   200萬',
  // 我的發票
  '中了 2 張', '2412   1106   六獎 200元', '合計 400 元',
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

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
