import {
  FINANCE_CASH_AMOUNT_HORIZON_HOURS, type FinanceForecastAssessment, type FinanceForecastCellArtifact,
  type FinanceForecastProtocol, type FinanceForecastWithholdReason,
} from '@nessie/schemas'
import { financeMoneyToMinorUnits } from '../finance-money/index.js'
import {
  bootstrapForecastGrid, forecastCoverageGuard, forecastTailRank, type ForecastBootstrapObservation,
} from './bootstrap.js'
import { digestFinanceForecastValue, forecastCellKey, forecastRowKey } from './protocol.js'
import { type ForecastActuals } from './validation.js'
import { forecastCoverageFeasibility } from './feasibility.js'

type Statistics = NonNullable<FinanceForecastAssessment['cells'][number]['statistics']>
/** Freeze this exact descriptor/hash in a new campaign before any final-label or metric access. */
export const FINANCE_FORECAST_STATISTICAL_METHOD = Object.freeze({
  id: 'debtor-circular-moving-block-v1',
  unit: 'debtor_and_time_blocks',
  debtorDraw: 'D_uniform_clusters_with_replacement_shared_across_all_origins',
  timeDraw: 'uniform_circular_weekly_blocks_until_N_origins_truncate_last_draw',
  aggregation: 'recompute_absolute_portfolio_error_after_integer_cluster_weighting',
  pointBound: 'paired_percentile_one_sided_95_with_1.96_monte_carlo_rank_guard',
  coverageBound: 'percentile_two_sided_95_rank_guard_enveloped_by_effective_time_Wilson95',
  minimumTimeBlocks: 8,
  minimumBlockHours: 'max(168,horizon_elapsed_hours)_rounded_up_to_whole_weeks',
  assumptions: 'exchangeable_independent_debtor_clusters_stationary_time_dependence_captured_by_frozen_block',
  random: 'mulberry32_uint32_rejection_sampling_debtors_then_time_each_repetition',
  maximumWeightedTerms: 40000000,
} as const)
export const FINANCE_FORECAST_STATISTICAL_METHOD_HASH = digestFinanceForecastValue(FINANCE_FORECAST_STATISTICAL_METHOD)

