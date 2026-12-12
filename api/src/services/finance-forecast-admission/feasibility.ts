import { FINANCE_FORECAST_MAX_WEEKLY_ORIGINS, type FinanceForecastAssessment } from '@nessie/schemas'
import { forecastCoverageGuard } from './bootstrap.js'

type Feasibility = NonNullable<NonNullable<FinanceForecastAssessment['cells'][number]['statistics']>['coverageFeasibility']>
/** Feasibility of the existing v1 Wilson guard, not a confidence guarantee or a method replacement. */
export function forecastWilsonFeasible(origins: number, blockOrigins: number): boolean {
  const effective = Math.floor(origins / blockOrigins)
  if (effective < 1) return false
  const z = 1.959963984540054
  // Invert the score inequalities at the fixed product endpoints, then check an integer covered count.
  const minimum = 0.75 + z * Math.sqrt(0.75 * 0.25 / effective)
  const maximum = 0.85 - z * Math.sqrt(0.85 * 0.15 / effective)
  const covered = Math.ceil(origins * minimum)
  if (covered > origins * maximum) return false
  const [lower, upper] = forecastCoverageGuard(covered, origins, effective)
  return lower >= 0.75 && upper <= 0.85
}
/** The frozen repetitions, block and observed debtors stay fixed while scanning the v1 history envelope. */
export function forecastCoverageFeasibility(origins: number, blockOrigins: number, repetitions: number,
  debtors: number, minimumTimeBlocks: number, maximumWeightedTerms: number): Feasibility {
  const maximumOrigins = FINANCE_FORECAST_MAX_WEEKLY_ORIGINS
  const maximumOriginsWithinBudget = Math.min(maximumOrigins,
    Math.floor(maximumWeightedTerms / (repetitions * debtors)))
  const possible = (count: number) => count >= 26 && Math.floor(count / blockOrigins) >= minimumTimeBlocks
    && count <= maximumOriginsWithinBudget && forecastWilsonFeasible(count, blockOrigins)
  let minimumFeasibleOrigins: number | null = null
  for (let count = 26; count <= maximumOriginsWithinBudget; count++) {
    if (possible(count)) { minimumFeasibleOrigins = count; break }
  }
  return { currentOrigins: possible(origins) ? 'possible' : 'impossible',
    withinV1Limits: minimumFeasibleOrigins === null ? 'impossible' : 'possible', maximumOrigins,
    maximumEffectiveTimeBlocks: Math.floor(maximumOrigins / blockOrigins), maximumOriginsWithinBudget,
    minimumFeasibleOrigins }
}
