import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_FORECAST_ADMISSION_VERSION, FINANCE_FORECAST_EXPRESSIONS, FINANCE_FORECAST_THRESHOLDS,
  type FinanceForecastArtifact, type FinanceForecastBoundary, type FinanceForecastProtocol,
} from '@nessie/schemas'
import { isForecastLabelMature } from '../src/services/finance-forecast-admission/calendar.js'
import {
  assessFinanceForecastAdmission, createIntlFinanceForecastCalendar,
  digestFinanceForecastValue as hash, freezeFinanceForecastProtocol,
} from '../src/services/finance-forecast-admission/index.js'

const at = (days: number) => new Date(Date.UTC(2025, 0, 1) + days * 86400000).toISOString()
const money = (amount: string) => ({ currency: 'GBP' as const, amount })
const calendar = { tzdbVersion: 'synthetic-utc-v1', businessDateAt: (instant: string) => instant.slice(0, 10),
  localClockAt: (instant: string) => Date.parse(instant) % 86400000 }
function fixture(originCount = 26, invoiceCount = 200) {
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
      blockHours: 2160, seed: 42, repetitions: 2000, minimumIndependentDebtors: 30, minimumIndependentTimeBlocks: 10 },
    thresholds: { ...FINANCE_FORECAST_THRESHOLDS }, expressions: { ...FINANCE_FORECAST_EXPRESSIONS },
  }
  const exposure = origins.flatMap((origin, n) => Array.from({ length: invoiceCount }, (_, i) => ({
    origin, invoiceId: 'i' + i, debtorRef: 'd' + (i % 30), sourceId: source.sourceId, sourceGeneration: source.generation,
    currency: 'GBP' as const, openingOutstanding: money('100'), settlement: 'unpaid' as const,
    hasCredits: i % 2 === 0, hasReversals: i % 3 === 0, disputed: i % 4 === 0,
    issuedEffectiveAt: at(0), issuedKnownAt: at(1), featureEffectiveThrough: origin, featureKnownThrough: origin,
    historyStart: at(n * 7), trainingKnownThrough: at(364 + n * 7), featureDigest: hash([origin, i]),
    cohorts: [] as string[], openingSequence: '1',
  })))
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
function refresh(f: Fixture): Fixture {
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
const assess = (f: Fixture) => assessFinanceForecastAdmission({
  ...f, calendar, readArtifact: () => f.artifact,
})
function cell(f: Fixture) { return f.artifact.cells[0]! }
function resultCell(f: Fixture) { return assess(f).cells[0]! }
function refusal(f: Fixture, reason: string) {
  let accessed = false
  const result = assessFinanceForecastAdmission({ ...f, calendar,
    readArtifact: () => { accessed = true; return f.artifact } })
  assert.equal(accessed, false); assert.ok(result.reasons.includes(reason as never))
  assert.equal(result.inference, 'unavailable')
}

test('complete detached protocol is frozen before the supported final-artifact interface is called', () => {
  const f = fixture()
  const frozen = freezeFinanceForecastProtocol(f.protocol)
  assert.ok(Object.isFrozen(frozen)); assert.ok(Object.isFrozen(frozen.cells[0]!.origins))
  f.protocol.cells[0]!.origins[0] = at(0)
  assert.equal(frozen.cells[0]!.origins[0], at(365))
  let called = false
  const fresh = fixture()
  assessFinanceForecastAdmission({ ...fresh, calendar, readArtifact: protocol => {
    called = true; assert.ok(Object.isFrozen(protocol)); return fresh.artifact
  } })
  assert.equal(called, true)
})
test('invalid or incomplete protocol refuses final labels and metrics', () => {
  const f = fixture(); Reflect.deleteProperty(f.protocol.dependence, 'seed'); refusal(f, 'invalid_protocol')
})
test('outcome-informed changes cannot reuse the frozen campaign proof', () => {
  const f = fixture(); f.protocol.features[0]!.definitionHash = hash('tuned'); refusal(f, 'campaign_mismatch')
})
test('random partitions, irregular origins and post-access freezes refuse before access', () => {
  const f = fixture(); f.protocol.partitions.train.end = at(400); refusal(f, 'invalid_protocol')
  const g = fixture(); g.protocol.cells[0]!.origins[1] = at(373); refusal(g, 'invalid_protocol')
  const h = fixture(); h.boundary.campaign!.registeredAt = at(1000); refusal(h, 'protocol_not_frozen_before_access')
})
test('missing registry, inspected holdout and multiple candidates refuse before access', () => {
  const f = fixture(); f.boundary.campaign = null; refusal(f, 'campaign_proof_missing')
  const g = fixture(); g.boundary.campaign!.untouchedAtRegistration = false; refusal(g, 'holdout_consumed')
  const h = fixture(); h.boundary.campaign!.candidatesRegistered = 2; refusal(h, 'holdout_consumed')
})
test('revocation, scope loss, cross-team context and unsupported target refuse before artifact access', () => {
  const f = fixture(); f.boundary.authority.trainingUseGeneration = 'u2'; refusal(f, 'training_use_revoked')
  const g = fixture(); g.boundary.authority.fullTrainingScopePermitted = false; refusal(g, 'training_use_revoked')
  const h = fixture(); h.boundary = structuredClone(h.boundary)
  h.boundary.scope.teamId = h.boundary.scope.organizationId
  refusal(h, 'scope_mismatch')
  const i = fixture(); i.protocol.sources[0]!.targetSupport = 'unsupported'; refresh(i); refusal(i, 'target_unsupported')
})
test('every source generation and authority is checked', () => {
  const f = fixture(); f.boundary.authority.sources[0]!.generation = 'g2'; refusal(f, 'source_generation_changed')
  const g = fixture(); g.boundary.authority.status = 'unavailable'; refusal(g, 'authority_unavailable')
})
test('identical population metrics replay exactly and enable no learned output', () => {
  const f = fixture(); const result = assess(f), output = result.cells[0]!
  assert.deepEqual(assess(f), result)
  assert.deepEqual(output.metrics, { originCount: 26, invoiceCount: 200, debtorCount: 30,
    actualMinor: '0', predictedMinor: '0', signedBiasMinor: '0', cumulativeAbsoluteErrorMinor: '0',
    absoluteErrorSums: { candidate: '0', contractual: '520000', historical: '520000' }, maeDenominator: 26,
    baselineImprovementPassed: true, biasPassed: true, supportPassed: true })
  assert.equal(output.point.status, 'assessable'); assert.equal(output.point.admission, 'withheld')
  assert.deepEqual(output.point.reasons, ['confidence_unavailable'])
  assert.equal(result.promotion, 'unavailable'); assert.equal(result.inference, 'unavailable')
  assert.equal(result.learnedDates, 'unsupported'); assert.equal(result.learnedRisk, 'unsupported')
  assert.equal(result.pipeline, 'unsupported'); assert.equal(result.withdrawalRequired, true)
})
test('overlapping origins and repeated debtors cannot become independent confidence support', () => {
  const f = fixture()
  const confidence = { status: 'unsupported' as const, methodHash: f.protocol.dependence.methodHash,
    evidenceHash: hash('claims'), repetitions: 100000, independentDebtors: 200, independentTimeBlocks: 26 }
  cell(f).pointConfidence = confidence
  assert.deepEqual(resultCell(f).point.reasons, ['confidence_method_unsupported'])
  confidence.independentTimeBlocks = 1
  assert.deepEqual(resultCell(f).point.reasons, ['confidence_method_unsupported', 'insufficient_support'])
})
test('cold starts count distinct invoices/debtors and require 180 days of complete history', () => {
  assert.equal(resultCell(fixture(25)).point.status, 'withheld')
  assert.equal(resultCell(fixture(26, 199)).metrics!.supportPassed, false)
  const f = fixture(); cell(f).population.exposure.forEach(x => { x.debtorRef = 'one' }); refresh(f)
  assert.equal(resultCell(f).metrics!.debtorCount, 1); assert.equal(resultCell(f).metrics!.supportPassed, false)
  const g = fixture(); cell(g).coverage[0]!.historyCompleteFrom = at(186); refresh(g)
  assert.equal(resultCell(g).metrics!.supportPassed, false)
})
test('paid-only support, future features, mixed pagination generations and label hashes refuse', () => {
  const f = fixture(); cell(f).population.exposure.forEach(x => { x.settlement = 'partial' }); refresh(f)
  assert.equal(resultCell(f).metrics!.supportPassed, false)
  const g = fixture(); cell(g).population.exposure[0]!.featureKnownThrough = at(366); refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['future_features'])
  const h = fixture(); cell(h).coverage[0]!.generationAtEnd = 'g2'; refresh(h)
  assert.deepEqual(resultCell(h).point.reasons, ['source_generation_changed'])
  const i = fixture(); cell(i).labelHash = hash('tampered')
  assert.deepEqual(resultCell(i).point.reasons, ['manifest_mismatch'])
})
test('lag is not completeness, source-required longer lags apply and future label observations refuse', () => {
  const f = fixture(); cell(f).coverage[0]!.state = 'partial'; refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['coverage_incomplete'])
  const g = fixture(); g.protocol.sources[0]!.minimumObservationLagDays = 15; refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['label_not_mature'])
  const h = fixture(); cell(h).coverage[0]!.observationCutoff = at(1002); refresh(h)
  assert.equal(resultCell(h).point.status, 'withheld')
})
test('different candidate/baseline population, labels, features, currency and row sets refuse', () => {
  for (const key of ['populationHash', 'labelHash', 'featureHash'] as const) {
    const f = fixture(); cell(f).forecasts[1]![key] = hash('foreign')
    assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
  }
  const f = fixture(); cell(f).forecasts[1]!.rows.pop(); refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
  const g = fixture(); cell(g).forecasts[1]!.rows[0]!.point.currency = 'EUR' as 'GBP'; refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['manifest_mismatch'])
})
test('point and interval assessment are independent; missing intervals never become scenario ranges', () => {
  const f = fixture(); cell(f).forecasts[0]!.rows[0]!.interval80 = null; refresh(f)
  assert.equal(resultCell(f).point.status, 'assessable'); assert.equal(resultCell(f).interval80.status, 'withheld')
  assert.ok(resultCell(f).interval80.reasons.includes('interval_missing'))
  const g = fixture(); cell(g).forecasts[0]!.rows.forEach(x => { x.interval80 = { lower: money('-100'), upper: money('100') } })
  refresh(g); assert.equal(resultCell(g).intervalMetrics!.coveredOrigins, 26)
  assert.equal(resultCell(g).intervalMetrics!.scorePassed, false)
  assert.ok(resultCell(g).interval80.reasons.includes('interval_score_failed'))
})
test('zero actual cash requires exactly zero aggregate prediction and zero baseline needs usefulness evidence', () => {
  const f = fixture(); cell(f).forecasts[0]!.rows[0]!.point = money('0.01'); refresh(f)
  assert.equal(resultCell(f).metrics!.biasPassed, false)
  const g = fixture(); cell(g).forecasts[1]!.rows.forEach(x => { x.point = money('0') }); refresh(g)
  assert.equal(resultCell(g).metrics!.baselineImprovementPassed, true)
  assert.ok(resultCell(g).point.reasons.includes('zero_baseline_usefulness_unavailable'))
})
test('material cohorts use distinct invoices and currency exposure; exact five-percent regression is allowed', () => {
  const f = fixture(); f.protocol.cohorts = [{ id: 'cohort', definitionHash: hash('cohort') }]
  cell(f).population.exposure.forEach(x => { if (Number(x.invoiceId.slice(1)) < 50) x.cohorts = ['cohort'] })
  for (const forecast of cell(f).forecasts) for (const row of forecast.rows) {
    if (forecast.kind === 'candidate') row.point = money(Number(row.invoiceId.slice(1)) < 50 ? '1.05' : '-0.35')
  }
  refresh(f); assert.equal(resultCell(f).cohorts[0]!.regressionPassed, true)
  cell(f).forecasts[0]!.rows.filter(x => x.invoiceId === 'i0').forEach(x => { x.point = money('1.06') })
  refresh(f); assert.equal(resultCell(f).cohorts[0]!.regressionPassed, false)
  assert.ok(resultCell(f).point.reasons.includes('cohort_threshold_failed'))
})
test('corrected labels preserve the campaign, supersede prior evidence and require withdrawal', () => {
  const f = fixture(); const original = assess(f)
  f.artifact.labelVersion = 2; f.artifact.supersedes = hash(original)
  Object.assign(f.boundary.campaign!, { labelVersion: 2, mode: 'corrected_labels',
    previousAssessmentHash: hash(original), previousLabelHash: hash(f.artifact.cells.map(x => x.labelHash)),
    correctionEvidenceHash: hash('correction') })
  refresh(f); const restated = assess(f)
  assert.deepEqual(restated.reasons, []); assert.equal(restated.supersedes, hash(original))
  assert.equal(restated.withdrawalRequired, true); assert.equal(restated.protocolHash, original.protocolHash)
  f.boundary.campaign!.correctionEvidenceHash = null; refusal(f, 'label_restatement_required')
})

