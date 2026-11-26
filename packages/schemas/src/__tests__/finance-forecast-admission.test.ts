import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_FORECAST_EXPRESSIONS, FINANCE_FORECAST_THRESHOLDS, FinanceForecastAssessmentSchema,
  FinanceForecastArtifactSchema, FinanceForecastProtocolSchema,
} from '../finance-forecast-admission.js'

const hash = 'sha256:' + 'a'.repeat(64)
const at = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString()
function protocol() {
  return { schemaVersion: 1, version: 'cash-admission-v1',
    scope: { organizationId: '10000000-0000-4000-8000-000000000001', teamId: '10000000-0000-4000-8000-000000000002' },
    campaignId: 'campaign', holdoutId: 'holdout', frozenAt: at(1), candidateHash: hash, trainingManifestHash: hash,
    trainingUse: { scopeHash: hash, generation: '1', pooling: 'single_team_only' },
    target: 'opening_portfolio_net_cash_v1', aggregation: 'sum_invoice_points_and_interval_endpoints_per_origin',
    targetPolicy: { credits: 'exposure_only', unapplied: 'excluded', laterInvoices: 'excluded',
      refunds: 'subtract_linked_opening_portfolio_receipt_refunds', originTie: 'after_opening_sequence_only',
      negativeCash: 'preserved', censoring: 'incomplete_labels_withheld', corrections: 'versioned_campaign_restatement' },
    calendar: { timeZone: 'UTC', tzdbVersion: 'fixture' }, partitions: { train: { start: at(1), end: at(2) },
      validation: { start: at(2), end: at(3) }, holdout: { start: at(3), end: at(30) }, split: 'temporal_only' },
    features: [{ id: 'feature', kind: 'past_allocated_cash', definitionHash: hash,
      timePolicy: 'known_and_effective_at_or_before_origin' }],
    sources: [{ sourceId: 'source', generation: '1', contractHash: hash, minimumObservationLagDays: 14,
      targetSupport: 'opening_portfolio_net_cash_v1' }],
    baselines: { contractual: { definitionHash: hash, rule: 'contractual_due_schedule', overdue: 'at_origin' },
      historical: { definitionHash: hash, rule: 'trailing_historical_delay', fit: 'strictly_before_each_origin',
        lookbackDays: 180, overdue: 'empirical_remaining_delay' }, interval: 'historical' },
    cohortAmountBasis: 'sum_opening_exposure_over_origin_rows', cohorts: [],
    cells: [{ currency: 'GBP', horizon: '7d', origins: [at(3)], populationHash: hash, predictionsHash: hash, cohortMembershipHash: hash,
      currencyWeight: 'equal_origins_no_fx' }],
    dependence: { methodId: 'unsupported', methodHash: hash, unit: 'debtor_and_time_blocks', blockHours: 2160,
      seed: 1, repetitions: 2000, minimumIndependentDebtors: 30, minimumIndependentTimeBlocks: 2 },
    thresholds: { ...FINANCE_FORECAST_THRESHOLDS }, expressions: { ...FINANCE_FORECAST_EXPRESSIONS } }
}
test('protocol is strict, versioned, complete and cash-only; parsing supplies no admission', () => {
  const value = protocol(); assert.equal(FinanceForecastProtocolSchema.safeParse(value).success, true)
  for (const key of ['features', 'sources', 'dependence', 'partitions', 'expressions', 'trainingUse']) {
    const incomplete = { ...value }; Reflect.deleteProperty(incomplete, key)
    assert.equal(FinanceForecastProtocolSchema.safeParse(incomplete).success, false)
  }
  for (const extra of [{ available: true }, { email: 'private@example.test' }, { modelAdmission: 'passed' }]) {
    assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value, ...extra }).success, false)
  }
  assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value, target: 'collection_date' }).success, false)
  assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value,
    trainingUse: { ...value.trainingUse, pooling: 'all_teams' } }).success, false)
})
test('exact product thresholds, supported features and resampling specification cannot be weakened', () => {
  const value = protocol()
  for (const thresholds of [{ ...value.thresholds, invoices: 199 }, { ...value.thresholds, observationLagDays: 13 },
    { ...value.thresholds, improvementPercent: 4 }, { ...value.thresholds, coverageLowerPercent: 70 }]) {
    assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value, thresholds }).success, false)
  }
  assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value,
    dependence: { ...value.dependence, repetitions: 1999 } }).success, false)
  assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value,
    features: [{ ...value.features[0], kind: 'customer_email' }] }).success, false)
  assert.equal(FinanceForecastProtocolSchema.safeParse({ ...value,
    expressions: { ...value.expressions, coverage: 'nominal_80_is_enough' } }).success, false)
})
test('complete structural artifacts accept negative cash predictions and refuse confidence or identity self-attestation', () => {
  const p = protocol(), origin = at(3), amount = { currency: 'GBP', amount: '-10.00' }
  const value = { schemaVersion: 1, protocolHash: hash, campaignId: 'campaign', holdoutId: 'holdout',
    evaluationId: 'evaluation', evaluatedAt: at(30), labelVersion: 1, supersedes: null,
    training: { manifestHash: hash, useGenerationAtStart: '1', useGenerationAtCommit: '1', scopeHash: hash, cutoff: at(2) },
    cells: [{ population: { scope: p.scope, currency: 'GBP', horizon: '7d', coverage: 'complete',
      exposure: [{ origin, invoiceId: 'invoice', debtorRef: 'financial-ref', sourceId: 'source', sourceGeneration: '1',
        currency: 'GBP', openingOutstanding: { currency: 'GBP', amount: '100' }, settlement: 'unpaid',
        hasCredits: false, hasReversals: false, disputed: false, issuedEffectiveAt: at(1), issuedKnownAt: at(1),
        featureEffectiveThrough: origin, featureKnownThrough: origin, historyStart: at(1), trainingKnownThrough: at(2),
        featureDigest: hash, cohorts: [], openingSequence: '1' }] },
      labelHash: hash, labels: [{ origin, invoiceId: 'invoice', events: [] }], receipts: [],
      coverage: [{ origin, sourceId: 'source', generation: '1', generationAtEnd: '1', state: 'complete',
        effectiveThrough: at(10), knownThrough: at(24), observationCutoff: at(24),
        evidenceHash: hash, historyCompleteFrom: at(1) }],
      forecasts: ['candidate', 'contractual', 'historical'].map(kind => ({ kind, artifactHash: hash,
        populationHash: hash, labelHash: hash, featureHash: hash, currency: 'GBP', horizon: '7d',
        rows: [{ origin, invoiceId: 'invoice', point: amount, interval80: {
          lower: { currency: 'GBP', amount: '-20' }, upper: { currency: 'GBP', amount: '0' } }, fitKnownThrough: at(2) }] })),
      pointConfidence: { status: 'unavailable' }, intervalConfidence: { status: 'unavailable' } }] }
  assert.equal(FinanceForecastArtifactSchema.safeParse(value).success, true)
  const empty = structuredClone(value)
  empty.cells[0]!.population.exposure = []; empty.cells[0]!.labels = []
  empty.cells[0]!.forecasts.forEach(x => { x.rows = [] })
  // Service validation still requires the exact source/origin coverage grid.
  assert.equal(FinanceForecastArtifactSchema.safeParse(empty).success, true)
  assert.equal(FinanceForecastArtifactSchema.safeParse({ ...value, available: true }).success, false)
  const claimed = structuredClone(value)
  Object.assign(claimed.cells[0]!.pointConfidence, { status: 'passed', lowerBound: 0.1 })
  assert.equal(FinanceForecastArtifactSchema.safeParse(claimed).success, false)
  const identity = structuredClone(value)
  Object.assign(identity.cells[0]!.population.exposure[0]!, { email: 'private@example.test' })
  assert.equal(FinanceForecastArtifactSchema.safeParse(identity).success, false)
})
test('assessment cannot claim available production inference or unsupported timing/risk/pipeline', () => {
  const base = { schemaVersion: 1, version: 'cash-admission-v1', protocolHash: null, artifactHash: null,
    boundaryHash: null, supersedes: null, reasons: ['confidence_unavailable'], inference: 'unavailable',
    promotion: 'unavailable', learnedDates: 'unsupported', learnedRisk: 'unsupported', pipeline: 'unsupported',
    withdrawalRequired: true, cells: [] }
  assert.equal(FinanceForecastAssessmentSchema.safeParse(base).success, true)
  for (const key of ['inference', 'promotion', 'learnedDates', 'learnedRisk', 'pipeline']) {
    assert.equal(FinanceForecastAssessmentSchema.safeParse({ ...base, [key]: 'available' }).success, false)
  }
})