function observations(cell: FinanceForecastCellArtifact, actuals: ForecastActuals,
  origins: string[], debtors: string[]): ForecastBootstrapObservation[][] {
  const grid = origins.map(() => debtors.map((): ForecastBootstrapObservation => ({
    actual: 0n, candidate: 0n, contractual: 0n, historical: 0n, lower: 0n, upper: 0n,
  })))
  const originIndex = new Map(origins.map((origin, i) => [origin, i]))
  const debtorIndex = new Map(debtors.map((debtor, i) => [debtor, i]))
  const forecasts = new Map(cell.forecasts.map(x => [x.kind,
    new Map(x.rows.map(row => [forecastRowKey(row), row]))]))
  for (const row of cell.population.exposure) {
    const key = forecastRowKey(row), value = grid[originIndex.get(row.origin)!]![debtorIndex.get(row.debtorRef)!]!
    value.actual += actuals.get(key)!
    for (const kind of ['candidate', 'contractual', 'historical'] as const) {
      value[kind] += financeMoneyToMinorUnits(forecasts.get(kind)!.get(key)!.point)
    }
    const interval = forecasts.get('candidate')!.get(key)!.interval80
    if (!interval) { value.lower = null; value.upper = null }
    else if (value.lower !== null && value.upper !== null) {
      value.lower += financeMoneyToMinorUnits(interval.lower)
      value.upper += financeMoneyToMinorUnits(interval.upper)
    }
  }
  return grid
}
export function assessForecastStatistics(protocol: FinanceForecastProtocol, cell: FinanceForecastCellArtifact,
  actuals: ForecastActuals): Statistics {
  const frozen = protocol.cells.find(x => forecastCellKey(x) === forecastCellKey(cell.population))!
  const origins = [...frozen.origins], debtors = [...new Set(cell.population.exposure.map(x => x.debtorRef))].sort()
  const method = protocol.dependence, blockOrigins = Math.ceil(method.blockHours / 168)
  const effectiveTimeBlocks = Math.floor(origins.length / blockOrigins)
  const reasons: FinanceForecastWithholdReason[] = []
  if (method.methodId !== FINANCE_FORECAST_STATISTICAL_METHOD.id
    || method.methodHash !== FINANCE_FORECAST_STATISTICAL_METHOD_HASH) reasons.push('confidence_method_unsupported')
  if (method.blockHours % 168 !== 0
    || method.blockHours < FINANCE_CASH_AMOUNT_HORIZON_HOURS[cell.population.horizon]) {
    reasons.push('dependence_block_too_short')
  }
  if (debtors.length < method.minimumIndependentDebtors
    || effectiveTimeBlocks < Math.max(method.minimumIndependentTimeBlocks,
      FINANCE_FORECAST_STATISTICAL_METHOD.minimumTimeBlocks)) reasons.push('insufficient_support')
  if (method.repetitions * origins.length * debtors.length
    > FINANCE_FORECAST_STATISTICAL_METHOD.maximumWeightedTerms) reasons.push('statistics_budget_exceeded')
  const evidence: Omit<Statistics, 'evidenceHash'> = {
    status: reasons.length ? 'unavailable' : 'computed', reasons, methodHash: method.methodHash,
    protocolHash: digestFinanceForecastValue(protocol), populationHash: frozen.populationHash,
    predictionsHash: frozen.predictionsHash, labelHash: cell.labelHash, seed: method.seed,
    repetitions: reasons.length ? 0 : method.repetitions, debtorCount: debtors.length,
    blockOrigins, effectiveTimeBlocks, resampleHash: null, paired: null, coverage: null,
    coverageFeasibility: method.methodId === FINANCE_FORECAST_STATISTICAL_METHOD.id
      && method.methodHash === FINANCE_FORECAST_STATISTICAL_METHOD_HASH
      && !reasons.includes('dependence_block_too_short') && debtors.length >= method.minimumIndependentDebtors
      ? forecastCoverageFeasibility(origins.length, blockOrigins, method.repetitions, debtors.length,
        Math.max(method.minimumIndependentTimeBlocks, FINANCE_FORECAST_STATISTICAL_METHOD.minimumTimeBlocks),
        FINANCE_FORECAST_STATISTICAL_METHOD.maximumWeightedTerms) : null,
  }
  if (!reasons.length) {
    const grid = observations(cell, actuals, origins, debtors)
    const samples = bootstrapForecastGrid(grid, blockOrigins, method.seed, method.repetitions)
    evidence.resampleHash = samples.hash
    const rank = forecastTailRank(method.repetitions, 0.05)
    const bound = (values: bigint[]) => ({ lowerImprovementSumMinor: values[rank]!.toString(),
      maeDenominator: origins.length, passed: values[rank]! > 0n })
    evidence.paired = { contractual: bound(samples.contractual), historical: bound(samples.historical) }
    if (cell.forecasts.find(x => x.kind === 'candidate')!.rows.every(x => x.interval80 !== null)) {
      const tail = forecastTailRank(method.repetitions, 0.025)
      const lower = samples.coverage[tail]! / origins.length
      const upper = samples.coverage[method.repetitions - 1 - tail]! / origins.length
      const covered = grid.filter(row => {
        const actual = row.reduce((n, x) => n + x.actual, 0n)
        return row.reduce((n, x) => n + x.lower!, 0n) <= actual
          && actual <= row.reduce((n, x) => n + x.upper!, 0n)
      }).length
      const guard = forecastCoverageGuard(covered, origins.length, effectiveTimeBlocks)
      const conservativeLower = Math.min(lower, guard[0]), conservativeUpper = Math.max(upper, guard[1])
      evidence.coverage = { lower: conservativeLower, upper: conservativeUpper,
        bootstrapLower: lower, bootstrapUpper: upper, effectiveOrigins: effectiveTimeBlocks,
        passed: conservativeLower >= 0.75 && conservativeUpper <= 0.85 }
    }
  }
  return { ...evidence, evidenceHash: digestFinanceForecastValue(evidence) }
}
