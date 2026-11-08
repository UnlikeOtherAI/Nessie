import { appendFinanceContent, financeButton, financeMoney, financeParagraph, financeRecordRow,
  mapFinanceScreen, replaceFinanceBody, type FinanceSession } from './finance-records'
import { applicableReportRate, selectFinanceReportSnapshot, type FinanceReportSnapshot, type ReportSource } from './report-model'
import { analysisDefinition, selectFinanceAnalysis } from './analysis-model'
import { analysisReportChart, incomeReportChart, reportChartNode } from './report-chart'
import { currencyPrecision, financeMovement, ledgerAmount } from './ledger-model'
import { selectFinancePreferences, selectFinanceReportScope } from './settings-model'
import { ledgerDetailRoute } from './ledger-identity'
import { replaceFinanceRecords } from './finance-collections'
import type { MockNode, MockScreen } from './mock-types'

const textKey = (id: string, key: string): MockNode => ({ id, component: 'paragraph', props: { textKey: key } })
const exclusionKeys = { 'missing-rate': 'missingRate', 'invalid-amount': 'invalidAmount',
  'invalid-date': 'invalidDate', 'invalid-split': 'invalidSplit', transfer: 'transfer', adjustment: 'adjustment' }
const control = (id: string, key: string, route: string): MockNode => ({ ...financeButton(id, '', route),
  props: { labelKey: key } })
const table = (id: string, labels: string[], rows: string[][], numeric: number[] = [], stack = true): MockNode => ({
  id, component: 'table', presentation: { kind: 'table', numericColumns: numeric.map(index => `c${index}`), stack },
  props: { columns: labels.map((label, index) => ({ key: `c${index}`, label })),
    rows: rows.map(row => Object.fromEntries(row.map((value, index) => [`c${index}`, value]))) } })
const recordGroup = (id: string, rows: MockNode[]): MockNode => ({ id, component: 'section',
  layout: { type: 'stack', separators: 'between' }, children: rows })
const money = (minor: number, currency: string) => financeMoney(ledgerAmount(minor, currency), currency)
const scopeText = (snapshot: FinanceReportSnapshot): string => `${snapshot.scope.from}–${snapshot.scope.to}`
  + ` · ${snapshot.scope.currency} · transaction-date cash · ${snapshot.scope.timezone}`
  + (snapshot.financialYear ? ` · Financial year ${snapshot.financialYear.from}–${snapshot.financialYear.to}` : '')
const summary = (snapshot: FinanceReportSnapshot, converted = true): MockNode[] => [
  financeParagraph('report-scope', scopeText(snapshot)), textKey('report-basis', 'reports.basis'),
  ...!converted || snapshot.totals.complete ? [] : [{ id: 'report-partial', component: 'alert', props: { variant: 'warning',
    textKey: 'reports.partialTotals' } }],
  ...snapshot.sourceMovementIds.length ? [] : [textKey('report-empty', 'reports.noData')],
]
const exclusions = (snapshot: FinanceReportSnapshot): MockNode[] => snapshot.sources.filter(item => item.exclusion)
  .map(item => ({ ...textKey(`report-exclusion-${item.movementId}`, `reports.${exclusionKeys[item.exclusion!]}`),
    props: { textKey: `reports.${exclusionKeys[item.exclusion!]}`, textValues: { name: item.payee,
      amount: financeMoney(item.originalAmount, item.currency), date: item.date,
      from: item.currency, to: snapshot.scope.currency } } }))
const conversions = (snapshot: FinanceReportSnapshot): MockNode[] => snapshot.sources.filter(item => item.conversion)
  .map(item => financeParagraph(`report-rate-${item.movementId}`,
    `${item.payee} · ${financeMoney(item.originalAmount, item.currency)} · ${item.date}: `
    + `${money(item.convertedMinor!, snapshot.scope.currency)} · 1 ${item.currency} = ${item.conversion!.rate} `
    + `${snapshot.scope.currency} · ${item.conversion!.source}`))
const sourceRows = (session: FinanceSession, snapshot: FinanceReportSnapshot, category?: string): MockNode[] =>
  snapshot.sources.filter(item => !category || item.allocations.some(part => part.category === category))
    .map(item => {
      const value = category ? item.allocations.filter(part => part.category === category)
        .reduce((sum, part) => sum + part.originalMinor, 0) : item.originalMinor
      const row = financeRecordRow(`movement-${item.movementId}`, item.payee,
        `${item.date} · ${item.account} · ${category ?? item.allocations.map(part => part.category).join(' / ')}`,
        value === undefined ? item.originalAmount : money(value, item.currency),
        ledgerDetailRoute(item.movementId), item.movementId)
      // The frozen source remains inspectable after deletion, but cannot reopen a retired live movement.
      return financeMovement(session, item.movementId) ? row : { ...textKey(`retired-${item.movementId}`,
        'reports.deletedSource'), props: { textKey: 'reports.deletedSource', textValues: {
          name: item.payee, date: item.date, amount: financeMoney(item.originalAmount, item.currency) } } }
    })
