import type { MockNode } from './mock-types'
import type { FinanceReportSnapshot } from './report-model'
import type { AnalysisResult } from './analysis-model'
import { currencyPrecision } from './ledger-model'

export type ReportChartData = {
  kind: 'Bar' | 'Line' | 'Pie'; title: string
  emptyKey?: string
  showSeriesLegend?: boolean; seriesLabel?: string
  points: { label: string; series: string; currency: string; value: number }[]
}
export const reportChartNode = (id: string, chart: ReportChartData): MockNode => ({ id, component: 'image',
  props: { reportChart: chart } })
export const incomeReportChart = (snapshot: FinanceReportSnapshot): ReportChartData => ({ kind: 'Bar',
  title: 'Income and spending', emptyKey: snapshot.sources.length ? 'reports.noConverted' : 'reports.noData',
  points: snapshot.activity.filter(day => snapshot.sources.some(item => item.date === day.date && !item.exclusion))
    .flatMap(day => {
    const sources = snapshot.sources.filter(item => item.date === day.date && !item.exclusion)
    return ['Income', 'Spending'].map(series => ({ label: day.date, series, currency: snapshot.scope.currency,
      value: sources.filter(item => {
        const income = item.kind === 'income' || item.kind === 'refund' && item.originalMinor! < 0
        return series === 'Income' ? income : !income
      })
        .reduce((sum, item) => sum + item.allocations.filter(part => !snapshot.scope.categories?.length
          || snapshot.scope.categories.includes(part.category))
          .reduce((total, part) => total + part.convertedMinor!, 0), 0)
        * (series === 'Spending' ? -1 : 1) / 10 ** currencyPrecision(snapshot.scope.currency) }))
  }) })
export const analysisReportChart = (analysis: AnalysisResult): ReportChartData => ({
  kind: analysis.definition.chart as ReportChartData['kind'], title: analysis.definition.name,
  showSeriesLegend: analysis.definition.series !== 'None', seriesLabel: analysis.definition.measure,
  emptyKey: analysis.definition.currencies === 'Convert using dated rates' && analysis.snapshot.sources.length
    ? 'reports.noConverted' : 'reports.noData',
  points: analysis.points.map(point => ({ ...point,
    label: point.group })) })
