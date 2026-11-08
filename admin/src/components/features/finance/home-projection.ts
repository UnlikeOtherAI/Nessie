import { financeButton, financeMoney, financeParagraph, financeRecordRow, mapFinanceScreen, replaceFinanceBody,
  type FinanceSession } from './finance-records'
import { selectFinanceHome } from './home-model'
import { projectHomeRecovery } from './home-recovery'
import { projectRetailRecord } from './retail-projection'
import { ledgerAmount, currencyPrecision } from './ledger-model'
import { reportChartNode, incomeReportChart } from './report-chart'
import { receiptHome } from './receipt-record'
import type { MockNode, MockScreen } from './mock-types'

const text = (id: string, key: string, values?: Record<string, unknown>): MockNode => ({ id, component: 'paragraph',
  props: { textKey: key, textValues: values } })
const control = (id: string, key: string, route: string): MockNode => ({ ...financeButton(id, '', route),
  props: { labelKey: key }, taskDismiss: key === 'cancel' })
const group = (id: string, children: MockNode[]): MockNode => ({ id, component: 'section',
  layout: { separators: 'between' }, children })
const money = (minor: number, currency: string) => financeMoney(ledgerAmount(minor, currency), currency)
const stat = (id: string, label: string, value: string, route: string): MockNode => ({ id, component: 'stat',
  props: { label, value }, interaction: [{ type: 'navigation', targetRoute: route }] })
const section = (id: string, key: string, children: MockNode[]): MockNode => ({ id: `home-choice-${id}`, component: 'section',
  children: [{ id: `home-title-${id}`, component: 'heading', props: { textKey: `home.${key}`, level: 2 } }, ...children] })

export const projectHomeRecord = (screen: MockScreen, id: string, session: FinanceSession,
  screens: Record<string, MockScreen>): MockScreen => {
  if (id.startsWith('retail_')) return projectRetailRecord(screen, id, session)
  if (['offline', 'team_switch'].includes(id)) return projectHomeRecovery(screen, id, session, screens)
  if (id === 'overview_customise') return mapFinanceScreen(screen, node => node.id !== 'row_1072' ? node : {
    ...node, children: [...node.children ?? [], control('home-overview-cancel', 'cancel', 'overview')],
  })
  if (id !== 'overview') return screen
  const home = selectFinanceHome(session), report = home.report, choices = session.records.home.overview
  const cashVisible = choices.income || choices.categories || choices.difference
  const body: MockNode[] = []
  const metrics: MockNode[] = []
  if (choices.receipts) metrics.push(stat('stat_1031', 'Needs review', String(home.receipts.length), 'review_queue'))
  if (choices.reconciliation) metrics.push(stat('stat_1032', 'To reconcile',
    String(home.statements.reduce((sum, item) => sum + item.candidates.length, 0)), 'reconcile'))
  if (choices.invoices) metrics.push(stat('stat_1033', 'Due from customers',
    Object.entries(home.due).map(([currency, minor]) => money(minor, currency)).join(' · ')
      || money(0, report.scope.currency), 'invoices'),
  stat('stat_2340', 'Due to suppliers', home.supplierDue ? money(home.supplierDue.due, home.supplierDue.currency) : '—',
    'payables'))
  if (metrics.length) body.push({ id: 'home-decisions', component: 'grid', props: { columns: 2 }, children: metrics })
  const attention: MockNode[] = []
  if (choices.receipts) attention.push(...home.receipts.map(receipt => financeRecordRow(`receipt-open:${receipt.id}`,
    receipt.values.supplier || receipt.values.reference, [receipt.status, receipt.values.reference,
      receipt.sources.find(source => source.id === receipt.sourceId)?.filename].filter(Boolean).join(' · '),
    receipt.values.total ? financeMoney(receipt.values.total, receipt.values.currency.slice(0, 3)) : '—', receiptHome(receipt.id, session))))
  if (choices.reconciliation) attention.push(...home.statements.map(({ statement, candidates }) => financeRecordRow(
    `home-statement:${statement.id}`, session.records.ledger.accounts[statement.accountId]?.name ?? statement.accountId,
    `${statement.date} · ${candidates.length} entries`, statement.status, 'reconcile_match')))
  if (attention.length) body.push(section('attention', 'attention', [group('home-attention', attention)]))
  if (cashVisible || choices.balances || choices.activity) body.push(financeParagraph('home-period',
    `${report.scope.from}–${report.scope.to} · ${report.scope.currency} · ${report.scope.timezone}`))
  if (cashVisible) body.push(text('home-cash-basis', 'reports.basis'))
  if (cashVisible && !report.totals.complete) body.push({ id: 'home-partial', component: 'alert', props: {
    textKey: 'reports.partialTotals', variant: 'warning' } })
  if (cashVisible) for (const item of report.sources.filter(source => source.exclusion === 'missing-rate')) body.push(
    text(`home-rate-${item.movementId}`, 'reports.missingRate', { name: item.payee,
      amount: financeMoney(item.originalAmount, item.currency), date: item.date,
      from: item.currency, to: report.scope.currency }))
  if (cashVisible && report.sources.some(item => item.exclusion === 'missing-rate')) body.push(
    control('home-rates', 'home.reviewRates', 'exchange_rates'))
  if (choices.income) body.push(section('income', 'income', [reportChartNode('home-income-chart', incomeReportChart(report)),
    control('home-income-report', 'home.openReport', 'report_income')]))
  if (choices.categories) body.push(section('categories', 'categories', [reportChartNode('home-category-chart', {
    kind: 'Bar', title: 'Spending by category', points: report.categories.map(item => ({ label: item.category,
      series: 'Spending', currency: report.scope.currency, value: item.spendingMinor / 10 ** currencyPrecision(report.scope.currency) })),
  }), control('home-category-report', 'home.openReport', 'report_categories')]))
  if (choices.balances) body.push(section('balances', 'balances', [group('home-balances', report.balances.map(account =>
    financeRecordRow(`home-account:${account.accountId}`, account.account, `${account.currency} · ${report.scope.to}`,
      money(account.minor, account.currency), 'accounts'))), control('home-balances-report', 'home.openReport', 'report_balances')]))
  if (choices.difference) body.push(section('difference', 'difference', [stat('home-difference', 'Difference',
    report.totals.complete ? money(report.totals.differenceMinor, report.scope.currency) : '—', 'report_income')]))
  if (choices.activity) body.push(section('activity', 'activity', [reportChartNode('home-activity-chart', {
    kind: 'Bar', title: 'Calendar and activity', points: report.activity.map(day => ({ label: day.date, series: 'Entries',
      currency: '', value: day.count })),
  }), control('home-activity-report', 'home.openReport', 'report_activity')]))
  body.push(control('button_1040', 'home.changeOverview', 'overview_customise'))
  return replaceFinanceBody(screen, body)
}
