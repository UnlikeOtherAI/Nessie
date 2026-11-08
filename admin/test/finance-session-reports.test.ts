import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceMovement, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { setFinanceSearch } from '../src/components/features/finance/finance-search'
import { commitLedgerMovement, financeMovement } from '../src/components/features/finance/ledger-model'
import { commitLedgerTransferRecord } from '../src/components/features/finance/ledger-mutation'
import { selectFinanceReportSnapshot } from '../src/components/features/finance/report-model'
import { buildFinanceAnalysis, defaultAnalysis, selectFinanceAnalysis } from '../src/components/features/finance/analysis-model'
import { projectReportPages } from '../src/components/features/finance/report-presentation'
import { selectFinanceReportScope } from '../src/components/features/finance/settings-model'
import type { MockScreen } from '../src/components/features/finance/mock-types'
import { reportNavigationPath, withReportRoute } from '../src/components/features/finance/report-route'

const initial = (): FinanceSession => ({ fields: {}, savedFields: {}, state: {}, epoch: 0,
  menuScreen: 'overview', records: initialFinanceRecords() })
const scope = { from: '2026-11-01', to: '2026-11-04', currency: 'GBP', timezone: 'Europe/London', yearStart: 'January' }
const snapshot = (session: FinanceSession) => selectFinanceReportSnapshot(session, scope)
const movement = (id: string, patch: Partial<FinanceMovement> = {}): FinanceMovement => ({ id, payee: id,
  account: 'Main account', accountId: 'main', currency: 'GBP', date: '2026-11-02', amount: '-10.00',
  kind: 'expense', category: 'Travel', reference: '', ...patch })
const command = (session: FinanceSession, screen: string, nodeId: string, destination: string) =>
  applyFinanceCommand(session, { screen, nodeId, actions: [{ type: 'navigation', targetRoute: destination }] })
const fields = (session: FinanceSession, screen: string, values: Record<string, string>) => Object.entries(values)
  .reduce((current, [id, value]) => setFinanceSearch(current, screen, id, value), session)
const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>