test('negative net cash, exact end exclusion and opening sequence ties follow the frozen target', () => {
  const f = fixture(), c = cell(f), origin = f.protocol.cells[0]!.origins[0]!
  c.receipts = [{ receiptId: 'prior', invoiceId: 'i0', sourceId: 'native-ledger', effectiveAt: at(364),
    knownAt: at(364), sequence: '1', amount: money('100') },
  { receiptId: 'opening', invoiceId: 'i0', sourceId: 'native-ledger', effectiveAt: origin,
    knownAt: origin, sequence: '1', amount: money('20') },
  { receiptId: 'future', invoiceId: 'i0', sourceId: 'native-ledger', effectiveAt: origin,
    knownAt: at(366), sequence: '2', amount: money('30') },
  { receiptId: 'end', invoiceId: 'i0', sourceId: 'native-ledger', effectiveAt: at(372),
    knownAt: at(372), sequence: '3', amount: money('90') }]
  c.labels[0]!.events = c.receipts.slice(1).map(receipt => ({ ...receipt, eventId: receipt.receiptId, kind: 'receipt' }))
  c.labels[0]!.events.push({ eventId: 'refund', receiptId: 'prior', invoiceId: 'i0', sourceId: 'native-ledger',
    effectiveAt: at(366), knownAt: at(367), sequence: '4', amount: money('40'), kind: 'refund' })
  c.forecasts[0]!.rows[0]!.point = money('-10')
  c.population.exposure.filter(x => x.origin !== origin).forEach(x => { x.openingSequence = '5' })
  refresh(f)
  assert.equal(resultCell(f).metrics!.actualMinor, '-1000')
  assert.equal(resultCell(f).metrics!.predictedMinor, '-1000')
  assert.equal(resultCell(f).metrics!.signedBiasMinor, '0')
  assert.equal(resultCell(f).metrics!.absoluteErrorSums.candidate, '0')
  c.labels[0]!.events[0]!.receiptId = 'missing'; refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
})
test('exact aggregate five-percent improvement and signed five-percent bias boundaries use integer arithmetic', () => {
  const f = fixture()
  for (const forecast of cell(f).forecasts) for (const row of forecast.rows) {
    row.point = money(forecast.kind === 'candidate' ? (row.origin === at(365) ? '0.95' : '-0.95') : '1')
  }
  refresh(f); assert.equal(resultCell(f).metrics!.baselineImprovementPassed, true)
  cell(f).forecasts[0]!.rows[0]!.point = money('0.96'); refresh(f)
  assert.equal(resultCell(f).metrics!.baselineImprovementPassed, false)
  // Non-zero actual with predictions exactly at and just beyond five percent.
  const g = fixture(), c = cell(g)
  c.receipts = [{ receiptId: 'cash', invoiceId: 'i0', sourceId: 'native-ledger', effectiveAt: at(366),
    knownAt: at(366), sequence: '2', amount: money('100') }]
  c.labels[0]!.events = [{ ...c.receipts[0]!, eventId: 'cash-event', kind: 'receipt' }]
  c.forecasts[0]!.rows[0]!.point = money('105'); refresh(g)
  assert.equal(resultCell(g).metrics!.biasPassed, true)
  c.forecasts[0]!.rows[0]!.point = money('105.01'); refresh(g)
  assert.equal(resultCell(g).metrics!.biasPassed, false)
  c.forecasts[0]!.rows[0]!.point = money('94.99'); refresh(g)
  assert.equal(resultCell(g).metrics!.biasPassed, false)
})
test('7/30/90 elapsed horizons and currencies are assessed independently', () => {
  const f = fixture(), original = structuredClone(cell(f))
  for (const horizon of ['30d', '90d'] as const) {
    const c = structuredClone(original); c.population.horizon = horizon
    c.forecasts.forEach(x => { x.horizon = horizon })
    if (horizon === '90d') c.coverage.forEach(x => { x.state = 'partial' })
    else c.coverage.forEach((x, i) => {
      x.effectiveThrough = at(395 + 7 * i); x.observationCutoff = at(409 + 7 * i); x.knownThrough = x.observationCutoff
    })
    f.artifact.cells.push(c); f.protocol.cells.push({ ...f.protocol.cells[0]!, horizon })
  }
  const eur = structuredClone(original); eur.population.currency = 'EUR'
  eur.population.exposure.forEach(x => {
    x.currency = 'EUR'; x.invoiceId = 'eur-' + x.invoiceId; x.openingOutstanding.currency = 'EUR'
  })
  eur.labels.forEach(x => { x.invoiceId = 'eur-' + x.invoiceId })
  eur.forecasts.forEach(x => { x.currency = 'EUR'; x.rows.forEach(row => {
    row.invoiceId = 'eur-' + row.invoiceId; row.point.currency = 'EUR'
    row.interval80!.lower.currency = 'EUR'; row.interval80!.upper.currency = 'EUR'
  }) })
  f.artifact.cells.push(eur); f.protocol.cells.push({ ...f.protocol.cells[0]!, currency: 'EUR' })
  refresh(f); const result = assess(f)
  assert.deepEqual(result.cells.map(x => [x.currency, x.horizon, x.point.status]),
    [['GBP', '7d', 'assessable'], ['GBP', '30d', 'assessable'], ['GBP', '90d', 'withheld'], ['EUR', '7d', 'assessable']])
  assert.deepEqual(result.cells[2]!.point.reasons, ['coverage_incomplete'])
})
test('training-start/commit generation, missing rows and duplicated events cannot score', () => {
  const f = fixture(); f.artifact.training.useGenerationAtCommit = 'u2'
  assert.deepEqual(assess(f).reasons, ['training_use_revoked'])
  const g = fixture(); cell(g).labels.pop(); refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['manifest_mismatch'])
  const h = fixture(); cell(h).forecasts[0]!.rows[0]!.fitKnownThrough = at(1000); refresh(h)
  assert.deepEqual(resultCell(h).point.reasons, ['future_features'])
})