const sourceTable = (sources: ReportSource[], currency: string): MockNode => table('analysis-source-table',
  ['Date', 'Entry', 'Account', 'Original', 'Converted / exclusion'], sources.map(item => [item.date, item.payee,
    item.account, financeMoney(item.originalAmount, item.currency),
    item.exclusion ? '—' : money(item.convertedMinor!, currency)]), [3, 4])

export const projectReportPages = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const snapshot = session.records.reports.current ?? selectFinanceReportSnapshot(session)
  if (id === 'reports') {
    const scope = selectFinanceReportScope(session)
    return mapFinanceScreen(screen, node => node.id === 'paragraph_1305' ? { ...node,
      props: { text: `Transaction-date cash · ${selectFinancePreferences(session).timezone} · transfers excluded` } }
      : ['input_1301', 'input_1302'].includes(node.id) ? { ...node, props: { ...node.props,
        value: node.id === 'input_1301' ? scope.from : scope.to } } : node)
  }
  if (id === 'report_income') return replaceFinanceBody(screen, [...summary(snapshot), {
    id: 'report-totals', component: 'row', children: [['Income', snapshot.totals.incomeMinor],
      ['Spending', snapshot.totals.spendingMinor], ['Difference', snapshot.totals.differenceMinor]]
      .map(([label, value], index) => ({ id: `report-total-${index}`, component: 'stat',
        props: { label, value: !snapshot.totals.complete && !snapshot.sources.some(item => !item.exclusion)
          ? '—' : money(Number(value), snapshot.scope.currency) } })),
  }, reportChartNode('report-income-chart', incomeReportChart(snapshot)), ...conversions(snapshot), ...exclusions(snapshot),
    financeButton('button_1340', 'Inspect source transactions', 'transactions'),
    financeButton('button_1341', 'Review rates', 'exchange_rates'),
    financeButton('button_1342', 'Ask agent about this report', 'agent_report_request')])
  if (id === 'report_categories') return replaceFinanceBody(screen, [...summary(snapshot),
    reportChartNode('report-category-chart', { kind: 'Bar', title: 'Spending by category',
      emptyKey: snapshot.sources.length ? 'reports.noConverted' : 'reports.noData',
      points: snapshot.categories.map(item => ({ label: item.category, series: 'Spending', currency: snapshot.scope.currency,
        value: item.spendingMinor / 10 ** currencyPrecision(snapshot.scope.currency) })) }),
    recordGroup('report-category-rows', snapshot.categories.map(item =>
      financeRecordRow(`report-category:${encodeURIComponent(item.category)}`,
        item.category, snapshot.scope.currency, money(item.spendingMinor, snapshot.scope.currency), 'account'))),
    ...exclusions(snapshot), financeButton('button_1359', 'Change categories', 'categories'),
    financeButton('button_1360', 'Ask agent to explain changes', 'agent_report_request')])
  if (id === 'report_balances') return replaceFinanceBody(screen, [...summary(snapshot, false),
    table('report-balances', ['Account', 'Currency', `Recorded balance · ${snapshot.scope.to}`],
      snapshot.balances.map(item => [item.account, item.currency, money(item.minor, item.currency)]), [2]),
    financeParagraph('report-balance-basis', 'Balances include opening amounts and all committed cash through the end date, '
      + 'including transfers, fees and adjustments. Original currencies remain separate; archived accounts retain history.'),
    financeButton('button_1365', 'Review rates', 'exchange_rates')])
  if (id === 'report_activity') return replaceFinanceBody(screen, [...summary(snapshot, false),
    table('report-activity', ['Date', 'Transaction count'], snapshot.activity.map(day => [day.date, String(day.count)]),
      [1], false),
    financeParagraph('report-activity-basis', 'Counts include transfers, fees and adjustments once per cash movement. '
      + 'Splits are one movement. Invoice obligations and receipt documents are not cash.'),
    financeButton('button_2867', 'Inspect transactions', 'transactions')])
  if (id === 'report_empty') return replaceFinanceBody(screen, [...summary(snapshot), ...exclusions(snapshot),
    financeButton('button_1393', 'Change period', 'reports'), financeButton('button_1394', 'Import statement', 'import_upload')])
  if (session.records.reports.source && ['account', 'transactions', 'transactions_page_2'].includes(id)) {
    const { category, origin } = session.records.reports.source
    let result = replaceFinanceRecords(screen, sourceRows(session, snapshot, category), true)
    // Remove account balance/toolbar claims from a category's report-only source view.
    if (id === 'account') result = replaceFinanceBody(screen, [
      financeParagraph('report-source-scope', `${category ?? ''} · ${scopeText(snapshot)}`),
      recordGroup('report-source-rows', sourceRows(session, snapshot, category)),
      control('finance-close-report-scope', 'reports.returnReport', origin),
    ])
    else result = appendFinanceContent(result, [financeParagraph('report-source-scope', scopeText(snapshot)),
      control('finance-close-report-scope', 'reports.returnReport', origin)])
    return id === 'account' ? mapFinanceScreen(result, node => node.component === 'heading'
      && node.props?.level === 1 ? { ...node, props: { ...node.props, text: category } }
      : node.interaction?.some(action => action.targetRoute === 'accounts') ? { ...node,
        interaction: [{ type: 'navigation', targetRoute: origin }] } : node) : result
  }
  if (id === 'analysis') {
    const saved = session.records.reports.analyses
    const examples = saved.travel ? [] : [selectFinanceAnalysis({ ...session, records: { ...session.records,
      reports: { ...session.records.reports, selectedAnalysisId: 'travel', preview: undefined } } })]
    return replaceFinanceRecords(screen, [...examples, ...Object.values(saved)].map(item =>
      financeRecordRow(`analysis-open:${item.id}`, item.definition.name,
        `${item.definition.from}–${item.definition.to} · ${item.definition.measure}`,
        item.definition.chart, 'analysis_chart')))
  }
  if (id === 'analysis_new') {
    const definition = analysisDefinition(session)
    return appendFinanceContent(mapFinanceScreen(screen, node => node.id === 'select_2115' ? { ...node,
      props: { ...node.props, options: [...new Set(['All categories', definition.category,
        ...session.records.categories.filter(item => !item.archived).map(item => item.name)])] } } : node),
    [control('analysis-cancel', 'reports.cancel', 'analysis')])
  }
  if (['analysis_chart', 'analysis_sources'].includes(id)) {
    const result = selectFinanceAnalysis(session), definition = result.definition
    const withSeries = definition.series !== 'None', withCurrency = definition.measure !== 'Transaction count'
    const columns = [definition.group, ...withSeries ? [definition.series] : [],
      ...withCurrency ? ['Currency'] : [], definition.measure]
    const scope = `${definition.name} · ${definition.from}–${definition.to} · ${definition.measure}`
      + ` · ${definition.accounts} · ${definition.category} · ${definition.tag || '—'} · ${definition.currencies}`
      + ` · ${result.snapshot.scope.timezone} · Financial year begins ${result.snapshot.scope.yearStart} ${result.snapshot.scope.yearStartDay ?? 1}`
    const body = [financeParagraph('analysis-scope', scope), textKey('analysis-basis', 'reports.basis')]
    if (id === 'analysis_chart') body.push(reportChartNode('analysis-result-chart', analysisReportChart(result)),
      table('analysis-results', columns, result.points.map(point =>
        [point.group, ...withSeries ? [point.series] : [], ...withCurrency ? [point.currency] : [],
          point.currency ? financeMoney(point.value, point.currency) : String(point.value)]),
      [columns.length - 1]),
      ...definition.currencies === 'Convert using dated rates'
        ? [...conversions(result.snapshot), ...exclusions(result.snapshot)] : [],
      { ...financeButton('button_2124', 'Save analysis', 'analysis'), props: { label: 'Save analysis', variant: 'primary' } },
      financeButton('button_2125', 'Edit analysis', 'analysis_new'),
      control('button_2126', 'reports.transactions', 'analysis_sources'), control('analysis-cancel', 'reports.cancel', 'analysis'))
    else body.push(sourceTable(result.snapshot.sources, result.snapshot.scope.currency), ...exclusions(result.snapshot),
      financeButton('button_2767', 'Back to analysis', 'analysis_chart'))
    return replaceFinanceBody(mapFinanceScreen(screen, node => node.component === 'heading' && node.props?.level === 1
      ? { ...node, props: { ...node.props, text: id === 'analysis_chart' ? definition.name
        : `${definition.name} · source entries` } } : node), body)
  }
  if (id === 'eur_cloud_transaction') {
    const movement = financeMovement(session, 'eur-cloud')
    const currency = selectFinancePreferences(session).currency
    const rate = movement && applicableReportRate(session, movement.currency, currency, movement.date)
    return mapFinanceScreen(screen, node => node.id !== 'paragraph_2329' || !movement ? node : { ...node,
      props: { text: `Original amount: ${financeMoney(movement.amount, movement.currency)} · ${movement.date}. `
        + (currency === movement.currency ? 'No conversion required.' : rate
          ? `1 ${rate.from} = ${rate.rate} ${rate.to} · ${rate.date} · ${rate.source}. `
            + `${financeMoney(Number(movement.amount) * Number(rate.rate), currency)} included in converted totals.`
          : `${movement.currency} → ${currency}: rate is missing for ${movement.date}; excluded from converted totals.`) } })
  }
  if (id === 'agent_report_request') return appendFinanceContent(screen,
    [financeButton('finance-send-report', 'Send message', 'agent_received')])
  return screen
}