test('computed statistical evidence keeps monetary bounds integral and binds seed, manifests and unavailable admission', () => {
  const statistics = { status: 'computed', reasons: [], methodHash: hash, protocolHash: hash, populationHash: hash,
    predictionsHash: hash, labelHash: hash, seed: 0, repetitions: 2000, debtorCount: 30,
    blockOrigins: 1, effectiveTimeBlocks: 26, resampleHash: hash, evidenceHash: hash,
    coverageFeasibility: null,
    paired: { contractual: { lowerImprovementSumMinor: '9007199254740993', maeDenominator: 26, passed: true },
      historical: { lowerImprovementSumMinor: '1', maeDenominator: 26, passed: true } },
    coverage: { lower: 0.76, upper: 0.84, bootstrapLower: 0.77, bootstrapUpper: 0.83,
      effectiveOrigins: 400, passed: true } }
  const assessment = { status: 'assessable', reasons: [], deterministicGatesPassed: true,
    statisticalGatesPassed: true, admission: 'withheld' }
  const value = { schemaVersion: 1, version: 'cash-admission-v1', protocolHash: hash, artifactHash: hash,
    boundaryHash: hash, supersedes: null, reasons: [], inference: 'unavailable', promotion: 'unavailable',
    learnedDates: 'unsupported', learnedRisk: 'unsupported', pipeline: 'unsupported', withdrawalRequired: true,
    cells: [{ currency: 'GBP', horizon: '7d', point: assessment, interval80: assessment,
      metrics: null, intervalMetrics: null, cohorts: [], statistics }] }
  assert.equal(FinanceForecastAssessmentSchema.safeParse(value).success, true)
  const infeasible = structuredClone(value)
  Object.assign(infeasible.cells[0]!.statistics, { coverageFeasibility: { currentOrigins: 'impossible',
    withinV1Limits: 'impossible', maximumOrigins: 520, maximumEffectiveTimeBlocks: 40,
    maximumOriginsWithinBudget: 520, minimumFeasibleOrigins: null } })
  assert.equal(FinanceForecastAssessmentSchema.safeParse(infeasible).success, true)
  Object.assign(infeasible.cells[0]!.statistics, { coverageFeasibility: { currentOrigins: 'possible',
    withinV1Limits: 'possible', maximumOrigins: 521, maximumEffectiveTimeBlocks: 521,
    maximumOriginsWithinBudget: 521, minimumFeasibleOrigins: 521 } })
  assert.equal(FinanceForecastAssessmentSchema.safeParse(infeasible).success, false)
  const fractionalMoney = structuredClone(value)
  fractionalMoney.cells[0]!.statistics.paired.contractual.lowerImprovementSumMinor = '0.1'
  assert.equal(FinanceForecastAssessmentSchema.safeParse(fractionalMoney).success, false)
  const invalidProbability = structuredClone(value)
  invalidProbability.cells[0]!.statistics.coverage.lower = NaN
  assert.equal(FinanceForecastAssessmentSchema.safeParse(invalidProbability).success, false)
  const missingBinding = structuredClone(value)
  Reflect.deleteProperty(missingBinding.cells[0]!.statistics, 'labelHash')
  assert.equal(FinanceForecastAssessmentSchema.safeParse(missingBinding).success, false)
  const admitted = structuredClone(value)
  admitted.cells[0]!.point.admission = 'available'
  assert.equal(FinanceForecastAssessmentSchema.safeParse(admitted).success, false)
})
