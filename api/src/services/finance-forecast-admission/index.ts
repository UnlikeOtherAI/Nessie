import {
  FINANCE_FORECAST_ADMISSION_VERSION, FinanceForecastArtifactSchema, FinanceForecastAssessmentSchema,
  type FinanceForecastAssessment, type FinanceForecastProtocol,
} from '@nessie/schemas'
import { type FinanceForecastCalendar } from './calendar.js'
import { readForecastBoundary } from './boundary.js'
import { assessForecastCellMetrics } from './metrics.js'
import {
  digestFinanceForecastValue, FinanceForecastAdmissionError, forecastCellKey, freezeFinanceForecastProtocol,
  requireForecast, uniqueForecast,
} from './protocol.js'
import { validateForecastArtifact, validateForecastCell } from './validation.js'

export { createIntlFinanceForecastCalendar, type FinanceForecastCalendar } from './calendar.js'
export { FINANCE_FORECAST_STATISTICAL_METHOD, FINANCE_FORECAST_STATISTICAL_METHOD_HASH } from './statistics.js'
export { digestFinanceForecastValue, FinanceForecastAdmissionError, freezeFinanceForecastProtocol } from './protocol.js'
export interface FinanceForecastAssessmentInput {
  protocol: unknown
  /** Trusted server snapshot, never a viewer/model parameter; this pure interface cannot authenticate it. */
  boundary: unknown
  calendar: FinanceForecastCalendar
  /** Must not read final labels or metrics until invoked after protocol/campaign/authority preflight. */
  readArtifact: (frozenProtocol: Readonly<FinanceForecastProtocol>) => unknown
}
/** Machine-only frozen statistical assessment. It cannot consume holdouts, verify authority or enable inference. */
export function assessFinanceForecastAdmission(input: FinanceForecastAssessmentInput): FinanceForecastAssessment {
  const result: FinanceForecastAssessment = { schemaVersion: 1, version: FINANCE_FORECAST_ADMISSION_VERSION,
    protocolHash: null, artifactHash: null, boundaryHash: null, supersedes: null, reasons: [],
    inference: 'unavailable', promotion: 'unavailable', learnedDates: 'unsupported', learnedRisk: 'unsupported',
    pipeline: 'unsupported', withdrawalRequired: true, cells: [] }
  try {
    const protocol = freezeFinanceForecastProtocol(input.protocol)
    result.protocolHash = digestFinanceForecastValue(protocol)
    const boundary = readForecastBoundary(protocol, input.boundary)
    result.boundaryHash = digestFinanceForecastValue(boundary)
    let value: unknown
    try { value = input.readArtifact(protocol) }
    catch { throw new FinanceForecastAdmissionError('artifact_unavailable') }
    const parsed = FinanceForecastArtifactSchema.safeParse(value)
    requireForecast(parsed.success, 'invalid_artifact')
    const artifact = parsed.data
    result.artifactHash = digestFinanceForecastValue(artifact)
    result.supersedes = artifact.supersedes
    validateForecastArtifact(protocol, boundary, artifact)
    uniqueForecast(artifact.cells.map(x => forecastCellKey(x.population)))
    requireForecast(artifact.cells.every(x => protocol.cells.some(frozen =>
      forecastCellKey(x.population) === forecastCellKey(frozen))), 'manifest_mismatch')
    for (const frozen of protocol.cells) {
      const cell = artifact.cells.find(x => forecastCellKey(x.population) === forecastCellKey(frozen))
      try {
        requireForecast(cell, 'coverage_incomplete')
        const actuals = validateForecastCell(protocol, artifact, cell, input.calendar)
        result.cells.push(assessForecastCellMetrics(protocol, cell, actuals))
      } catch (error) {
        if (!(error instanceof FinanceForecastAdmissionError)) throw error
        const withheld = { status: 'withheld' as const, reasons: [error.code],
          deterministicGatesPassed: false, statisticalGatesPassed: false, admission: 'withheld' as const }
        result.cells.push({ currency: frozen.currency, horizon: frozen.horizon, point: withheld, interval80: withheld,
          metrics: null, intervalMetrics: null, statistics: null, cohorts: [] })
      }
    }
  } catch (error) {
    if (!(error instanceof FinanceForecastAdmissionError)) throw error
    result.reasons.push(error.code)
  }
  return FinanceForecastAssessmentSchema.parse(result)
}