test('canonical cash seeds, refunds and missing currency rate produce one coherent immutable snapshot', () => {
  const session = initial(), result = snapshot(session)
  assert.equal(result.totals.incomeMinor, 95000)
  assert.equal(result.totals.complete, false)
  assert.equal(result.totals.spendingMinor, 114800)
  assert.deepEqual(result.exclusions, [{ movementId: 'eur-cloud', reason: 'missing-rate' }])
  assert.equal(result.categories.find(item => item.category === 'Office supplies')!.spendingMinor, 8340)
  assert.equal(new Set(result.sourceMovementIds).size, result.sources.length)
  assert.ok(Object.isFrozen(result.sources[0]!.allocations))
  assert.equal(Object.keys(session.records.movements).includes('rent'), false)
})
test('imports, edits, deletion and refund cash affect totals, category, activity and balance once', () => {
  let session = initial()
  const before = snapshot(session)
  session = commitLedgerMovement(session, movement('imported', { importId: 'csv-1' }))
  let current = snapshot(session)
  assert.equal(current.totals.spendingMinor, before.totals.spendingMinor + 1000)
  assert.equal(current.activity.find(day => day.date === '2026-11-02')!.count,
    before.activity.find(day => day.date === '2026-11-02')!.count + 1)
  assert.equal(current.balances.find(account => account.accountId === 'main')!.minor,
    before.balances.find(account => account.accountId === 'main')!.minor - 1000)
  session = commitLedgerMovement(session, movement('imported', { amount: '-25.00', category: 'Office supplies' }))
  session = commitLedgerMovement(session, movement('refund-new', { kind: 'refund', amount: '5.00', category: 'Office supplies' }))
  current = snapshot(session)
  assert.equal(current.categories.find(item => item.category === 'Office supplies')!.spendingMinor, 10340)
  session = commitLedgerMovement(session, movement('imported', { deleted: true }))
  assert.equal(snapshot(session).totals.spendingMinor, before.totals.spendingMinor - 500)
  assert.equal(before.totals.spendingMinor, 114800)
})
test('split allocation scopes include only committed selected category shares and relevant refunds', () => {
  let session = initial()
  session = commitLedgerMovement(session, { ...financeMovement(session, 'office')!, splits: [
    { amount: '70.00', category: 'Office supplies' }, { amount: '50.00', category: 'Travel' }] })
  session = commitLedgerMovement(session, movement('unrelated'))
  const result = selectFinanceReportSnapshot(session, { ...scope, categories: ['Office supplies'] })
  assert.equal(result.totals.spendingMinor, 3340)
  assert.deepEqual([...result.sourceMovementIds].sort(), ['office', 'office-refund', 'paper-refund'].sort())
  assert.equal(result.sources.find(item => item.movementId === 'office')!.originalAmount, '-120.00')
  assert.equal(snapshot(session).totals.spendingMinor, 115800)
})
test('exact dated rates, correction and currency precision agree with original amounts and exclusions', () => {
  const session = initial()
  session.records.rates = [{ from: 'EUR', to: 'GBP', date: '2026-11-01', rate: '0.5', source: 'Wrong date' }]
  assert.equal(snapshot(session).exclusions[0]!.reason, 'missing-rate')
  session.records.rates.push({ from: 'EUR', to: 'GBP', date: '2026-11-02', rate: '0.87', source: 'Reviewed rate' })
  const corrected = snapshot(session)
  assert.equal(corrected.totals.spendingMinor, 117323)
  assert.equal(corrected.totals.complete, true)
  assert.equal(corrected.sources.find(item => item.movementId === 'eur-cloud')!.conversion!.rate, '0.87')
  session.records.rates[1]!.rate = 'Infinity'
  assert.equal(snapshot(session).totals.spendingMinor, 114800)
  assert.equal(corrected.totals.spendingMinor, 117323)
  const other = selectFinanceReportSnapshot(session, { ...scope, currency: 'EUR' })
  assert.equal(other.totals.spendingMinor, 2900)
  assert.equal(other.totals.incomeMinor, 0)
})
test('transfers and adjustments affect balances and counts, fees affect spending, obligations never double count cash', () => {
  let session = initial()
  const before = snapshot(session)
  session = commitLedgerTransferRecord(session, { id: 'report-transfer', fromId: 'main', toId: 'reserve',
    sent: '100.00', received: '100.00', fee: '0.00', date: '2026-11-02', movementIds: [] })
  session = commitLedgerMovement(session, movement('adjustment', { kind: 'adjustment', amount: '50.00' }))
  session = commitLedgerMovement(session, movement('fee', { kind: 'fee', amount: '-2.50' }))
  const result = snapshot(session)
  assert.equal(result.totals.spendingMinor, before.totals.spendingMinor + 250)
  assert.equal(result.balances.find(item => item.accountId === 'main')!.minor,
    before.balances.find(item => item.accountId === 'main')!.minor - 5250)
  assert.equal(result.sources.length, before.sources.length + 4)
})

