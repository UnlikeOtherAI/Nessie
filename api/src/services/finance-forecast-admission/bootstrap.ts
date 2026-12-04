import { createHash } from 'node:crypto'

export interface ForecastBootstrapObservation {
  actual: bigint
  candidate: bigint
  contractual: bigint
  historical: bigint
  lower: bigint | null
  upper: bigint | null
}
const abs = (n: bigint) => n < 0n ? -n : n
/** Mulberry32, including seed zero. Integer rejection sampling avoids modulo bias. */
export function forecastRandom(seed: number): (size: number) => number {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value)
    return (value ^ (value >>> 14)) >>> 0
  }
  return size => {
    const limit = 4294967296 - 4294967296 % size
    let value: number
    do { value = next() } while (value >= limit)
    return value % size
  }
}
/** One cluster draw applies to the debtor's entire invoice/time history. */
export function forecastDebtorWeights(count: number, random: (size: number) => number): bigint[] {
  const weights = Array<bigint>(count).fill(0n)
  for (let i = 0; i < count; i++) weights[random(count)]!++
  return weights
}
/** Circular moving blocks include every origin with equal marginal probability; truncate only the draw. */
export function forecastTimeWeights(count: number, length: number, random: (size: number) => number): number[] {
  const weights = Array<number>(count).fill(0)
  for (let drawn = 0; drawn < count;) {
    const start = random(count)
    for (let i = 0; i < length && drawn < count; i++, drawn++) weights[(start + i) % count]!++
  }
  return weights
}
export function bootstrapForecastGrid(grid: ForecastBootstrapObservation[][], blockOrigins: number,
  seed: number, repetitions: number) {
  const random = forecastRandom(seed), debtorCount = grid[0]!.length
  const contractual: bigint[] = [], historical: bigint[] = [], coverage: number[] = []
  const digest = createHash('sha256')
  // A debtor with no cash, predictions or interval endpoints at an origin
  // contributes zero at any weight. A missing interval must still participate.
  const rows = grid.map(row => row.flatMap((value, debtor) =>
    value.actual === 0n && value.candidate === 0n && value.contractual === 0n
      && value.historical === 0n && value.lower === 0n && value.upper === 0n
      ? [] : [{ debtor, value }]))
  for (let repetition = 0; repetition < repetitions; repetition++) {
    const debtors = forecastDebtorWeights(debtorCount, random)
    const times = forecastTimeWeights(grid.length, blockOrigins, random)
    let contractImprovement = 0n, historyImprovement = 0n, covered = 0
    for (const [i, row] of rows.entries()) {
      if (!times[i]) continue
      let actual = 0n, candidate = 0n, contract = 0n, history = 0n, lower = 0n, upper = 0n
      let interval = true
      for (const { debtor, value } of row) {
        const weight = debtors[debtor]!
        if (weight === 0n) continue
        actual += weight * value.actual; candidate += weight * value.candidate
        contract += weight * value.contractual; history += weight * value.historical
        if (value.lower === null || value.upper === null) interval = false
        else { lower += weight * value.lower; upper += weight * value.upper }
      }
      const timeWeight = BigInt(times[i]!)
      contractImprovement += timeWeight * (abs(contract - actual) - abs(candidate - actual))
      historyImprovement += timeWeight * (abs(history - actual) - abs(candidate - actual))
      if (interval && lower <= actual && actual <= upper) covered += times[i]!
    }
    contractual.push(contractImprovement); historical.push(historyImprovement); coverage.push(covered)
    digest.update(JSON.stringify([contractImprovement.toString(), historyImprovement.toString(), covered]) + '\n')
  }
  const compare = (a: bigint, b: bigint) => a < b ? -1 : a > b ? 1 : 0
  contractual.sort(compare); historical.sort(compare); coverage.sort((a, b) => a - b)
  return { contractual, historical, coverage, hash: 'sha256:' + digest.digest('hex') }
}
/** Monte Carlo tail guard: use a conservative order rank rather than treating a finite sample quantile as exact. */
export function forecastTailRank(repetitions: number, probability: number): number {
  return Math.max(0, Math.floor(repetitions * probability
    - 1.96 * Math.sqrt(repetitions * probability * (1 - probability))) - 1)
}
/** Wilson guard prevents a degenerate percentile bootstrap from certifying calibration. No money enters here. */
export function forecastCoverageGuard(covered: number, origins: number, effectiveOrigins: number): [number, number] {
  const proportion = covered / origins, z2 = 1.959963984540054 ** 2
  const denominator = 1 + z2 / effectiveOrigins
  const center = (proportion + z2 / (2 * effectiveOrigins)) / denominator
  const radius = Math.sqrt(z2 * (proportion * (1 - proportion) / effectiveOrigins
    + z2 / (4 * effectiveOrigins ** 2))) / denominator
  return [Math.max(0, center - radius), Math.min(1, center + radius)]
}
