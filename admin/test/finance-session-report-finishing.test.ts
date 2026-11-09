import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { buildFinanceAnalysis, defaultAnalysis, withReports } from '../src/components/features/finance/analysis-model'
import { projectReportPages } from '../src/components/features/finance/report-presentation'
import type { ReportChartData } from '../src/components/features/finance/report-chart'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { financeAuthoredScreen } from '../src/components/features/finance/finance-presentation-copy'
import { appendFinanceContent } from '../src/components/features/finance/finance-records'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  menuScreen: 'overview', epoch: 0 })

test('None removes only the presentation series; saved points, currency and source snapshot remain intact', () => {
  for (const series of ['None', 'Account', 'Tag']) {
    const session = initial()
    const preview = buildFinanceAnalysis(session, { ...defaultAnalysis(), series }, `presentation-${series}`)
    const scoped = withReports(session, { preview })
    const frozen = JSON.stringify(preview)
    const view = nodes(projectReportPages(screens.analysis_chart!, 'analysis_chart', scoped).content)
    const table = view.find(node => node.id === 'analysis-results')!
    const columns = table.props!.columns as { key: string; label: string }[]
    const rows = table.props!.rows as Record<string, string>[]
    assert.deepEqual(columns.map(column => column.label), series === 'None'
      ? ['Month', 'Currency', 'Expense amount'] : ['Month', series, 'Currency', 'Expense amount'])
    assert.equal(rows.length, preview.points.length)
    for (const [index, point] of preview.points.entries()) {
      assert.equal(rows[index]![series === 'None' ? 'c1' : 'c2'], point.currency)
      if (series !== 'None') assert.equal(rows[index]!.c1, point.series)
    }
    const chart = view.find(node => node.id === 'analysis-result-chart')!.props!.reportChart as ReportChartData
    assert.equal(chart.showSeriesLegend, series !== 'None')
    assert.deepEqual(chart.points.map(point => point.value), preview.points.map(point => point.value))
    assert.equal(JSON.stringify(preview), frozen)
    assert.equal(view.find(node => node.id === 'button_2124')!.props!.variant, 'primary')
    assert.equal(view.find(node => node.id === 'analysis-cancel')!.interaction![0]!.targetRoute, 'analysis')
  }
})

test('live report comparisons declare numeric lanes and preserve the committed source snapshot', () => {
  const session = initial()
  for (const [id, tableId, numeric] of [['report_balances', 'report-balances', ['c2']],
    ['report_activity', 'report-activity', ['c1']], ['analysis_sources', 'analysis-source-table', ['c3', 'c4']]] as const) {
    const before = JSON.stringify(session)
    const table = nodes(projectReportPages(screens[id]!, id, session).content).find(node => node.id === tableId)!
    assert.deepEqual(table.presentation, { kind: 'table', numericColumns: [...numeric], stack: id !== 'report_activity' })
    assert.equal(JSON.stringify(session), before)
  }
})

test('a transaction count has no empty currency column and keeps every count', () => {
  const session = initial()
  const preview = buildFinanceAnalysis(session,
    { ...defaultAnalysis(), measure: 'Transaction count', series: 'None' }, 'count')
  const view = nodes(projectReportPages(screens.analysis_chart!, 'analysis_chart', withReports(session, { preview })).content)
  const table = view.find(node => node.id === 'analysis-results')!
  assert.deepEqual((table.props!.columns as { label: string }[]).map(column => column.label), ['Month', 'Transaction count'])
  assert.deepEqual((table.props!.rows as Record<string, string>[]).map(row => Number(row.c1)),
    preview.points.map(point => point.value))
})

test('connection implementation copy leaves only the immutable authored template, never a customer projection', () => {
  const authored = financeAuthoredScreen(screens.connections!)
  assert.equal(nodes(authored.content).some(node => node.id === 'paragraph_1562'), false)
  const text = 'Existing Nessie connection surface. Finance reuses these accounts and tool grants.'
  const projected = appendFinanceContent(authored, [{ id: 'customer-note', component: 'paragraph', props: { text } }])
  assert.equal(nodes(projected.content).find(node => node.id === 'customer-note')!.props!.text, text)
})
