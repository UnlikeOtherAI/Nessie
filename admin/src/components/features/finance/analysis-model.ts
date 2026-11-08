import type { FinanceSession } from './finance-records'
import { currencyPrecision, ledgerDate } from './ledger-model'
import { freezeReport, selectFinanceReportSnapshot, type FinanceReportSnapshot, type ReportQuery } from './report-model'
import { selectFinancePreferences } from './settings-model'

export type AnalysisDefinition = {
  name: string; from: string; to: string; measure: string; group: string; series: string
  accounts: string; category: string; tag: string; chart: string; currencies: string
}
export type AnalysisResult = {
  id: string; definition: AnalysisDefinition; snapshot: FinanceReportSnapshot
  points: { group: string; series: string; currency: string; value: number }[]
}
export type ReportRecords = {
  current?: FinanceReportSnapshot
  source?: { id: string; origin: string; category?: string }; nextSourceId: number
  analyses: Record<string, AnalysisResult>; selectedAnalysisId: string; nextId: number
  analysisDraft?: AnalysisDefinition; preview?: AnalysisResult; analysisError?: string
}
export const analysisFields: Record<string, keyof AnalysisDefinition> = { input_2106: 'name', input_2107: 'from',
  input_2108: 'to', select_2110: 'measure', select_2111: 'group', select_2112: 'series', select_2114: 'accounts',
  select_2115: 'category', input_2116: 'tag', select_2117: 'chart', select_2118: 'currencies' }
export const defaultAnalysis = (): AnalysisDefinition => ({ name: 'Monthly travel by account', from: '2026-06-01',
  to: '2026-10-31', measure: 'Expense amount', group: 'Month', series: 'Account',
  accounts: 'Main account and Company card', category: 'Travel', tag: '', chart: 'Bar',
  currencies: 'Original currencies separately' })
export const initialReportRecords = (): ReportRecords => ({ analyses: {}, selectedAnalysisId: 'travel',
  nextId: 1, nextSourceId: 1 })
export const withReports = (session: FinanceSession, patch: Partial<ReportRecords>): FinanceSession => ({ ...session,
  records: { ...session.records, reports: { ...session.records.reports, ...patch } } })
export const analysisDefinition = (session: FinanceSession): AnalysisDefinition =>
  session.records.reports.analysisDraft ?? session.records.reports.preview?.definition
    ?? session.records.reports.analyses[session.records.reports.selectedAnalysisId]?.definition ?? defaultAnalysis()
export const validAnalysis = (definition: AnalysisDefinition): boolean => Boolean(definition.name.trim())
  && ledgerDate(definition.from) && ledgerDate(definition.to) && definition.from <= definition.to
  && ['Expense amount', 'Income amount', 'Transaction count'].includes(definition.measure)
  && ['Month', 'Category', 'Supplier'].includes(definition.group)
  && ['Account', 'Tag', 'None'].includes(definition.series)
  && ['Main account and Company card', 'All accounts'].includes(definition.accounts)
  && ['Bar', 'Line', 'Pie'].includes(definition.chart)
  && ['Original currencies separately', 'Convert using dated rates'].includes(definition.currencies)

export const buildFinanceAnalysis = (session: FinanceSession, definition: AnalysisDefinition,
  id: string): AnalysisResult => {
  if (!validAnalysis(definition)) throw new Error('Invalid analysis definition')
  const preferences = selectFinancePreferences(session)
  const query: ReportQuery = { ...preferences, from: definition.from, to: definition.to,
    ...definition.accounts !== 'All accounts' ? { accountIds: ['main', 'card'] } : {},
    ...definition.category !== 'All categories' ? { categories: [definition.category] } : {},
    ...definition.tag.trim() ? { tags: [definition.tag.trim()] } : {},
    ...definition.measure === 'Expense amount' ? { flow: 'spending' }
      : definition.measure === 'Income amount' ? { flow: 'income' } : {},
  }
  const snapshot = selectFinanceReportSnapshot(session, query)
  const points = new Map<string, AnalysisResult['points'][number]>()
  for (const source of snapshot.sources) {
    if (source.kind === 'refund' && (definition.measure === 'Expense amount' && source.originalMinor! < 0
      || definition.measure === 'Income amount' && source.originalMinor! > 0)) continue
    const count = definition.measure === 'Transaction count'
    if (source.exclusion && (count ? ['invalid-date', 'invalid-amount', 'invalid-split'].includes(source.exclusion)
      : definition.currencies !== 'Original currencies separately' || source.exclusion !== 'missing-rate')) continue
    // Multi-tag entries form one labelled combination, so a source is counted once, not once per tag.
    const series = definition.series === 'Account' ? source.account
      : definition.series === 'Tag' ? source.tags.join(', ') || '—' : '—'
    const currency = count ? '' : definition.currencies === 'Original currencies separately'
      ? source.currency : query.currency
    const allocations = source.allocations.filter(item => !query.categories?.length
      || query.categories.includes(item.category))
    const parts = !count ? allocations : definition.group !== 'Category' ? [allocations[0]]
      : [...new Map(allocations.map(item => [item.category, item])).values()]
    for (const part of parts) {
      if (!part) continue
      const group = definition.group === 'Month' ? source.date.slice(0, 7)
        : definition.group === 'Supplier' ? source.payee : part.category
      const key = JSON.stringify([group, series, currency])
      const point = points.get(key) ?? { group, series, currency, value: 0 }
      const minor = definition.currencies === 'Original currencies separately' ? part.originalMinor : part.convertedMinor!
      point.value += count ? 1 : (definition.measure === 'Income amount' ? minor : -minor)
        / 10 ** currencyPrecision(currency)
      points.set(key, point)
    }
  }
  return freezeReport({ id, definition: structuredClone(definition), snapshot,
    points: [...points.values()].sort((a, b) => a.group.localeCompare(b.group)) })
}
export const selectFinanceAnalysis = (session: FinanceSession): AnalysisResult => session.records.reports.preview
  ?? session.records.reports.analyses[session.records.reports.selectedAnalysisId]
  ?? buildFinanceAnalysis(session, defaultAnalysis(), 'travel')
export const analysisFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => screen !== 'analysis_new' || !analysisFields[id] ? undefined
  : withReports(session, { analysisDraft: { ...analysisDefinition(session), [analysisFields[id]!]: value },
    analysisError: undefined })
export const analysisFieldValues = (session: FinanceSession, screen: string): Record<string, string> =>
  screen !== 'analysis_new' ? {} : Object.fromEntries(Object.entries(analysisFields)
    .map(([id, key]) => [id, analysisDefinition(session)[key]]))
