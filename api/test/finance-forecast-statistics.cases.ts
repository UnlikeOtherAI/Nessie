import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_FORECAST_STATISTICAL_METHOD as method, FINANCE_FORECAST_STATISTICAL_METHOD_HASH as methodHash,
  digestFinanceForecastValue as hash,
} from '../src/services/finance-forecast-admission/index.js'
import {
  bootstrapForecastGrid, forecastCoverageGuard, forecastDebtorWeights, forecastRandom, forecastTailRank,
  forecastTimeWeights,
} from '../src/services/finance-forecast-admission/bootstrap.js'
import { at, fixture, refresh, cell, resultCell, assess, money, refusal } from './finance-forecast-admission.fixture.js'

function statisticalFixture(invoices = 30) {
  const f = fixture(26, invoices)
  Object.assign(f.protocol.dependence, { methodId: method.id, methodHash,
    blockHours: 168, minimumIndependentTimeBlocks: 8 })
  return refresh(f)
}
export function registerForecastStatisticsCases() {
  test('seeded paired bounds are computed from exact eligible cash and bind all frozen manifests', () => {
    const f = statisticalFixture(), output = resultCell(f), stats = output.statistics!
    assert.equal(stats.status, 'computed'); assert.equal(stats.debtorCount, 30)
    assert.equal(stats.effectiveTimeBlocks, 26); assert.equal(stats.repetitions, 2000)
    assert.deepEqual(stats.paired!.contractual, { lowerImprovementSumMinor: '78000', maeDenominator: 26, passed: true })
    assert.deepEqual(stats.paired!.historical, stats.paired!.contractual)
    assert.equal(output.point.statisticalGatesPassed, true)
    assert.equal(output.point.deterministicGatesPassed, false) // Only 30 distinct invoices.
    assert.equal(stats.protocolHash, hash(f.protocol)); assert.equal(stats.labelHash, cell(f).labelHash)
    assert.equal(stats.predictionsHash, f.protocol.cells[0]!.predictionsHash)
    const { evidenceHash, ...evidence } = stats
    assert.equal(evidenceHash, hash(evidence)); assert.deepEqual(resultCell(f).statistics, stats)
    assert.equal(assess(f).inference, 'unavailable'); assert.equal(output.point.admission, 'withheld')
  })
  test('full deterministic and statistical point evidence still cannot promote or enable inference', () => {
    const f = statisticalFixture(200), result = assess(f), output = result.cells[0]!
    assert.equal(output.point.deterministicGatesPassed, true); assert.equal(output.point.statisticalGatesPassed, true)
    assert.deepEqual(output.point.reasons, []); assert.equal(output.point.admission, 'withheld')
    assert.equal(result.promotion, 'unavailable'); assert.equal(result.inference, 'unavailable')
    assert.equal(output.interval80.statisticalGatesPassed, false) // 100% is not 80% calibration.
  })
  test('splitting invoices within a debtor and permuting rows cannot manufacture independent support', () => {
    const f = statisticalFixture(), original = resultCell(f).statistics!
    const c = cell(f)
    c.population.exposure = c.population.exposure.flatMap(x => [x, { ...x, invoiceId: x.invoiceId + '-split' }]).reverse()
    c.labels = c.labels.flatMap(x => [x, { ...x, invoiceId: x.invoiceId + '-split' }]).reverse()
    for (const forecast of c.forecasts) forecast.rows = forecast.rows.flatMap(x => {
      const row = { ...x, point: money(forecast.kind === 'candidate' ? '0' : '0.50'),
        interval80: { lower: money('-0.50'), upper: money('0.50') } }
      return [row, { ...row, invoiceId: x.invoiceId + '-split' }]
    }).reverse()
    refresh(f); const split = resultCell(f).statistics!
    assert.equal(split.debtorCount, 30); assert.equal(split.resampleHash, original.resampleHash)
    assert.deepEqual(split.paired, original.paired)
    c.population.exposure.forEach(x => { x.debtorRef = 'one' }); refresh(f)
    const collapsed = resultCell(f).statistics!
    assert.equal(collapsed.debtorCount, 1); assert.equal(collapsed.status, 'unavailable')
    assert.ok(collapsed.reasons.includes('insufficient_support'))
  })
  test('claimed support and confidence never replace observed cluster/time support', () => {
    const f = statisticalFixture()
    cell(f).pointConfidence = { status: 'unsupported', methodHash: hash('unrelated-claim'), evidenceHash: hash('claim'),
      repetitions: 1000000, independentDebtors: 1000000, independentTimeBlocks: 1000000 }
    f.protocol.dependence.blockHours = 13 * 168; refresh(f)
    const output = resultCell(f)
    assert.equal(output.statistics!.effectiveTimeBlocks, 2); assert.equal(output.statistics!.repetitions, 0)
    assert.equal(output.statistics!.paired, null); assert.ok(output.point.reasons.includes('insufficient_support'))
  })
  test('unsupported method/hash, short horizon blocks and computation budgets return explicit unavailable evidence', () => {
    const f = statisticalFixture(); f.protocol.dependence.methodHash = hash('changed-method'); refresh(f)
    assert.ok(resultCell(f).point.reasons.includes('confidence_method_unsupported'))
    const g = statisticalFixture(); g.protocol.dependence.blockHours = 167; refresh(g)
    assert.ok(resultCell(g).point.reasons.includes('dependence_block_too_short'))
    const h = statisticalFixture(); h.protocol.dependence.repetitions = 1000000; refresh(h)
    const stats = resultCell(h).statistics!
    assert.ok(stats.reasons.includes('statistics_budget_exceeded')); assert.equal(stats.repetitions, 0)
  })
  test('each horizon computes its own overlap support without borrowing a passing 7d assessment', () => {
    const f = statisticalFixture(), c = structuredClone(cell(f)); c.population.horizon = '30d'
    c.forecasts.forEach(x => { x.horizon = '30d' })
    c.coverage.forEach((x, i) => { x.effectiveThrough = at(395 + 7 * i)
      x.observationCutoff = at(409 + 7 * i); x.knownThrough = x.observationCutoff })
    f.artifact.cells.push(c); f.protocol.cells.push({ ...f.protocol.cells[0]!, horizon: '30d' }); refresh(f)
    const output = assess(f).cells
    assert.equal(output[0]!.point.statisticalGatesPassed, true)
    assert.ok(output[1]!.point.reasons.includes('dependence_block_too_short'))
    assert.equal(output[1]!.statistics!.paired, null)
  })
  test('point-in-time leakage, unpaid label omission and incomplete feeds refuse before statistical computation', () => {
    for (const failure of ['future', 'censored', 'missing-unpaid'] as const) {
      const f = statisticalFixture()
      if (failure === 'future') cell(f).population.exposure[0]!.featureKnownThrough = at(366)
      if (failure === 'censored') cell(f).coverage[0]!.state = 'partial'
      if (failure === 'missing-unpaid') cell(f).labels.pop()
      refresh(f); const output = resultCell(f)
      assert.equal(output.statistics, null); assert.equal(output.metrics, null)
      assert.equal(output.point.statisticalGatesPassed, false)
    }
  })
  test('zero-error baselines produce a nonpositive paired bound and cannot bypass usefulness', () => {
    const f = statisticalFixture(); cell(f).forecasts[1]!.rows.forEach(x => { x.point = money('0') }); refresh(f)
    const output = resultCell(f)
    assert.equal(output.statistics!.paired!.contractual.lowerImprovementSumMinor, '0')
    assert.equal(output.statistics!.paired!.contractual.passed, false)
    assert.ok(output.point.reasons.includes('zero_baseline_usefulness_unavailable'))
    assert.ok(output.point.reasons.includes('confidence_threshold_failed'))
  })
  test('calibration remains separate from point confidence and refuses degenerate or insufficient coverage', () => {
    const f = statisticalFixture(), output = resultCell(f)
    assert.equal(output.statistics!.coverage!.upper, 1)
    assert.ok(output.interval80.reasons.includes('interval_coverage_failed'))
    cell(f).forecasts[0]!.rows[0]!.interval80 = null; refresh(f)
    const missing = resultCell(f)
    assert.equal(missing.statistics!.paired!.contractual.passed, true)
    assert.equal(missing.statistics!.coverage, null); assert.ok(missing.interval80.reasons.includes('interval_missing'))
    const small = forecastCoverageGuard(20, 25, 25), large = forecastCoverageGuard(320, 400, 400)
    assert.ok(small[0] < 0.75 && small[1] > 0.85)
    assert.ok(large[0] >= 0.75 && large[1] <= 0.85)
    const dependent = forecastCoverageGuard(320, 400, 8)
    assert.ok(dependent[0] < 0.75 && dependent[1] > 0.85)
  })
  test('seed zero replays; integer cluster/time draws retain grouping and exact draw counts', () => {
    const one = forecastRandom(0), two = forecastRandom(0)
    const sequence = Array.from({ length: 20 }, () => one(30))
    assert.deepEqual(Array.from({ length: 20 }, () => two(30)), sequence)
    assert.ok(new Set(sequence).size > 1)
    assert.deepEqual(forecastDebtorWeights(3, () => 0), [3n, 0n, 0n])
    assert.deepEqual(forecastTimeWeights(8, 3, () => 7), [3, 2, 0, 0, 0, 0, 0, 3])
  })
  test('block bootstrap preserves persistent time shocks that an IID origin bootstrap hides', () => {
    const grid = Array.from({ length: 52 }, (_, i) => [{ actual: 0n, candidate: 0n,
      contractual: i < 13 ? 100n : 0n, historical: i < 13 ? 100n : 0n, lower: -1n, upper: 1n }])
    const blocked = bootstrapForecastGrid(grid, 13, 42, 2000), iid = bootstrapForecastGrid(grid, 1, 42, 2000)
    const rank = forecastTailRank(2000, 0.05)
    assert.equal(blocked.contractual[rank], 0n); assert.ok(iid.contractual[rank]! > 0n)
    assert.notEqual(blocked.hash, iid.hash)
  })
  test('monetary resampling stays exact above Number precision and retains negative refunds', () => {
    const large = 9007199254740993n
    const grid = Array.from({ length: 8 }, () => [{ actual: -large, candidate: -large,
      contractual: 0n, historical: 0n, lower: -large, upper: -large }])
    const output = bootstrapForecastGrid(grid, 1, 0, 2000)
    assert.ok(output.contractual.every(x => x === 8n * large))
    assert.ok(output.coverage.every(x => x === 8))
    const changed = bootstrapForecastGrid(grid.map((row, i) => [{ ...row[0]!, contractual: BigInt(i) }]), 1, 1, 2000)
    const reseeded = bootstrapForecastGrid(grid.map((row, i) => [{ ...row[0]!, contractual: BigInt(i) }]), 1, 2, 2000)
    assert.notEqual(changed.hash, reseeded.hash)
  })
  test('an 80% synthetic interval can pass the full conservative coverage computation with sufficient time support', () => {
    // Authored for the parent Turbo gate; 24 million weighted terms, below the method's fixed budget.
    const f = fixture(400, 30, 6), c = cell(f)
    Object.assign(f.protocol.dependence, { methodId: method.id, methodHash, blockHours: 168,
      minimumIndependentTimeBlocks: 8 })
    f.protocol.partitions.holdout.end = at(4000)
    f.artifact.evaluatedAt = at(4000); f.boundary.checkedAt = at(4001)
    const originIndices = new Map(f.protocol.cells[0]!.origins.map((origin, index) => [origin, index]))
    for (const forecast of c.forecasts) for (const row of forecast.rows) {
      const index = originIndices.get(row.origin)!
      row.interval80 = { lower: money(index % 5 === 0 ? '1' : '-1'), upper: money('2') }
    }
    refresh(f)
    const output = resultCell(f).statistics!
    assert.equal(output.status, 'computed'); assert.equal(output.coverage!.effectiveOrigins, 400)
    assert.equal(output.coverage!.passed, true)
    assert.ok(output.coverage!.lower >= 0.75 && output.coverage!.upper <= 0.85)
  })

  test('a seed or method change cannot inspect final labels using an existing campaign binding', () => {
    const f = statisticalFixture(); f.protocol.dependence.seed++
    refusal(f, 'campaign_mismatch')
    const g = statisticalFixture(); g.protocol.dependence.methodHash = hash('outcome-informed-method')
    refusal(g, 'campaign_mismatch')
  })
  test('label restatements bind new statistical evidence without changing frozen predictions or campaign', () => {
    const f = statisticalFixture(), original = assess(f)
    f.artifact.labelVersion = 2; f.artifact.supersedes = hash(original)
    Object.assign(f.boundary.campaign!, { labelVersion: 2, mode: 'corrected_labels',
      previousAssessmentHash: hash(original), previousLabelHash: hash(f.artifact.cells.map(x => x.labelHash)),
      correctionEvidenceHash: hash('correction') })
    refresh(f); const corrected = assess(f)
    assert.equal(corrected.protocolHash, original.protocolHash)
    assert.equal(corrected.cells[0]!.statistics!.predictionsHash, original.cells[0]!.statistics!.predictionsHash)
    assert.notEqual(corrected.cells[0]!.statistics!.evidenceHash, original.cells[0]!.statistics!.evidenceHash)
    assert.notEqual(corrected.cells[0]!.statistics!.labelHash, original.cells[0]!.statistics!.labelHash)
    assert.equal(corrected.withdrawalRequired, true); assert.equal(corrected.supersedes, hash(original))
  })

}
