import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { digestFinanceForecastValue as hash } from '../src/services/finance-forecast-admission/index.js'
import {
  bootstrapForecastGrid, forecastRandom, forecastTailRank, type ForecastBootstrapObservation,
} from '../src/services/finance-forecast-admission/bootstrap.js'
import { supportedFixture } from './finance-forecast-feasibility.cases.js'
import { at, refresh, cell, resultCell, assess, money } from './finance-forecast-admission.fixture.js'

const absolute = (n: bigint) => n < 0n ? -n : n
/** Independent sum-before-loss oracle, including the deliberately wrong invoice-loss alternative. */
function oracle(grid: ForecastBootstrapObservation[][], block: number, seed: number, repetitions: number) {
  const random = forecastRandom(seed), count = grid[0]!.length, digest = createHash('sha256')
  const contractual: bigint[] = [], historical: bigint[] = [], coverage: number[] = [], invoiceLoss: bigint[] = []
  for (let b = 0; b < repetitions; b++) {
    const debtors = Array<bigint>(count).fill(0n), times = Array<number>(grid.length).fill(0)
    for (let d = 0; d < count; d++) debtors[random(count)]!++
    for (let drawn = 0; drawn < grid.length;) {
      const start = random(grid.length)
      for (let offset = 0; offset < block && drawn < grid.length; offset++, drawn++) {
        times[(start + offset) % grid.length]!++
      }
    }
    let contract = 0n, history = 0n, wrong = 0n, covered = 0
    for (let i = 0; i < grid.length; i++) {
      const totals = { actual: 0n, candidate: 0n, contractual: 0n, historical: 0n, lower: 0n, upper: 0n }
      for (let d = 0; d < count; d++) {
        const value = grid[i]![d]!, weight = debtors[d]!
        for (const kind of ['actual', 'candidate', 'contractual', 'historical', 'lower', 'upper'] as const) {
          totals[kind] += weight * value[kind]!
        }
        wrong += BigInt(times[i]!) * weight
          * (absolute(value.contractual - value.actual) - absolute(value.candidate - value.actual))
      }
      const candidateLoss = absolute(totals.candidate - totals.actual)
      contract += BigInt(times[i]!) * (absolute(totals.contractual - totals.actual) - candidateLoss)
      history += BigInt(times[i]!) * (absolute(totals.historical - totals.actual) - candidateLoss)
      if (totals.lower <= totals.actual && totals.actual <= totals.upper) covered += times[i]!
    }
    contractual.push(contract); historical.push(history); coverage.push(covered); invoiceLoss.push(wrong)
    digest.update(JSON.stringify([contract.toString(), history.toString(), covered]) + '\n')
  }
  const compare = (a: bigint, b: bigint) => a < b ? -1 : a > b ? 1 : 0
  contractual.sort(compare); historical.sort(compare); coverage.sort((a, b) => a - b); invoiceLoss.sort(compare)
  return { contractual, historical, coverage, invoiceLoss, hash: 'sha256:' + digest.digest('hex') }
}
export function registerForecastPortfolioCases() {
  test('both genuinely asymmetric paired baselines are required, including when the failing comparator is swapped', () => {
    for (const swapped of [false, true]) {
      const f = supportedFixture(), c = cell(f)
      for (const label of c.labels) {
        const receipt = { receiptId: label.origin + label.invoiceId, invoiceId: label.invoiceId, sourceId: 'native-ledger',
          effectiveAt: new Date(Date.parse(label.origin) + 86400000).toISOString(),
          knownAt: new Date(Date.parse(label.origin) + 86400000).toISOString(), sequence: '2', amount: money('1') }
        c.receipts.push(receipt); label.events.push({ ...receipt, eventId: receipt.receiptId, kind: 'receipt' })
      }
      for (const forecast of c.forecasts) for (const row of forecast.rows) {
        row.point = money(forecast.kind === 'candidate' ? '1.02'
          : (forecast.kind === 'contractual') !== swapped ? '1.10' : '1.01')
      }
      refresh(f); const output = resultCell(f), paired = output.statistics!.paired!
      const passing = swapped ? paired.historical : paired.contractual
      const failing = swapped ? paired.contractual : paired.historical
      assert.equal(passing.lowerImprovementSumMinor, '6240'); assert.equal(passing.passed, true)
      assert.equal(failing.lowerImprovementSumMinor, '-780'); assert.equal(failing.passed, false)
      assert.equal(output.point.statisticalGatesPassed, false)
      assert.equal(output.metrics!.baselineImprovementPassed, false)
      assert.ok(output.point.reasons.includes('confidence_threshold_failed'))
    }
  })
  test('strict paired bounds distinguish an exact zero from one minor unit without an epsilon', () => {
    // Low-level oracle only: one debtor is deliberately outside the assessor's support envelope.
    const grid = Array.from({ length: 8 }, (_, i) => [{ actual: 0n, candidate: 0n,
      contractual: i === 7 ? 1n : 0n, historical: 0n, lower: 0n, upper: 0n }])
    const output = bootstrapForecastGrid(grid, 8, 42, 2000), rank = forecastTailRank(2000, 0.05)
    assert.equal(output.contractual[rank], 1n); assert.equal(output.historical[rank], 0n)
  })
  test('heterogeneous sparse debtor portfolios use shared draws and exact portfolio loss above Number precision', () => {
    const large = 9007199254740993n
    const grid = Array.from({ length: 16 }, (_, i) => Array.from({ length: 30 }, (_, d) => {
      const active = i !== 0 && (d < 4 || i % 3 !== 0), even = d % 2 === 0
      const actual = active ? (even ? -large : large) : 0n
      return { actual, candidate: actual + (active ? even ? 5n : -5n : 0n),
        contractual: actual + (active ? even ? 9n : -1n : 0n),
        historical: actual + (active ? even ? 6n : -2n : 0n),
        lower: actual - (active ? BigInt(d % 4) : 0n), upper: actual + (active ? BigInt(d % 5) : 0n) }
    }))
    for (const row of grid) {
      assert.equal(absolute(row.reduce((n, x) => n + x.candidate - x.actual, 0n)), 0n)
    }
    assert.ok(grid[1]!.reduce((n, x) => n + absolute(x.candidate - x.actual), 0n) > 0n)
    const actual = bootstrapForecastGrid(grid, 2, 0, 2000), expected = oracle(grid, 2, 0, 2000)
    assert.deepEqual(actual.contractual, expected.contractual); assert.deepEqual(actual.historical, expected.historical)
    assert.deepEqual(actual.coverage, expected.coverage); assert.equal(actual.hash, expected.hash)
    assert.notDeepEqual(actual.contractual, expected.invoiceLoss)
  })
  test('persistent shocks remain visible at the method eight-block floor with thirty debtor clusters', () => {
    // A deterministic stress example, not an empirical nominal-confidence validation.
    const grid = Array.from({ length: 104 }, (_, i) => Array.from({ length: 30 }, () => ({ actual: 0n, candidate: 0n,
      contractual: i < 13 ? 100n : 0n, historical: i < 13 ? 100n : 0n, lower: -1n, upper: 1n })))
    const blocked = bootstrapForecastGrid(grid, 13, 42, 2000), iid = bootstrapForecastGrid(grid, 1, 42, 2000)
    const rank = forecastTailRank(2000, 0.05)
    assert.equal(blocked.contractual[rank], 0n); assert.ok(iid.contractual[rank]! > 0n)
    assert.notEqual(blocked.hash, iid.hash)
  })
  test('interval score preserves both exact miss penalties and negative cash rather than clipping refunds', () => {
    const f = supportedFixture(2, 1), c = cell(f)
    const prior = { receiptId: 'prior', invoiceId: 'i0', sourceId: 'native-ledger', effectiveAt: at(364),
      knownAt: at(364), sequence: '1', amount: money('100') }
    const received = { ...prior, receiptId: 'received', effectiveAt: at(366), knownAt: at(366), sequence: '2', amount: money('10') }
    c.receipts = [prior, received]
    c.labels[0]!.events = [{ ...received, eventId: 'receipt', kind: 'receipt' }]
    c.labels[1]!.events = [{ ...prior, effectiveAt: at(373), knownAt: at(373), sequence: '3',
      amount: money('10'), eventId: 'refund', kind: 'refund' }]
    for (const forecast of c.forecasts) for (const row of forecast.rows) {
      row.interval80 = forecast.kind === 'candidate' ? { lower: money('-5'), upper: money('5') }
        : { lower: money('-20'), upper: money('20') }
    }
    refresh(f); const output = resultCell(f)
    assert.equal(output.metrics!.actualMinor, '0')
    assert.equal(output.metrics!.absoluteErrorSums.candidate, '2000')
    assert.equal(output.intervalMetrics!.coveredOrigins, 0)
    assert.equal(output.intervalMetrics!.candidateScoreSumMinor, '12000')
    assert.equal(output.intervalMetrics!.baselineScoreSumMinor, '8000')
    assert.equal(output.intervalMetrics!.scorePassed, false)
  })
  test('a real late-cash restatement changes labels, scores and bounds and withdraws a formerly passing point assessment', () => {
    const f = supportedFixture(26, 200), original = assess(f), prior = structuredClone(original), c = cell(f)
    const originalPredictions = hash(c.forecasts.map(({ rows }) => rows))
    f.artifact.labelVersion = 2; f.artifact.supersedes = hash(original); f.artifact.evaluationId = 'evaluation-2'
    Object.assign(f.boundary.campaign!, { labelVersion: 2, mode: 'corrected_labels',
      previousAssessmentHash: hash(original), previousLabelHash: hash(f.artifact.cells.map(x => x.labelHash)),
      correctionEvidenceHash: hash('retained-late-receipts') })
    for (const coverage of c.coverage) {
      const effectiveAt = new Date(Date.parse(coverage.origin) + 86400000).toISOString()
      const knownAt = new Date(Date.parse(coverage.origin) + 28 * 86400000).toISOString()
      coverage.observationCutoff = new Date(Date.parse(coverage.origin) + 35 * 86400000).toISOString()
      coverage.knownThrough = coverage.observationCutoff
      coverage.evidenceHash = hash(['corrected-coverage', coverage.origin])
      const receipt = { receiptId: 'late-' + coverage.origin, invoiceId: 'i0', sourceId: 'native-ledger',
        effectiveAt, knownAt, sequence: '2', amount: money('1000') }
      c.receipts.push(receipt)
      c.labels.find(x => x.origin === coverage.origin && x.invoiceId === 'i0')!.events.push({
        ...receipt, eventId: receipt.receiptId, kind: 'receipt' })
    }
    refresh(f); const corrected = assess(f), before = original.cells[0]!, after = corrected.cells[0]!
    assert.equal(before.point.deterministicGatesPassed, true); assert.equal(before.point.statisticalGatesPassed, true)
    assert.equal(after.point.deterministicGatesPassed, false); assert.equal(after.point.statisticalGatesPassed, false)
    assert.equal(after.metrics!.actualMinor, '2600000'); assert.equal(after.metrics!.absoluteErrorSums.candidate, '2600000')
    assert.equal(before.intervalMetrics!.candidateScoreSumMinor, '1040000')
    assert.equal(after.intervalMetrics!.candidateScoreSumMinor, '21840000')
    assert.notDeepEqual(after.statistics!.paired, before.statistics!.paired)
    assert.notEqual(after.statistics!.labelHash, before.statistics!.labelHash)
    assert.notEqual(after.statistics!.evidenceHash, before.statistics!.evidenceHash)
    assert.equal(hash(c.forecasts.map(({ rows }) => rows)), originalPredictions)
    assert.equal(corrected.protocolHash, original.protocolHash)
    assert.equal(after.statistics!.predictionsHash, before.statistics!.predictionsHash)
    assert.equal(corrected.supersedes, hash(prior)); assert.deepEqual(original, prior)
    assert.equal(corrected.withdrawalRequired, true); assert.equal(after.point.admission, 'withheld')
    assert.equal(corrected.inference, 'unavailable'); assert.equal(corrected.promotion, 'unavailable')
  })
  test('a complete 200-invoice portfolio can satisfy all numerical interval gates while serving stays withheld', () => {
    // Rotate open invoices across weeks. All 200 identities and all 400 weekly observations enter the assessment.
    const f = supportedFixture(400, 200, '7d', 1, 10), c = cell(f)
    for (const forecast of c.forecasts) for (const row of forecast.rows) {
      const index = f.protocol.cells[0]!.origins.indexOf(row.origin)
      row.interval80 = { lower: money(index % 5 === 0 ? '1' : '-1'), upper: money('2') }
    }
    refresh(f); const result = assess(f), output = result.cells[0]!
    assert.equal(output.metrics!.invoiceCount, 200); assert.equal(output.metrics!.debtorCount, 30)
    assert.equal(output.point.deterministicGatesPassed, true); assert.equal(output.point.statisticalGatesPassed, true)
    assert.equal(output.interval80.deterministicGatesPassed, true)
    assert.equal(output.interval80.statisticalGatesPassed, true)
    assert.deepEqual(output.interval80.reasons, [])
    assert.equal(output.interval80.admission, 'withheld'); assert.equal(result.inference, 'unavailable')
    assert.equal(result.promotion, 'unavailable'); assert.equal(result.withdrawalRequired, true)
  })
  test('unsupported confidence annotations cannot change computed evidence on permitted identical inputs', () => {
    const f = supportedFixture(), original = resultCell(f).statistics
    cell(f).pointConfidence = { status: 'unsupported', methodHash: hash('claim'), evidenceHash: hash('unsupported'),
      repetitions: 1000000, independentDebtors: 1000000, independentTimeBlocks: 1000000 }
    cell(f).intervalConfidence = cell(f).pointConfidence
    assert.deepEqual(resultCell(f).statistics, original)
  })
}
