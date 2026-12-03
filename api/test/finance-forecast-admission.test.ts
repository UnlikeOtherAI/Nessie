import test from 'node:test'
import assert from 'node:assert/strict'
import { isForecastLabelMature } from '../src/services/finance-forecast-admission/calendar.js'
import {
  assessFinanceForecastAdmission, createIntlFinanceForecastCalendar,
  digestFinanceForecastValue as hash, freezeFinanceForecastProtocol,
} from '../src/services/finance-forecast-admission/index.js'

import { at, money, calendar, fixture, refresh, assess, cell, resultCell, refusal } from './finance-forecast-admission.fixture.js'
import { registerForecastStatisticsCases } from './finance-forecast-statistics.cases.js'
import { registerForecastFeasibilityCases } from './finance-forecast-feasibility.cases.js'
import { registerForecastPortfolioCases } from './finance-forecast-portfolio.cases.js'

registerForecastStatisticsCases()
registerForecastFeasibilityCases()
registerForecastPortfolioCases()

// Eight invoices per origin exercise all 200 invoices and 30 debtors across the 26 weekly origins.
const rotatingPortfolio = () => fixture(26, 200, 8)

test('complete detached protocol is frozen before the supported final-artifact interface is called', () => {
  const f = rotatingPortfolio()
  const frozen = freezeFinanceForecastProtocol(f.protocol)
  assert.ok(Object.isFrozen(frozen)); assert.ok(Object.isFrozen(frozen.cells[0]!.origins))
  f.protocol.cells[0]!.origins[0] = at(0)
  assert.equal(frozen.cells[0]!.origins[0], at(365))
  let called = false
  const fresh = rotatingPortfolio()
  assessFinanceForecastAdmission({ ...fresh, calendar, readArtifact: protocol => {
    called = true; assert.ok(Object.isFrozen(protocol)); return fresh.artifact
  } })
  assert.equal(called, true)
})
test('invalid or incomplete protocol refuses final labels and metrics', () => {
  const f = rotatingPortfolio(); Reflect.deleteProperty(f.protocol.dependence, 'seed'); refusal(f, 'invalid_protocol')
})
test('outcome-informed changes cannot reuse the frozen campaign proof', () => {
  const f = rotatingPortfolio(); f.protocol.features[0]!.definitionHash = hash('tuned'); refusal(f, 'campaign_mismatch')
})
test('random partitions, irregular origins and post-access freezes refuse before access', () => {
  const f = rotatingPortfolio(); f.protocol.partitions.train.end = at(400); refusal(f, 'invalid_protocol')
  const g = rotatingPortfolio(); g.protocol.cells[0]!.origins[1] = at(373); refusal(g, 'invalid_protocol')
  const h = rotatingPortfolio(); h.boundary.campaign!.registeredAt = at(1000); refusal(h, 'protocol_not_frozen_before_access')
})
test('missing registry, inspected holdout and multiple candidates refuse before access', () => {
  const f = rotatingPortfolio(); f.boundary.campaign = null; refusal(f, 'campaign_proof_missing')
  const g = rotatingPortfolio(); g.boundary.campaign!.untouchedAtRegistration = false; refusal(g, 'holdout_consumed')
  const h = rotatingPortfolio(); h.boundary.campaign!.candidatesRegistered = 2; refusal(h, 'holdout_consumed')
})
test('revocation, scope loss, cross-team context and unsupported target refuse before artifact access', () => {
  const f = rotatingPortfolio(); f.boundary.authority.trainingUseGeneration = 'u2'; refusal(f, 'training_use_revoked')
  const g = rotatingPortfolio(); g.boundary.authority.fullTrainingScopePermitted = false; refusal(g, 'training_use_revoked')
  const h = rotatingPortfolio(); h.boundary = structuredClone(h.boundary)
  h.boundary.scope.teamId = h.boundary.scope.organizationId
  refusal(h, 'scope_mismatch')
  const i = rotatingPortfolio(); i.protocol.sources[0]!.targetSupport = 'unsupported'; refresh(i); refusal(i, 'target_unsupported')
})
test('every source generation and authority is checked', () => {
  const f = rotatingPortfolio(); f.boundary.authority.sources[0]!.generation = 'g2'; refusal(f, 'source_generation_changed')
  const g = rotatingPortfolio(); g.boundary.authority.status = 'unavailable'; refusal(g, 'authority_unavailable')
})
test('identical population metrics replay exactly and enable no learned output', () => {
  const f = fixture(); const result = assess(f), output = result.cells[0]!
  assert.deepEqual(assess(f), result)
  assert.deepEqual(output.metrics, { originCount: 26, invoiceCount: 200, debtorCount: 30,
    actualMinor: '0', predictedMinor: '0', signedBiasMinor: '0', cumulativeAbsoluteErrorMinor: '0',
    absoluteErrorSums: { candidate: '0', contractual: '520000', historical: '520000' }, maeDenominator: 26,
    baselineImprovementPassed: true, biasPassed: true, supportPassed: true })
  assert.equal(output.point.status, 'assessable'); assert.equal(output.point.admission, 'withheld')
  assert.deepEqual(output.point.reasons, ['confidence_method_unsupported', 'insufficient_support'])
  assert.equal(result.promotion, 'unavailable'); assert.equal(result.inference, 'unavailable')
  assert.equal(result.learnedDates, 'unsupported'); assert.equal(result.learnedRisk, 'unsupported')
  assert.equal(result.pipeline, 'unsupported'); assert.equal(result.withdrawalRequired, true)
})
test('overlapping origins and repeated debtors cannot become independent confidence support', () => {
  const f = rotatingPortfolio()
  const confidence = { status: 'unsupported' as const, methodHash: f.protocol.dependence.methodHash,
    evidenceHash: hash('claims'), repetitions: 100000, independentDebtors: 200, independentTimeBlocks: 26 }
  cell(f).pointConfidence = confidence
  assert.deepEqual(resultCell(f).point.reasons, ['confidence_method_unsupported', 'insufficient_support'])
  confidence.independentTimeBlocks = 1
  assert.deepEqual(resultCell(f).point.reasons, ['confidence_method_unsupported', 'insufficient_support'])
})
test('cold starts count distinct invoices/debtors and require 180 days of complete history', () => {
  assert.equal(resultCell(fixture(25, 200, 8)).point.status, 'withheld')
  assert.equal(resultCell(fixture(26, 199, 8)).metrics!.supportPassed, false)
  const f = rotatingPortfolio(); cell(f).population.exposure.forEach(x => { x.debtorRef = 'one' }); refresh(f)
  const metrics = resultCell(f).metrics!
  assert.equal(metrics.debtorCount, 1); assert.equal(metrics.supportPassed, false)
  const g = rotatingPortfolio(); cell(g).coverage[0]!.historyCompleteFrom = at(186); refresh(g)
  assert.equal(resultCell(g).metrics!.supportPassed, false)
})
test('paid-only support, future features, mixed pagination generations and label hashes refuse', () => {
  const f = rotatingPortfolio(); cell(f).population.exposure.forEach(x => { x.settlement = 'partial' }); refresh(f)
  assert.equal(resultCell(f).metrics!.supportPassed, false)
  const g = rotatingPortfolio(); cell(g).population.exposure[0]!.featureKnownThrough = at(366); refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['future_features'])
  const h = rotatingPortfolio(); cell(h).coverage[0]!.generationAtEnd = 'g2'; refresh(h)
  assert.deepEqual(resultCell(h).point.reasons, ['source_generation_changed'])
  const i = rotatingPortfolio(); cell(i).labelHash = hash('tampered')
  assert.deepEqual(resultCell(i).point.reasons, ['manifest_mismatch'])
})
test('lag is not completeness, source-required longer lags apply and future label observations refuse', () => {
  const f = rotatingPortfolio(); cell(f).coverage[0]!.state = 'partial'; refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['coverage_incomplete'])
  const g = rotatingPortfolio(); g.protocol.sources[0]!.minimumObservationLagDays = 15; refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['label_not_mature'])
  const h = rotatingPortfolio(); cell(h).coverage[0]!.observationCutoff = at(1002); refresh(h)
  assert.equal(resultCell(h).point.status, 'withheld')
})
test('different candidate/baseline population, labels, features, currency and row sets refuse', () => {
  for (const key of ['populationHash', 'labelHash', 'featureHash'] as const) {
    const f = rotatingPortfolio(); cell(f).forecasts[1]![key] = hash('foreign')
    assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
  }
  const f = rotatingPortfolio(); cell(f).forecasts[1]!.rows.pop(); refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
  const g = rotatingPortfolio(); cell(g).forecasts[1]!.rows[0]!.point.currency = 'EUR' as 'GBP'; refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['manifest_mismatch'])
})
test('point and interval assessment are independent; missing intervals never become scenario ranges', () => {
  const f = rotatingPortfolio(); cell(f).forecasts[0]!.rows[0]!.interval80 = null; refresh(f)
  const missing = resultCell(f)
  assert.equal(missing.point.status, 'assessable'); assert.equal(missing.interval80.status, 'withheld')
  assert.ok(missing.interval80.reasons.includes('interval_missing'))
  const g = rotatingPortfolio(); cell(g).forecasts[0]!.rows.forEach(x => { x.interval80 = { lower: money('-100'), upper: money('100') } })
  refresh(g); const wide = resultCell(g); assert.equal(wide.intervalMetrics!.coveredOrigins, 26)
  assert.equal(wide.intervalMetrics!.scorePassed, false)
  assert.ok(wide.interval80.reasons.includes('interval_score_failed'))
})
test('zero actual cash requires exactly zero aggregate prediction and zero baseline needs usefulness evidence', () => {
  const f = rotatingPortfolio(); cell(f).forecasts[0]!.rows[0]!.point = money('0.01'); refresh(f)
  assert.equal(resultCell(f).metrics!.biasPassed, false)
  const g = rotatingPortfolio(); cell(g).forecasts[1]!.rows.forEach(x => { x.point = money('0') }); refresh(g)
  const output = resultCell(g)
  assert.equal(output.metrics!.baselineImprovementPassed, true)
  assert.ok(output.point.reasons.includes('zero_baseline_usefulness_unavailable'))
})
test('material cohorts use distinct invoices and currency exposure; exact five-percent regression is allowed', () => {
  const f = rotatingPortfolio(); f.protocol.cohorts = [{ id: 'cohort', definitionHash: hash('cohort') }]
  cell(f).population.exposure.forEach(x => { if (Number(x.invoiceId.slice(1)) % 4 === 0) x.cohorts = ['cohort'] })
  for (const forecast of cell(f).forecasts) for (const row of forecast.rows) {
    if (forecast.kind === 'candidate') row.point = money(Number(row.invoiceId.slice(1)) % 4 === 0 ? '1.05' : '-0.35')
  }
  refresh(f); assert.equal(resultCell(f).cohorts[0]!.regressionPassed, true)
  cell(f).forecasts[0]!.rows.filter(x => x.invoiceId === 'i0').forEach(x => { x.point = money('1.06') })
  refresh(f); const aboveBoundary = resultCell(f)
  assert.equal(aboveBoundary.cohorts[0]!.regressionPassed, false)
  assert.ok(aboveBoundary.point.reasons.includes('cohort_threshold_failed'))
})
test('corrected labels preserve the campaign, supersede prior evidence and require withdrawal', () => {
  const f = rotatingPortfolio(); const original = assess(f)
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
  const f = rotatingPortfolio(), c = cell(f), origin = f.protocol.cells[0]!.origins[0]!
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
  const metrics = resultCell(f).metrics!
  assert.equal(metrics.actualMinor, '-1000')
  assert.equal(metrics.predictedMinor, '-1000')
  assert.equal(metrics.signedBiasMinor, '0')
  assert.equal(metrics.absoluteErrorSums.candidate, '0')
  c.labels[0]!.events[0]!.receiptId = 'missing'; refresh(f)
  assert.deepEqual(resultCell(f).point.reasons, ['manifest_mismatch'])
})
test('exact aggregate five-percent improvement and signed five-percent bias boundaries use integer arithmetic', () => {
  const f = rotatingPortfolio()
  for (const forecast of cell(f).forecasts) for (const row of forecast.rows) {
    row.point = money(forecast.kind === 'candidate' ? (row.origin === at(365) ? '0.95' : '-0.95') : '1')
  }
  refresh(f); assert.equal(resultCell(f).metrics!.baselineImprovementPassed, true)
  cell(f).forecasts[0]!.rows[0]!.point = money('0.96'); refresh(f)
  assert.equal(resultCell(f).metrics!.baselineImprovementPassed, false)
  // Non-zero actual with predictions exactly at and just beyond five percent.
  const g = rotatingPortfolio(), c = cell(g)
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
  const f = rotatingPortfolio(), original = structuredClone(cell(f))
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
  const f = rotatingPortfolio(); f.artifact.training.useGenerationAtCommit = 'u2'
  assert.deepEqual(assess(f).reasons, ['training_use_revoked'])
  const g = rotatingPortfolio(); cell(g).labels.pop(); refresh(g)
  assert.deepEqual(resultCell(g).point.reasons, ['manifest_mismatch'])
  const h = rotatingPortfolio(); cell(h).forecasts[0]!.rows[0]!.fitKnownThrough = at(1000); refresh(h)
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
  const f = rotatingPortfolio()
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
