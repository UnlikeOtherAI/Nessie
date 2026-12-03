import test from 'node:test'
import assert from 'node:assert/strict'
import { FINANCE_CASH_AMOUNT_HORIZON_HOURS } from '@nessie/schemas'
import {
  FINANCE_FORECAST_STATISTICAL_METHOD as method, FINANCE_FORECAST_STATISTICAL_METHOD_HASH as methodHash,
} from '../src/services/finance-forecast-admission/index.js'
import { forecastCoverageGuard } from '../src/services/finance-forecast-admission/bootstrap.js'
import { forecastCoverageFeasibility, forecastWilsonFeasible } from '../src/services/finance-forecast-admission/feasibility.js'
import { at, fixture, refresh, cell, resultCell, assess, money, refusal } from './finance-forecast-admission.fixture.js'

export function supportedFixture(origins = 26, invoices = 30, horizon: '7d' | '30d' | '90d' = '7d', block = 1,
  invoicesPerOrigin = invoices) {
  const f = fixture(origins, invoices, invoicesPerOrigin), c = cell(f)
  Object.assign(f.protocol.dependence, { methodId: method.id, methodHash, blockHours: block * 168,
    minimumIndependentTimeBlocks: 8 })
  f.protocol.partitions.holdout.end = at(5000)
  f.artifact.evaluatedAt = at(5000); f.boundary.checkedAt = at(5001)
  c.population.horizon = horizon; f.protocol.cells[0]!.horizon = horizon
  c.forecasts.forEach(x => { x.horizon = horizon })
  for (const coverage of c.coverage) {
    coverage.effectiveThrough = new Date(Date.parse(coverage.origin)
      + FINANCE_CASH_AMOUNT_HORIZON_HOURS[horizon] * 3600000).toISOString()
    coverage.observationCutoff = new Date(Date.parse(coverage.effectiveThrough) + 14 * 86400000).toISOString()
    coverage.knownThrough = coverage.observationCutoff
  }
  return refresh(f)
}
function emptyOrigin(f: ReturnType<typeof fixture>, origin: string) {
  const c = cell(f)
  c.population.exposure = c.population.exposure.filter(x => x.origin !== origin)
  c.labels = c.labels.filter(x => x.origin !== origin)
  c.forecasts.forEach(x => { x.rows = x.rows.filter(row => row.origin !== origin) })
  return refresh(f)
}
export function registerForecastFeasibilityCases() {
  test('a complete empty opening week contributes zero on the frozen grid without invented support', () => {
    const f = supportedFixture(26, 200, '7d', 1, 16), origin = f.protocol.cells[0]!.origins[5]!
    emptyOrigin(f, origin); const output = resultCell(f)
    assert.deepEqual(output.point.reasons, [])
    assert.equal(output.metrics!.originCount, 26); assert.equal(output.metrics!.maeDenominator, 26)
    assert.equal(output.metrics!.invoiceCount, 200); assert.equal(output.metrics!.debtorCount, 30)
    assert.equal(output.metrics!.absoluteErrorSums.contractual, '40000')
    assert.equal(output.metrics!.actualMinor, '0'); assert.equal(output.metrics!.supportPassed, true)
    assert.equal(output.intervalMetrics!.origins, 26); assert.equal(output.intervalMetrics!.coveredOrigins, 26)
    assert.equal(output.intervalMetrics!.candidateScoreSumMinor, '80000')
    assert.equal(output.statistics!.effectiveTimeBlocks, 26)
    const before = output.statistics!
    cell(f).population.exposure.reverse(); cell(f).labels.reverse(); cell(f).coverage.reverse()
    cell(f).forecasts.forEach(x => x.rows.reverse()); refresh(f)
    const reordered = resultCell(f)
    assert.deepEqual(reordered.metrics, output.metrics)
    assert.deepEqual(reordered.intervalMetrics, output.intervalMetrics)
    assert.deepEqual(reordered.statistics!.paired, before.paired)
    assert.equal(reordered.statistics!.resampleHash, before.resampleHash)
    assert.equal(output.point.admission, 'withheld'); assert.equal(assess(f).promotion, 'unavailable')
  })
  test('a fully empty complete history is scored as zero but fails real launch and statistical support', () => {
    const f = supportedFixture(26, 0), output = resultCell(f)
    assert.equal(output.metrics!.originCount, 26); assert.equal(output.metrics!.maeDenominator, 26)
    assert.equal(output.metrics!.invoiceCount, 0); assert.equal(output.metrics!.debtorCount, 0)
    assert.equal(output.metrics!.actualMinor, '0'); assert.equal(output.metrics!.predictedMinor, '0')
    assert.equal(output.metrics!.absoluteErrorSums.candidate, '0'); assert.equal(output.metrics!.supportPassed, false)
    assert.equal(output.intervalMetrics!.coveredOrigins, 26)
    assert.equal(output.intervalMetrics!.candidateScoreSumMinor, '0')
    assert.ok(output.point.reasons.includes('insufficient_support'))
    assert.ok(output.point.reasons.includes('zero_baseline_usefulness_unavailable'))
    assert.equal(output.statistics!.status, 'unavailable'); assert.equal(output.statistics!.repetitions, 0)
    assert.equal(output.statistics!.paired, null); assert.equal(output.statistics!.coverageFeasibility, null)
  })
  test('empty origins require complete population and every current source/origin coverage and maturity proof', () => {
    for (const allEmpty of [false, true]) for (const failure of ['population', 'missing', 'partial', 'generation', 'lag', 'source']) {
      const f = supportedFixture(26, allEmpty ? 0 : 30), origin = f.protocol.cells[0]!.origins[0]!
      emptyOrigin(f, origin)
      if (failure === 'population') cell(f).population.coverage = 'partial'
      if (failure === 'missing') cell(f).coverage.shift()
      if (failure === 'partial') cell(f).coverage[0]!.state = 'partial'
      if (failure === 'generation') cell(f).coverage[0]!.generationAtEnd = 'g2'
      if (failure === 'lag') cell(f).coverage[0]!.observationCutoff = cell(f).coverage[0]!.effectiveThrough
      if (failure === 'source') {
        f.protocol.sources.push({ ...f.protocol.sources[0]!, sourceId: 'second' })
        f.boundary.authority.sources.push({ ...f.boundary.authority.sources[0]!, sourceId: 'second' })
      }
      refresh(f); const output = resultCell(f)
      assert.equal(output.metrics, null, allEmpty + ':' + failure)
      assert.equal(output.statistics, null, allEmpty + ':' + failure)
      assert.equal(output.point.admission, 'withheld')
    }
  })
  test('empty weeks retain pre-origin history requirements and cannot be introduced into an inspected commitment', () => {
    const f = supportedFixture(26, 200), origin = f.protocol.cells[0]!.origins[0]!
    emptyOrigin(f, origin); cell(f).coverage[0]!.historyCompleteFrom = at(186); refresh(f)
    assert.equal(resultCell(f).metrics!.supportPassed, false)
    const g = supportedFixture(), proof = g.boundary.campaign!.protocolHash
    emptyOrigin(g, g.protocol.cells[0]!.origins[0]!); g.boundary.campaign!.protocolHash = proof
    refusal(g, 'campaign_mismatch')
    const h = supportedFixture(); cell(h).population.exposure[0]!.openingOutstanding = money('0'); refresh(h)
    assert.equal(resultCell(h).metrics, null)
    const i = supportedFixture(); cell(i).population.exposure[0]!.origin = at(364); refresh(i)
    assert.equal(resultCell(i).metrics, null)
  })
  test('Wilson feasibility agrees with exhaustive integer coverage and preserves the first boundary', () => {
    let first: { origins: number; covered: number } | null = null
    for (let origins = 1; origins <= 520; origins++) {
      for (const block of [1, 5, 13]) {
        let possible = false
        if (origins >= block) for (let covered = 0; covered <= origins; covered++) {
          const [lower, upper] = forecastCoverageGuard(covered, origins, Math.floor(origins / block))
          if (lower >= 0.75 && upper <= 0.85) {
            possible = true
            if (block === 1) first ??= { origins, covered }
            break
          }
        }
        assert.equal(forecastWilsonFeasible(origins, block), possible, origins + ':' + block)
        if (block > 1) assert.equal(possible, false)
      }
    }
    assert.deepEqual(first, { origins: 246, covered: 198 })
    assert.equal(forecastWilsonFeasible(245, 1), false)
    assert.ok(forecastCoverageGuard(198, 246, 246)[0] >= 0.75)
    assert.ok(forecastCoverageGuard(198, 246, 246)[1] <= 0.85)
  })
  test('v1 reports horizon/history/budget impossibility rather than promising longer-history calibration', () => {
    const feasibility = (block: number, debtors = 30, repetitions = 2000) =>
      forecastCoverageFeasibility(520, block, repetitions, debtors, 8, method.maximumWeightedTerms)
    assert.equal(feasibility(1).withinV1Limits, 'possible')
    assert.equal(feasibility(1).minimumFeasibleOrigins, 246)
    for (const block of [5, 13]) {
      const limits = feasibility(block)
      assert.equal(limits.currentOrigins, 'impossible'); assert.equal(limits.withinV1Limits, 'impossible')
      assert.equal(limits.minimumFeasibleOrigins, null)
      assert.equal(limits.maximumEffectiveTimeBlocks, block === 5 ? 104 : 40)
    }
    assert.equal(feasibility(1, 81).minimumFeasibleOrigins, 246)
    assert.equal(feasibility(1, 82).withinV1Limits, 'impossible')
    assert.equal(feasibility(1, 82).maximumOriginsWithinBudget, 243)
    assert.equal(feasibility(1, 30, 1000000).withinV1Limits, 'impossible')
    const current = resultCell(supportedFixture()).statistics!.coverageFeasibility!
    assert.equal(current.currentOrigins, 'impossible'); assert.equal(current.withinV1Limits, 'possible')
  })
  test('all horizons retain exact eight-block and stronger declared support floors and whole-week blocks', () => {
    for (const [horizon, block] of [['7d', 1], ['30d', 5], ['90d', 13]] as const) {
      for (const count of [8 * block - 1, 8 * block]) {
        const f = supportedFixture(count, 30, horizon, block, 5), stats = resultCell(f).statistics!
        assert.equal(stats.status, count < 8 * block ? 'unavailable' : 'computed')
        assert.equal(stats.effectiveTimeBlocks, Math.floor(count / block))
        assert.equal(stats.paired === null, count < 8 * block)
        if (horizon !== '7d') assert.equal(stats.coverageFeasibility!.withinV1Limits, 'impossible')
      }
      const stronger = supportedFixture(8 * block, 30, horizon, block, 5)
      stronger.protocol.dependence.minimumIndependentTimeBlocks = 9; refresh(stronger)
      assert.ok(resultCell(stronger).statistics!.reasons.includes('insufficient_support'))
      for (const hours of [block * 168 - 1, (block - 1) * 168 || 1]) {
        const f = supportedFixture(8 * block, 30, horizon, block, 5)
        f.protocol.dependence.blockHours = hours; refresh(f)
        const stats = resultCell(f).statistics!
        assert.ok(stats.reasons.includes('dependence_block_too_short'))
        assert.equal(stats.coverageFeasibility, null)
      }
    }
  })
  test('exact 40-million-term budget is inclusive and one extra debtor is refused without fewer repetitions', () => {
    // Authored Maxis case: equality performs the full frozen 2,000 draws; overflow never resamples.
    for (const debtors of [50, 51]) {
      const f = supportedFixture(400, debtors, '7d', 1, 1)
      cell(f).population.exposure.forEach(x => { x.debtorRef = 'd' + x.invoiceId.slice(1) }); refresh(f)
      const stats = resultCell(f).statistics!
      assert.equal(stats.debtorCount, debtors)
      assert.equal(stats.status, debtors === 50 ? 'computed' : 'unavailable')
      assert.equal(stats.repetitions, debtors === 50 ? 2000 : 0)
      assert.equal(stats.reasons.includes('statistics_budget_exceeded'), debtors === 51)
      assert.equal(stats.paired === null, debtors === 51)
    }
  })
}
