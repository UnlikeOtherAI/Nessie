import {
  type FinanceForecastAssessment, type FinanceForecastCellArtifact, type FinanceForecastProtocol,
  type FinanceForecastWithholdReason,
} from '@nessie/schemas'
import { financeMoneyToMinorUnits } from '../finance-money/index.js'
import { forecastRowKey } from './protocol.js'
import { type ForecastActuals } from './validation.js'

type CellAssessment = FinanceForecastAssessment['cells'][number]
const abs = (value: bigint) => value < 0n ? -value : value
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n)
function aggregate(cell: FinanceForecastCellArtifact, actuals: ForecastActuals, memberKeys?: Set<string>) {
  const rows = cell.population.exposure.filter(x => !memberKeys || memberKeys.has(forecastRowKey(x)))
  const origins = [...new Set(cell.population.exposure.map(x => x.origin))]
  const values = new Map(['candidate', 'contractual', 'historical'].map(kind => [kind,
    new Map(cell.forecasts.find(x => x.kind === kind)!.rows.map(x =>
      [forecastRowKey(x), financeMoneyToMinorUnits(x.point)]))]))
  const actualByOrigin = origins.map(origin => sum(rows.filter(x => x.origin === origin)
    .map(x => actuals.get(forecastRowKey(x))!)))
  const predictions = (kind: string) => origins.map(origin => sum(rows.filter(x => x.origin === origin)
    .map(x => values.get(kind)!.get(forecastRowKey(x))!)))
  const error = (kind: string) => sum(predictions(kind).map((x, i) => abs(x - actualByOrigin[i]!)))
  const actual = sum(actualByOrigin), predicted = sum(predictions('candidate'))
  return { actual, predicted, error: { candidate: error('candidate'), contractual: error('contractual'),
    historical: error('historical') }, origins: origins.length }
}
function intervalMetrics(cell: FinanceForecastCellArtifact, actuals: ForecastActuals,
  baseline: 'contractual' | 'historical'): CellAssessment['intervalMetrics'] {
  const origins = [...new Set(cell.population.exposure.map(x => x.origin))]
  const result: Record<string, { score: bigint; covered: number }> = {}
  for (const kind of ['candidate', baseline]) {
    const forecast = cell.forecasts.find(x => x.kind === kind)!
    if (forecast.rows.some(row => row.interval80 === null)) return null
    let score = 0n, covered = 0
    for (const origin of origins) {
      const rows = forecast.rows.filter(x => x.origin === origin)
      const lower = sum(rows.map(x => financeMoneyToMinorUnits(x.interval80!.lower)))
      const upper = sum(rows.map(x => financeMoneyToMinorUnits(x.interval80!.upper)))
      const actual = sum(rows.map(x => actuals.get(forecastRowKey(x))!))
      if (lower <= actual && actual <= upper) covered++
      score += upper - lower + 10n * (actual < lower ? lower - actual : actual > upper ? actual - upper : 0n)
    }
    result[kind] = { score, covered }
  }
  return { coveredOrigins: result.candidate!.covered, origins: origins.length,
    candidateScoreSumMinor: result.candidate!.score.toString(),
    baselineScoreSumMinor: result[baseline]!.score.toString(),
    scorePassed: result.candidate!.score <= result[baseline]!.score }
}
function confidenceReasons(protocol: FinanceForecastProtocol,
  evidence: FinanceForecastCellArtifact['pointConfidence']): FinanceForecastWithholdReason[] {
  if (evidence.status === 'unavailable') return ['confidence_unavailable']
  const insufficient = evidence.repetitions < protocol.dependence.repetitions
    || evidence.independentDebtors < protocol.dependence.minimumIndependentDebtors
    || evidence.independentTimeBlocks < protocol.dependence.minimumIndependentTimeBlocks
  return insufficient ? ['confidence_method_unsupported', 'insufficient_support'] : ['confidence_method_unsupported']
}
export function assessForecastCellMetrics(protocol: FinanceForecastProtocol, cell: FinanceForecastCellArtifact,
  actuals: ForecastActuals): CellAssessment {
  const rows = cell.population.exposure
  const summary = aggregate(cell, actuals)
  const invoiceCount = new Set(rows.map(x => x.invoiceId)).size
  const debtorCount = new Set(rows.map(x => x.debtorRef)).size
  const supportPassed = summary.origins >= 26 && invoiceCount >= 200 && debtorCount >= 30
    && rows.some(x => x.settlement === 'unpaid')
    && rows.every(x => Date.parse(x.origin) - Date.parse(x.historyStart) >= 180 * 86400000)
    && cell.coverage.every(x => Date.parse(x.origin) - Date.parse(x.historyCompleteFrom) >= 180 * 86400000)
  const baselineImprovementPassed = [summary.error.contractual, summary.error.historical].every(baseline =>
    baseline === 0n ? summary.error.candidate === 0n : 100n * summary.error.candidate <= 95n * baseline)
  const zeroBaseline = summary.error.contractual === 0n || summary.error.historical === 0n
  const signedBias = summary.predicted - summary.actual
  const biasPassed = summary.actual === 0n ? summary.predicted === 0n
    : 100n * abs(signedBias) <= 5n * abs(summary.actual)
  const totalExposure = sum(rows.map(x => financeMoneyToMinorUnits(x.openingOutstanding)))
  const cohorts: CellAssessment['cohorts'] = protocol.cohorts.map(cohort => {
    const members = rows.filter(x => x.cohorts.includes(cohort.id))
    const distinctInvoices = new Set(members.map(x => x.invoiceId)).size
    const exposure = sum(members.map(x => financeMoneyToMinorUnits(x.openingOutstanding)))
    const material = distinctInvoices >= 50 && 100n * exposure >= 10n * totalExposure
    const metrics = aggregate(cell, actuals, new Set(members.map(forecastRowKey)))
    const passed = [metrics.error.contractual, metrics.error.historical].every(baseline =>
      100n * metrics.error.candidate <= 105n * baseline)
    return { id: cohort.id, material, invoiceCount: distinctInvoices, exposureMinor: exposure.toString(),
      status: material ? 'assessable' : 'insufficient_evidence', regressionPassed: material ? passed : null }
  })
  const cohortPassed = cohorts.every(x => !x.material || x.regressionPassed)
  const pointReasons: FinanceForecastWithholdReason[] = [
    ...(!supportPassed ? ['insufficient_support' as const] : []),
    ...(!baselineImprovementPassed || !biasPassed ? ['point_threshold_failed' as const] : []),
    ...(!cohortPassed ? ['cohort_threshold_failed' as const] : []),
    ...(zeroBaseline ? ['zero_baseline_usefulness_unavailable' as const] : []),
    ...confidenceReasons(protocol, cell.pointConfidence),
  ]
  const intervals = intervalMetrics(cell, actuals, protocol.baselines.interval)
  const pointGates = supportPassed && baselineImprovementPassed && biasPassed && cohortPassed && !zeroBaseline
  return { currency: cell.population.currency, horizon: cell.population.horizon,
    point: { status: supportPassed ? 'assessable' : 'withheld', reasons: [...new Set(pointReasons)],
      deterministicGatesPassed: pointGates, admission: 'withheld' },
    interval80: { status: supportPassed && intervals !== null ? 'assessable' : 'withheld',
      reasons: [...(!supportPassed ? ['insufficient_support' as const] : []),
        ...(intervals === null ? ['interval_missing' as const] : !intervals.scorePassed ? ['interval_score_failed' as const] : []),
        ...confidenceReasons(protocol, cell.intervalConfidence)],
      deterministicGatesPassed: pointGates && intervals !== null && intervals.scorePassed, admission: 'withheld' },
    metrics: { originCount: summary.origins, invoiceCount, debtorCount, actualMinor: summary.actual.toString(),
      predictedMinor: summary.predicted.toString(), signedBiasMinor: signedBias.toString(),
      cumulativeAbsoluteErrorMinor: abs(signedBias).toString(),
      absoluteErrorSums: { candidate: summary.error.candidate.toString(),
        contractual: summary.error.contractual.toString(),
        historical: summary.error.historical.toString() },
      maeDenominator: summary.origins,
      baselineImprovementPassed, biasPassed, supportPassed }, intervalMetrics: intervals, cohorts }
}