test('observation lag preserves the local clock through both London DST changes', () => {
  const actual = createIntlFinanceForecastCalendar()
  assert.equal(isForecastLabelMature(actual, 'Europe/London',
    '2026-03-22T15:00:00.000Z', '2026-04-05T13:59:59.999Z', 14), false)
  assert.equal(isForecastLabelMature(actual, 'Europe/London',
    '2026-03-22T15:00:00.000Z', '2026-04-05T14:00:00.000Z', 14), true)
  assert.equal(isForecastLabelMature(actual, 'Europe/London',
    '2026-10-18T14:00:00.000Z', '2026-11-01T14:59:59.999Z', 14), false)
  assert.equal(isForecastLabelMature(actual, 'Europe/London',
    '2026-10-18T14:00:00.000Z', '2026-11-01T15:00:00.000Z', 14), true)
})

test('a declared eligible receipt cannot disappear from a complete label; duplicate cash evidence refuses', () => {
  const f = fixture(1, 1), c = cell(f)
  c.receipts = [{ receiptId: 'cash', invoiceId: 'i0', sourceId: 'native-ledger',
    effectiveAt: at(366), knownAt: at(366), sequence: '2', amount: money('10') }]
  refresh(f); assert.deepEqual(resultCell(f).point.reasons, ['coverage_incomplete'])
  const event = { ...c.receipts[0]!, eventId: 'cash-event', kind: 'receipt' as const }
  c.labels[0]!.events = [event, { ...event }]; refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
  c.labels[0]!.events = [event, { ...event, eventId: 'another-id' }]; refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
})
test('missing cells preserve the metrics of other supported horizons', () => {
  const f = fixture()
  f.protocol.cells.push({ ...f.protocol.cells[0]!, horizon: '90d' }); refresh(f)
  const result = assess(f)
  assert.equal(result.cells[0]!.point.status, 'assessable')
  assert.equal(result.cells[1]!.point.status, 'withheld')
  assert.deepEqual(result.cells[1]!.point.reasons, ['coverage_incomplete'])
})
test('artifact read failures withhold without repeating private source errors', () => {
  const f = fixture(1, 1)
  const result = assessFinanceForecastAdmission({ ...f, calendar, readArtifact: () => {
    throw new Error('private provider details')
  } })
  assert.deepEqual(result.reasons, ['artifact_unavailable'])
  assert.equal(JSON.stringify(result).includes('private provider details'), false)
})
