import assert from 'node:assert/strict'
import {
  FINANCE_FORECAST_ADMISSION_VERSION, FINANCE_FORECAST_EXPRESSIONS, FINANCE_FORECAST_THRESHOLDS,
  type FinanceForecastArtifact, type FinanceForecastBoundary, type FinanceForecastProtocol,
} from '@nessie/schemas'
import {
  assessFinanceForecastAdmission,
  digestFinanceForecastValue as hash,
} from '../src/services/finance-forecast-admission/index.js'

export const at = (days: number) => new Date(Date.UTC(2025, 0, 1) + days * 86400000).toISOString()
export const money = (amount: string) => ({ currency: 'GBP' as const, amount })
export const calendar = { tzdbVersion: 'synthetic-utc-v1', businessDateAt: (instant: string) => instant.slice(0, 10),
  localClockAt: (instant: string) => Date.parse(instant) % 86400000 }
export function fixture(originCount = 26, invoiceCount = 200, invoicesPerOrigin = invoiceCount) {
  const scope = { organizationId: '10000000-0000-4000-8000-000000000001',
    teamId: '10000000-0000-4000-8000-000000000002' }
  const origins = Array.from({ length: originCount }, (_, i) => at(365 + i * 7))
  const source = { sourceId: 'native-ledger', generation: 'g1', contractHash: hash('source-contract'),
    minimumObservationLagDays: 14, targetSupport: 'opening_portfolio_net_cash_v1' as const }
  const protocol: FinanceForecastProtocol = {
    schemaVersion: 1, version: FINANCE_FORECAST_ADMISSION_VERSION, scope, campaignId: 'campaign', holdoutId: 'holdout',
    frozenAt: at(360), candidateHash: hash('candidate'), trainingManifestHash: hash('training'),
    trainingUse: { scopeHash: hash('scope'), generation: 'u1', pooling: 'single_team_only' },
    target: 'opening_portfolio_net_cash_v1', aggregation: 'sum_invoice_points_and_interval_endpoints_per_origin',
    targetPolicy: { credits: 'exposure_only', unapplied: 'excluded', laterInvoices: 'excluded',
      refunds: 'subtract_linked_opening_portfolio_receipt_refunds', originTie: 'after_opening_sequence_only',
      negativeCash: 'preserved', censoring: 'incomplete_labels_withheld', corrections: 'versioned_campaign_restatement' },
    calendar: { timeZone: 'UTC', tzdbVersion: calendar.tzdbVersion },
    partitions: { train: { start: at(0), end: at(180) }, validation: { start: at(180), end: at(360) },
      holdout: { start: at(365), end: at(900) }, split: 'temporal_only' },
    features: [{ id: 'outstanding', kind: 'opening_outstanding', definitionHash: hash('feature'),
      timePolicy: 'known_and_effective_at_or_before_origin' }], sources: [source],
    baselines: { contractual: { rule: 'contractual_due_schedule', definitionHash: hash('contractual'), overdue: 'at_origin' },
      historical: { rule: 'trailing_historical_delay', definitionHash: hash('historical'),
        fit: 'strictly_before_each_origin', lookbackDays: 180, overdue: 'empirical_remaining_delay' }, interval: 'historical' },
    cohortAmountBasis: 'sum_opening_exposure_over_origin_rows', cohorts: [],
    cells: [{ currency: 'GBP', horizon: '7d', origins, populationHash: hash('pending'), predictionsHash: hash('pending'), cohortMembershipHash: hash('pending'),
      currencyWeight: 'equal_origins_no_fx' }],
    dependence: { methodId: 'unimplemented-debtor-time', methodHash: hash('dependence'), unit: 'debtor_and_time_blocks',
      blockHours: 13 * 168, seed: 42, repetitions: 2000, minimumIndependentDebtors: 30,
      minimumIndependentTimeBlocks: 10 },
    thresholds: { ...FINANCE_FORECAST_THRESHOLDS }, expressions: { ...FINANCE_FORECAST_EXPRESSIONS },
  }
  const exposure = origins.flatMap((origin, n) => Array.from({ length: invoicesPerOrigin }, (_, slot) => {
    const i = (n * invoicesPerOrigin + slot) % invoiceCount
    return {
      origin, invoiceId: 'i' + i, debtorRef: 'd' + (i % 30), sourceId: source.sourceId, sourceGeneration: source.generation,
      currency: 'GBP' as const, openingOutstanding: money('100'), settlement: 'unpaid' as const,
      hasCredits: i % 2 === 0, hasReversals: i % 3 === 0, disputed: i % 4 === 0,
      issuedEffectiveAt: at(0), issuedKnownAt: at(1), featureEffectiveThrough: origin, featureKnownThrough: origin,
      historyStart: at(n * 7), trainingKnownThrough: at(364 + n * 7), featureDigest: hash([origin, i]),
      cohorts: [] as string[], openingSequence: '1',
    }
  }))
  const artifact: FinanceForecastArtifact = { schemaVersion: 1, protocolHash: hash(protocol),
    campaignId: protocol.campaignId, holdoutId: protocol.holdoutId, evaluationId: 'evaluation-1', evaluatedAt: at(1000),
    labelVersion: 1, supersedes: null,
    training: { manifestHash: protocol.trainingManifestHash, useGenerationAtStart: 'u1', useGenerationAtCommit: 'u1',
      scopeHash: protocol.trainingUse.scopeHash, cutoff: at(180) },
    cells: [{ population: { scope, currency: 'GBP', horizon: '7d', coverage: 'complete', exposure }, labelHash: hash('pending'),
      receipts: [], labels: exposure.map(x => ({ origin: x.origin, invoiceId: x.invoiceId, events: [] })),
      coverage: origins.map((origin, n) => ({ origin, sourceId: source.sourceId, generation: 'g1', generationAtEnd: 'g1',
        state: 'complete', effectiveThrough: at(372 + n * 7), knownThrough: at(386 + n * 7),
        observationCutoff: at(386 + n * 7), evidenceHash: hash(['coverage', origin]), historyCompleteFrom: at(n * 7) })),
      forecasts: (['candidate', 'contractual', 'historical'] as const).map(kind => ({ kind,
        artifactHash: kind === 'candidate' ? protocol.candidateHash : protocol.baselines[kind].definitionHash,
        populationHash: hash('pending'), labelHash: hash('pending'), featureHash: hash(protocol.features),
        currency: 'GBP', horizon: '7d', rows: exposure.map(x => ({ origin: x.origin, invoiceId: x.invoiceId,
          point: money(kind === 'candidate' ? '0' : '1'), interval80: { lower: money('-1'), upper: money('1') },
          fitKnownThrough: at(180) })) })),
      pointConfidence: { status: 'unavailable' }, intervalConfidence: { status: 'unavailable' } }],
  }
  const boundary: FinanceForecastBoundary = { scope, checkedAt: at(1001), authority: { status: 'verified',
    trainingUseGeneration: 'u1', trainingScopeHash: protocol.trainingUse.scopeHash, fullTrainingScopePermitted: true,
    sources: [{ sourceId: source.sourceId, generation: 'g1', contractHash: source.contractHash, status: 'permitted' }] },
    campaign: { status: 'verified', receiptHash: hash('registry'), campaignId: 'campaign', holdoutId: 'holdout',
      protocolHash: hash(protocol), candidateHash: protocol.candidateHash, registeredAt: at(361),
      firstFinalLabelAccessAt: at(999), firstMetricAccessAt: at(999), candidatesRegistered: 1,
      untouchedAtRegistration: true, labelVersion: 1, previousAssessmentHash: null, previousLabelHash: null,
      mode: 'initial', correctionEvidenceHash: null } }
  return refresh({ protocol, artifact, boundary })
}
type Fixture = {
  protocol: FinanceForecastProtocol; artifact: FinanceForecastArtifact; boundary: FinanceForecastBoundary
}
export function refresh(f: Fixture): Fixture {
  for (const cell of f.artifact.cells) {
    const frozen = f.protocol.cells.find(x => x.currency === cell.population.currency
      && x.horizon === cell.population.horizon)!
    frozen.populationHash = hash(cell.population)
    frozen.cohortMembershipHash = hash(cell.population.exposure.map(x => ({
      key: JSON.stringify([x.origin, x.invoiceId]), cohorts: x.cohorts,
    })))
    cell.labelHash = hash({ labelVersion: f.artifact.labelVersion, labels: cell.labels,
      receipts: cell.receipts, coverage: cell.coverage })
    for (const forecast of cell.forecasts) {
      forecast.populationHash = frozen.populationHash; forecast.labelHash = cell.labelHash
    }
    frozen.predictionsHash = hash(cell.forecasts.map(({ kind, artifactHash, rows }) => ({ kind, artifactHash, rows })))
  }
  f.artifact.protocolHash = hash(f.protocol); f.boundary.campaign!.protocolHash = hash(f.protocol)
  return f
}
export const assess = (f: Fixture) => assessFinanceForecastAdmission({
  ...f, calendar, readArtifact: () => f.artifact,
})
export function cell(f: Fixture) { return f.artifact.cells[0]! }
export function resultCell(f: Fixture) { return assess(f).cells[0]! }
export function refusal(f: Fixture, reason: string) {
  let accessed = false
  const result = assessFinanceForecastAdmission({ ...f, calendar,
    readArtifact: () => { accessed = true; return f.artifact } })
  assert.equal(accessed, false); assert.ok(result.reasons.includes(reason as never))
  assert.equal(result.inference, 'unavailable')
}