test('dated conversions round positive and negative half minor units symmetrically without mixing precision', () => {
  let session = initial()
  session.records.ledger.accounts.kwd = { ...session.records.ledger.accounts.main!, id: 'kwd', name: 'KWD cash',
    currency: 'KWD', opening: '0.000' }
  session = commitLedgerMovement(session, movement('kwd-expense', { accountId: 'kwd',
    currency: 'KWD', amount: '-0.005' }))
  session = commitLedgerMovement(session, movement('kwd-refund', { accountId: 'kwd', currency: 'KWD',
    amount: '0.005', kind: 'refund' }))
  session.records.rates = [{ from: 'KWD', to: 'GBP', date: '2026-11-02', rate: '1', source: 'Reviewed' }]
  const result = snapshot(session)
  assert.equal(result.sources.find(item => item.movementId === 'kwd-expense')!.convertedMinor, -1)
  assert.equal(result.sources.find(item => item.movementId === 'kwd-refund')!.convertedMinor, 1)
})
test('date, account, category, tag and currency scope reject unrelated sources', () => {
  let session = commitLedgerMovement(initial(), movement('selected', { tags: 'Studio', category: 'Travel' }))
  session = commitLedgerMovement(session, movement('outside', { date: '2026-12-01', tags: 'Studio' }))
  const result = selectFinanceReportSnapshot(session, { ...scope, accountIds: ['main'], categories: ['Travel'],
    tags: ['Studio'], currencies: ['GBP'] })
  assert.deepEqual(result.sourceMovementIds, ['selected'])
})
test('NaN, invalid dates, invalid split and inverted report periods cannot create finite-looking totals', () => {
  let session = initial()
  for (const [id, patch] of Object.entries({ nan: { amount: 'NaN' }, date: { date: '2026-02-30' },
    split: { splits: [{ amount: '3.00', category: 'Travel' }] } })) {
    // Deliberately corrupt retained source data to test the report reader, bypassing the rejecting writer.
    session.records.movements[id] = movement(id, patch)
  }
  const result = snapshot(session)
  assert.equal(result.totals.spendingMinor, 114800)
  assert.equal(result.exclusions.length, 4)
  assert.throws(() => selectFinanceReportSnapshot(session, { ...scope, from: '2026-12-01' }))
  assert.throws(() => selectFinanceReportSnapshot(session, { ...scope, to: 'not a date' }))
})
test('all eleven analysis fields govern preview, Save is idempotent and Cancel preserves saved snapshot', () => {
  let session = command(initial(), 'analysis', 'button_1372', 'analysis_new').session
  session = fields(session, 'analysis_new', { input_2106: 'Studio sources', input_2107: '2026-11-01',
    input_2108: '2026-11-03', select_2110: 'Expense amount', select_2111: 'Supplier', select_2112: 'Tag',
    select_2114: 'All accounts', select_2115: 'All categories', input_2116: 'Studio', select_2117: 'Line',
    select_2118: 'Convert using dated rates' })
  session = command(session, 'analysis_new', 'button_2119', 'analysis_chart').session
  const preview = selectFinanceAnalysis(session)
  assert.equal(preview.definition.name, 'Studio sources')
  assert.equal(preview.definition.chart, 'Line')
  assert.equal(preview.points.find(point => point.group === 'OfficeLab')!.value, 120)
  assert.ok(preview.points.every(point => point.series.includes('Studio') && point.currency === 'GBP'))
  session = command(session, 'analysis_chart', 'button_2124', 'analysis').session
  session = command(session, 'analysis_chart', 'button_2124', 'analysis').session
  assert.equal(Object.keys(session.records.reports.analyses).length, 2)
  session = command(session, 'analysis', `analysis-open:${preview.id}`, 'analysis_chart').session
  session = command(session, 'analysis_chart', 'button_2125', 'analysis_new').session
  session = fields(session, 'analysis_new', { input_2106: 'Discard me', input_2107: '2027-12-31' })
  assert.equal(command(session, 'analysis_new', 'button_2119', 'analysis_chart').destination, 'analysis_new')
  session = command(session, 'analysis_new', 'analysis-cancel', 'analysis').session
  assert.deepEqual(session.records.reports.analyses[preview.id], preview)
})
test('analysis original currencies remain separate; empty tag result and count use actual sources', () => {
  const definition = { ...defaultAnalysis(), from: scope.from, to: scope.to, category: 'All categories', accounts: 'All accounts' }
  const result = buildFinanceAnalysis(initial(), definition, 'original')
  assert.deepEqual([...new Set(result.points.map(point => point.currency))].sort(), ['EUR', 'GBP'])
  assert.equal(buildFinanceAnalysis(initial(), { ...definition, tag: 'No such tag' }, 'empty').points.length, 0)
  const count = buildFinanceAnalysis(initial(), { ...definition, measure: 'Transaction count', series: 'None' }, 'count')
  assert.equal(count.points.reduce((sum, point) => sum + point.value, 0), 15)
})
test('committed preference defaults and report snapshot survive draft changes and retry', () => {
  let session = fields(initial(), 'reporting_preferences', { select_1441: 'CZK', select_1442: 'Europe/Prague', select_1443: 'April' })
  session = command(session, 'reporting_preferences', 'button_1445', 'preferences').session
  assert.equal(selectFinanceReportScope(session).currency, 'CZK')
  session = command(session, 'reports', 'section_1311', 'report_income').session
  const committed = session.records.reports.current!
  assert.equal(committed.scope.timezone, 'Europe/Prague')
  assert.equal(committed.scope.yearStart, 'April')
  assert.deepEqual(committed.financialYear, { from: '2026-04-01', to: '2027-03-31' })
  session = fields(session, 'reports', { input_1301: '2026-12-31', input_1302: '2026-11-01' })
  assert.equal(command(session, 'reports', 'section_1311', 'report_income').destination, 'reports')
  session = command(session, 'report_failed', 'button_1397', 'report_income').session
  assert.deepEqual(session.records.reports.current, committed)
})
test('category drilldown projection excludes unrelated imports and uses retained split category/scope', () => {
  let session = commitLedgerMovement(initial(), movement('unrelated'))
  session = command(session, 'reports', 'section_1317', 'report_categories').session
  session = command(session, 'report_categories', 'report-category:Office%20supplies', 'account').session
  const text = JSON.stringify(projectReportPages(screens.account!, 'account', session))
  assert.match(text, /OfficeLab/)
  assert.doesNotMatch(text, /unrelated/)
  assert.doesNotMatch(text, /Studio rent/)
  assert.match(text, /2026-11-01/)
})

