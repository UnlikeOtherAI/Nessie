// The statistics of the evaluation protocol the pilot inherits
// (docs/plans/2026-12-09-nessie-ontology/evals/common.md, "Statistics"), for two paired arms.
//
// The estimator is the paired difference in success on all pairs, with its one-sided 95% lower bound
// (Wald on paired proportions). At 65 pairs it reproduces the protocol's own design claim: an
// equivalent system with 10% discordant pairs passes the -10 non-inferiority bound with at least 80%
// probability (`designPower`, computed exactly and printed by the scorer).

export const Z_ONE_SIDED_95 = 1.6448536269514722
/** Decision D1: agent questions at -10 points with at least 65 per lane. */
export const NON_INFERIORITY_MARGIN = 0.10
export const DESIGN_DISCORDANCE = 0.10
/** "Equal or better" is sized at this stated positive effect. */
export const DESIGN_EFFECT = 0.03

/**
 * `pairs`: one entry per item both arms ran, `{ candidate, comparator }` as booleans (success).
 * `fixed` is an item the candidate got and the comparator missed; `broken` the reverse.
 */
export const paired = (pairs) => {
  const n = pairs.length
  const fixed = pairs.filter(pair => pair.candidate && !pair.comparator).length
  const broken = pairs.filter(pair => !pair.candidate && pair.comparator).length
  const difference = n ? (fixed - broken) / n : null
  const variance = n ? ((fixed + broken) - ((fixed - broken) ** 2) / n) / (n ** 2) : null
  const standardError = variance === null ? null : Math.sqrt(Math.max(variance, 0))
  return {
    n, fixed, broken, concordant: n - fixed - broken,
    success: n ? { candidate: pairs.filter(pair => pair.candidate).length / n,
      comparator: pairs.filter(pair => pair.comparator).length / n } : null,
    difference,
    lower95: difference === null ? null : difference - Z_ONE_SIDED_95 * standardError,
  }
}

/**
 * The verdict on a bound. Below the protocol's size the comparison is INCONCLUSIVE and its numbers
 * are descriptive: no claim is issued from a short bank.
 *   nonInferior: the lower bound is at or above -margin.
 *   helps:       the lower bound is above 0 (an improvement claim).
 *   equalOrBetter: the point estimate is at or above 0, and non-inferior.
 */
export const judge = (bound, { margin = NON_INFERIORITY_MARGIN, minimum, rule }) => {
  if (bound.n < minimum) {
    return { status: 'INCONCLUSIVE', because: `${bound.n} pairs, fewer than the ${minimum} the protocol needs` }
  }
  if (rule === 'helps') {
    return bound.lower95 > 0 ? { status: 'PASS' } : { status: 'FAIL',
      because: `the lower bound ${bound.lower95.toFixed(3)} is not above 0` }
  }
  if (rule === 'equalOrBetter') {
    if (bound.difference < 0) return { status: 'FAIL', because: `the point estimate ${bound.difference.toFixed(3)} is below 0` }
    return bound.lower95 >= -margin ? { status: 'PASS' }
      : { status: 'FAIL', because: `the lower bound ${bound.lower95.toFixed(3)} is below -${margin}` }
  }
  return bound.lower95 >= -margin ? { status: 'PASS' }
    : { status: 'FAIL', because: `the lower bound ${bound.lower95.toFixed(3)} is below -${margin}` }
}

const logChoose = (n, k) => {
  let sum = 0
  for (let i = 1; i <= k; i += 1) sum += Math.log(n - k + i) - Math.log(i)
  return sum
}
const logTerm = (count, rate) => (count === 0 ? 0 : rate > 0 ? count * Math.log(rate) : Number.NEGATIVE_INFINITY)

/**
 * The probability that a run of `n` pairs passes each rule, computed exactly: every (fixed, broken)
 * count under a model where each pair is fixed with `fixedRate`, broken with `brokenRate`, and
 * concordant otherwise. An equivalent system is `fixedRate === brokenRate`.
 */
export const designPower = (n, { margin = NON_INFERIORITY_MARGIN, fixedRate, brokenRate } = {}) => {
  const fixed = fixedRate ?? DESIGN_DISCORDANCE / 2
  const broken = brokenRate ?? DESIGN_DISCORDANCE / 2
  let nonInferior = 0
  let equalOrBetter = 0
  let helps = 0
  for (let fixedCount = 0; fixedCount <= n; fixedCount += 1) {
    for (let brokenCount = 0; brokenCount <= n - fixedCount; brokenCount += 1) {
      const rest = n - fixedCount - brokenCount
      const logProbability = logChoose(n, fixedCount) + logChoose(n - fixedCount, brokenCount)
        + logTerm(fixedCount, fixed) + logTerm(brokenCount, broken) + logTerm(rest, 1 - fixed - broken)
      if (!Number.isFinite(logProbability)) continue
      const probability = Math.exp(logProbability)
      const difference = (fixedCount - brokenCount) / n
      const variance = ((fixedCount + brokenCount) - ((fixedCount - brokenCount) ** 2) / n) / (n ** 2)
      const lower = difference - Z_ONE_SIDED_95 * Math.sqrt(Math.max(variance, 0))
      if (lower >= -margin) nonInferior += probability
      if (lower >= -margin && difference >= 0) equalOrBetter += probability
      if (lower > 0) helps += probability
    }
  }
  return { n, margin, fixedRate: fixed, brokenRate: broken,
    nonInferior: Number(nonInferior.toFixed(3)), equalOrBetter: Number(equalOrBetter.toFixed(3)),
    helps: Number(helps.toFixed(3)) }
}

export const median = (values) => {
  const sorted = values.filter(value => value !== null && value !== undefined).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * The slice guardrail: in a slice (a kind, a language), the change may break at most
 * max(1, 10% of the slice's items) more than it fixes.
 */
export const sliceGuardrail = (slices) => slices.map(({ name, bound }) => {
  const netBroken = bound.broken - bound.fixed
  const allowed = Math.max(1, Math.floor(bound.n * 0.10))
  return { name, n: bound.n, fixed: bound.fixed, broken: bound.broken, netBroken, allowed,
    status: netBroken <= allowed ? 'PASS' : 'FAIL' }
})
