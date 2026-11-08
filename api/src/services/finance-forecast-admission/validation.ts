import {
  FINANCE_CASH_AMOUNT_HORIZON_HOURS, type FinanceForecastArtifact, type FinanceForecastBoundary,
  type FinanceForecastCellArtifact, type FinanceForecastProtocol,
} from '@nessie/schemas'
import { FinanceMoneyError, financeMoneyToMinorUnits } from '../finance-money/index.js'
import { isForecastLabelMature, type FinanceForecastCalendar } from './calendar.js'
import {
  digestFinanceForecastValue, forecastRowKey, requireForecast, sameForecastSet, uniqueForecast,
} from './protocol.js'

export type ForecastActuals = Map<string, bigint>
export function validateForecastArtifact(protocol: FinanceForecastProtocol, boundary: FinanceForecastBoundary,
  artifact: FinanceForecastArtifact): void {
  requireForecast(artifact.protocolHash === digestFinanceForecastValue(protocol)
    && artifact.campaignId === protocol.campaignId && artifact.holdoutId === protocol.holdoutId,
  'campaign_mismatch')
  requireForecast(artifact.evaluatedAt <= boundary.checkedAt
    && artifact.evaluatedAt >= boundary.campaign!.firstFinalLabelAccessAt
    && artifact.evaluatedAt >= boundary.campaign!.firstMetricAccessAt, 'invalid_artifact')
  const training = artifact.training
  requireForecast(training.manifestHash === protocol.trainingManifestHash
    && training.scopeHash === protocol.trainingUse.scopeHash, 'manifest_mismatch')
  requireForecast(training.useGenerationAtStart === protocol.trainingUse.generation
    && training.useGenerationAtCommit === protocol.trainingUse.generation, 'training_use_revoked')
  requireForecast(training.cutoff >= protocol.partitions.train.start
    && training.cutoff <= protocol.partitions.train.end, 'future_features')
  requireForecast(artifact.labelVersion === boundary.campaign!.labelVersion
    && artifact.supersedes === boundary.campaign!.previousAssessmentHash, 'label_restatement_required')
  if (boundary.campaign!.mode === 'corrected_labels') {
    requireForecast(digestFinanceForecastValue(artifact.cells.map(x => x.labelHash))
      !== boundary.campaign!.previousLabelHash, 'label_restatement_required')
  }
}
function units(currency: string, money: Parameters<typeof financeMoneyToMinorUnits>[0]): bigint {
  requireForecast(currency === money.currency, 'manifest_mismatch')
  try { return financeMoneyToMinorUnits(money) }
  catch (error) { if (error instanceof FinanceMoneyError) requireForecast(false, 'invalid_artifact'); throw error }
}
export function validateForecastCell(protocol: FinanceForecastProtocol, artifact: FinanceForecastArtifact,
  cell: FinanceForecastCellArtifact, calendar: FinanceForecastCalendar): ForecastActuals {
  const population = cell.population
  const frozen = protocol.cells.find(x => x.currency === population.currency && x.horizon === population.horizon)
  requireForecast(frozen, 'manifest_mismatch')
  requireForecast(digestFinanceForecastValue(population.scope) === digestFinanceForecastValue(protocol.scope), 'scope_mismatch')
  requireForecast(digestFinanceForecastValue(population) === frozen.populationHash, 'manifest_mismatch')
  requireForecast(population.coverage === 'complete', 'coverage_incomplete')
  requireForecast(calendar.tzdbVersion === protocol.calendar.tzdbVersion, 'calendar_unavailable')
  const labelHash = digestFinanceForecastValue({ labelVersion: artifact.labelVersion,
    labels: cell.labels, receipts: cell.receipts, coverage: cell.coverage })
  requireForecast(labelHash === cell.labelHash, 'manifest_mismatch')
  const keys = population.exposure.map(forecastRowKey)
  uniqueForecast(keys)
  sameForecastSet([...new Set(population.exposure.map(x => x.origin))], frozen.origins)
  sameForecastSet(cell.labels.map(forecastRowKey), keys)
  sameForecastSet(cell.forecasts.map(x => x.kind), ['candidate', 'contractual', 'historical'])
  const predictions = cell.forecasts.map(({ kind, artifactHash, rows }) => ({ kind, artifactHash, rows }))
  requireForecast(digestFinanceForecastValue(predictions) === frozen.predictionsHash, 'manifest_mismatch')
  for (const forecast of cell.forecasts) {
    const expectedHash = forecast.kind === 'candidate' ? protocol.candidateHash : protocol.baselines[forecast.kind].definitionHash
    requireForecast(forecast.artifactHash === expectedHash && forecast.populationHash === frozen.populationHash
      && forecast.labelHash === labelHash && forecast.featureHash === digestFinanceForecastValue(protocol.features)
      && forecast.currency === frozen.currency && forecast.horizon === frozen.horizon, 'manifest_mismatch')
    sameForecastSet(forecast.rows.map(forecastRowKey), keys)
    for (const row of forecast.rows) {
      units(population.currency, row.point)
      requireForecast(row.fitKnownThrough <= row.origin
        && (forecast.kind !== 'historical' || row.fitKnownThrough < row.origin)
        && (forecast.kind !== 'candidate' || row.fitKnownThrough <= artifact.training.cutoff), 'future_features')
      if (row.interval80) requireForecast(units(population.currency, row.interval80.lower)
        <= units(population.currency, row.interval80.upper), 'invalid_artifact')
    }
  }
  uniqueForecast(cell.coverage.map(x => x.origin + ':' + x.sourceId))
  sameForecastSet(cell.coverage.map(x => x.origin + ':' + x.sourceId),
    frozen.origins.flatMap(origin => protocol.sources.map(x => origin + ':' + x.sourceId)))
  for (const evidence of [cell.pointConfidence, cell.intervalConfidence]) {
    if (evidence.status === 'unsupported') requireForecast(evidence.methodHash === protocol.dependence.methodHash,
      'manifest_mismatch')
  }
  const duration = FINANCE_CASH_AMOUNT_HORIZON_HOURS[population.horizon] * 3600000
  for (const coverage of cell.coverage) {
    const source = protocol.sources.find(x => x.sourceId === coverage.sourceId)!
    requireForecast(coverage.generation === source.generation && coverage.generationAtEnd === source.generation,
      'source_generation_changed')
    const end = new Date(Date.parse(coverage.origin) + duration).toISOString()
    requireForecast(coverage.state === 'complete' && coverage.effectiveThrough >= end
      && coverage.knownThrough >= coverage.observationCutoff && coverage.observationCutoff >= end,
    'coverage_incomplete')
    requireForecast(coverage.observationCutoff <= artifact.evaluatedAt, 'invalid_artifact')
    requireForecast(isForecastLabelMature(calendar, protocol.calendar.timeZone, end, coverage.observationCutoff,
      source.minimumObservationLagDays),
    'label_not_mature')
  }
  const exposureByKey = new Map(population.exposure.map(x => [forecastRowKey(x), x]))
  const invoiceIdentity = new Map<string, string>()
  for (const exposure of population.exposure) {
    const source = protocol.sources.find(x => x.sourceId === exposure.sourceId)
    requireForecast(source && source.generation === exposure.sourceGeneration, 'source_generation_changed')
    requireForecast(exposure.currency === population.currency
      && units(population.currency, exposure.openingOutstanding) > 0n,
      'manifest_mismatch')
    requireForecast(exposure.issuedEffectiveAt <= exposure.origin && exposure.issuedKnownAt <= exposure.origin
      && exposure.featureEffectiveThrough <= exposure.origin && exposure.featureKnownThrough <= exposure.origin
      && exposure.trainingKnownThrough < exposure.origin && exposure.historyStart < exposure.trainingKnownThrough,
    'future_features')
    const identity = digestFinanceForecastValue([exposure.sourceId, exposure.debtorRef, exposure.currency])
    requireForecast(!invoiceIdentity.has(exposure.invoiceId) || invoiceIdentity.get(exposure.invoiceId) === identity,
      'manifest_mismatch')
    invoiceIdentity.set(exposure.invoiceId, identity)
    uniqueForecast(exposure.cohorts)
    requireForecast(exposure.cohorts.every(id => protocol.cohorts.some(x => x.id === id)), 'manifest_mismatch')
  }
  requireForecast(digestFinanceForecastValue(population.exposure.map(x => ({
    key: forecastRowKey(x), cohorts: x.cohorts,
  }))) === frozen.cohortMembershipHash, 'manifest_mismatch')
  for (const receipt of cell.receipts) {
    requireForecast(population.exposure.some(x => x.invoiceId === receipt.invoiceId
      && x.sourceId === receipt.sourceId) && units(population.currency, receipt.amount) > 0n, 'manifest_mismatch')
  }
  uniqueForecast(cell.receipts.map(x => x.receiptId))
  const receipts = new Map(cell.receipts.map(x => [x.receiptId, x]))
  const actuals: ForecastActuals = new Map()
  const eventIdentities = new Map<string, string>()
  const originEvents: string[] = []
  const receiptEvents: string[] = []
  for (const label of cell.labels) {
    const exposure = exposureByKey.get(forecastRowKey(label))!
    const coverage = cell.coverage.find(x => x.origin === label.origin && x.sourceId === exposure.sourceId)!
    const end = Date.parse(label.origin) + duration
    uniqueForecast(label.events.map(x => x.eventId))
    let actual = 0n
    for (const event of label.events) {
      const receipt = receipts.get(event.receiptId)
      requireForecast(receipt && receipt.invoiceId === exposure.invoiceId && receipt.sourceId === exposure.sourceId
        && event.invoiceId === exposure.invoiceId && event.sourceId === exposure.sourceId, 'manifest_mismatch')
      requireForecast(units(population.currency, receipt.amount) > 0n
        && units(population.currency, event.amount) > 0n, 'invalid_artifact')
      requireForecast(event.knownAt <= coverage.observationCutoff && receipt.knownAt <= coverage.observationCutoff,
        'coverage_incomplete')
      requireForecast(receipt.effectiveAt <= event.effectiveAt, 'invalid_artifact')
      if (event.kind === 'receipt') receiptEvents.push(label.origin + ':' + event.receiptId)
      if (event.kind === 'receipt') requireForecast(event.effectiveAt === receipt.effectiveAt
        && event.knownAt === receipt.knownAt && event.sequence === receipt.sequence
        && units(population.currency, event.amount) === units(population.currency, receipt.amount), 'invalid_artifact')
      const identity = digestFinanceForecastValue(event)
      requireForecast(!eventIdentities.has(event.eventId) || eventIdentities.get(event.eventId) === identity,
        'manifest_mismatch')
      eventIdentities.set(event.eventId, identity)
      originEvents.push(label.origin + ':' + event.eventId)
      // Exact end excluded; opening-sequence receipts never count again as future cash.
      const at = Date.parse(event.effectiveAt)
      if (at < Date.parse(label.origin) || at >= end) continue
      if (event.effectiveAt === label.origin && BigInt(event.sequence) <= BigInt(exposure.openingSequence)) continue
      actual += (event.kind === 'receipt' ? 1n : -1n) * units(population.currency, event.amount)
    }
    actuals.set(forecastRowKey(label), actual)
  }
  uniqueForecast(originEvents)
  uniqueForecast(receiptEvents)
  // A supplied event cannot disappear from another overlapping eligible origin in the same manifest.
  const eventsByInvoice = new Map<string, typeof cell.labels[number]['events']>()
  for (const label of cell.labels) for (const event of label.events) {
    const events = eventsByInvoice.get(event.invoiceId) ?? []
    if (!events.some(x => x.eventId === event.eventId)) events.push(event)
    eventsByInvoice.set(event.invoiceId, events)
  }
  for (const label of cell.labels) {
    const exposure = exposureByKey.get(forecastRowKey(label))!
    const coverage = cell.coverage.find(x => x.origin === label.origin && x.sourceId === exposure.sourceId)!
    for (const receipt of cell.receipts.filter(x => x.invoiceId === label.invoiceId)) {
      const at = Date.parse(receipt.effectiveAt)
      const belongs = at >= Date.parse(label.origin) && at < Date.parse(label.origin) + duration
        && (receipt.effectiveAt !== label.origin || BigInt(receipt.sequence) > BigInt(exposure.openingSequence))
      if (belongs && receipt.knownAt <= coverage.observationCutoff) {
        requireForecast(label.events.some(x => x.kind === 'receipt' && x.receiptId === receipt.receiptId),
          'coverage_incomplete')
      }
    }
    for (const event of eventsByInvoice.get(label.invoiceId) ?? []) {
      const at = Date.parse(event.effectiveAt)
      const belongs = at >= Date.parse(label.origin) && at < Date.parse(label.origin) + duration
        && (event.effectiveAt !== label.origin || BigInt(event.sequence) > BigInt(exposure.openingSequence))
      if (belongs && event.knownAt <= coverage.observationCutoff) {
        requireForecast(label.events.some(x => x.eventId === event.eventId), 'coverage_incomplete')
      }
    }
  }
  return actuals
}
