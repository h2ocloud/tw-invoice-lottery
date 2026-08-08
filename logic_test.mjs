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

console.log('\n=== 快取形狀驗證（schema 漂移防護）===')
const fakeKv = (raw) => ({ getLocalStorage: async () => raw, setLocalStorage: async () => true })
globalThis.localStorage = { getItem: () => null, setItem: () => {} }
eq('舊 schema（spcPrize 字串）被拒絕', await L.readDrawCache(fakeKv(JSON.stringify(
  { term: '11505', superPrize: '38548029', spcPrize: '10138845', firstPrizes: ['24121106'], addSixth: [] }))), null)
eq('新 schema 通過並標成 cache', (d => d && d.origin)(await L.readDrawCache(fakeKv(JSON.stringify(
  { term: '11505', superPrize: '38548029', spcPrizes: ['10138845'], firstPrizes: ['24121106'], addSixth: [] })))), 'cache')
eq('firstPrizes 空陣列被拒絕', await L.readDrawCache(fakeKv(JSON.stringify(
  { term: '11505', superPrize: '38548029', spcPrizes: [], firstPrizes: [], addSixth: [] }))), null)
eq('壞掉的 JSON 被拒絕', await L.readDrawCache(fakeKv('{not json')), null)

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
eq('formatTail3', P.formatTail3('106'), '1 0 6')

console.log('\n=== 版面寬度（眼鏡實際字型量測，可用寬 560px、行高 27px）===')
const { getTextWidth, measureTextWrap } = await import('@evenrealities/pretext')
const INNER = 560
for (const s of [
  '特別獎   1,000萬', '3854   8029', '8 碼全同',
  '頭獎   20萬', '頭獎   20萬   1-4/10', '2412   1106', '8 碼全同・末 3~7 碼另有獎',
  '六獎   200元', '1 0 6      9 3 7      3 3 3', '末4碼 1千 · 末5碼 4千 · 末6碼 1萬 · 末7碼 4萬',
  '中了 2 張', '2412   1106   六獎 200元', '合計 400 元',
  '我的發票   12 張', '這期都沒中',
  '115年 5-6月   資料', '領獎 115/8/6 - 115/11/5', '下期 115年 7-8月  9/25 開獎', '來源 財政部稅務入口網',
  '26°  115年 5-6月', '115年 7-8月 尚未開獎', '內建快照 · 連上網路後自動更新', '離線 · 使用快取',
  '讀取中獎號碼…', '讀不到中獎號碼', '連上網路後再開一次',
]) eq(`一行放得下(${String(getTextWidth(s)).padStart(3)}px) ${s}`, measureTextWrap(s, INNER).lineCount, 1)

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