test('report source identity travels with its address and a normal menu address retires the filter', () => {
  let session = command(initial(), 'reports', 'section_1317', 'report_categories').session
  session = command(session, 'report_categories', 'report-category:Office%20supplies', 'account').session
  const sourceId = session.records.reports.source!.id
  assert.equal(reportNavigationPath('/finance/account', session), `/finance/account?reportSource=${sourceId}`)
  assert.equal(withReportRoute(session, sourceId).records.reports.source!.category, 'Office supplies')
  assert.equal(withReportRoute(session).records.reports.source, undefined)
  assert.equal(withReportRoute(session, 'retired-selection').records.reports.source, undefined)
  session = setFinanceSearch(session, 'transactions', 'input_559', 'An unrelated prior search')
  session = command(session, 'report_income', 'button_1340', 'transactions').session
  assert.equal(session.records.collections.transactions.query, '')
})

test('committed source edits refresh the active report scope while Cancel and saved analyses keep their snapshots', () => {
  let session = command(initial(), 'reports', 'section_1311', 'report_income').session
  const before = session.records.reports.current!, saved = session.records.reports.analyses.travel
  session = fields(session, 'transaction_edit', { input_638: '121.00' })
  const cancelled = command(session, 'transaction_edit', 'button_646', 'transaction').session
  assert.equal(cancelled.records.reports.current, before)
  session = fields(cancelled, 'transaction_edit', { input_638: '121.00' })
  session = command(session, 'transaction_edit', 'button_645', 'transaction').session
  assert.equal(session.records.reports.current!.totals.spendingMinor, before.totals.spendingMinor + 100)
  assert.equal(before.totals.spendingMinor, 114800)
  assert.equal(session.records.reports.analyses.travel, saved)
})

test('saved analysis and original source facts survive later edits/deletion and archived account history', () => {
  let session = initial()
  const saved = selectFinanceAnalysis(session)
  session = command(session, 'statements', 'october', 'statement_october').session
  session = command(session, 'statement_october', 'ledger-reopen-statement', 'reconcile_reopen').session
  session = fields(session, 'reconcile_reopen', { input_902: 'Review retained travel deletion' })
  session = command(session, 'reconcile_reopen', 'button_903', 'reconcile_match').session
  session = commitLedgerMovement(session, { ...financeMovement(session, 'travel-train')!, deleted: true })
  session.records.ledger.accounts.main!.archived = true
  assert.deepEqual(selectFinanceAnalysis(session), saved)
  assert.equal(saved.points.reduce((sum, point) => sum + point.value, 0), 57)
  const refreshed = buildFinanceAnalysis(session, defaultAnalysis(), 'new')
  assert.equal(refreshed.points.reduce((sum, point) => sum + point.value, 0), 29)
  assert.equal(snapshot(session).balances.find(account => account.accountId === 'main')!.archived, true)
  assert.equal(saved.snapshot.sources.find(item => item.movementId === 'travel-train')!.originalAmount, '-28.00')
})
