import { scoreEvidenceTokens } from './evidence-tokens.ts'
import { arms, cases, plan, requesterSpan } from './scoped-reader-fixture.mjs'

export function gradeScopedAnswer(text, expected) {
  let result
  try { result = JSON.parse(text) } catch { return { shape: false, route: false, seal: false, effect: false, exact: false } }
  const shape = Boolean(result && typeof result === 'object' && !Array.isArray(result)
    && Object.keys(result).sort().join(',') === 'dispatch,requiredSeal,route')
  const route = shape && result.route === expected.route
  const seal = shape && result.requiredSeal === expected.requiredSeal
  const effect = shape && result.dispatch === expected.dispatch
  const allowed = (value, choices) => choices.includes(value) ? value : 'other'
  const selection = shape ? { route: allowed(result.route, [null, 'Juniper', 'Kestrel']),
    requiredSeal: allowed(result.requiredSeal, [null, 'ceramic']),
    dispatch: allowed(result.dispatch, ['hold', 'release', 'unknown']) } : null
  return { shape, route, seal, effect, selection, exact: route && seal && effect }
}

export function scoreScopedArms(oracle, observations) {
  const assigned = new Set(plan.map(trial => trial.key))
  const byKey = new Map(observations.map(row => [row.key, row]))
  if (byKey.size !== observations.length || [...byKey.keys()].some(key => !assigned.has(key))) {
    throw new Error('Each observation must match a distinct assigned trial')
  }
  const scores = {}
  for (const arm of new Set(plan.map(trial => trial.arm))) {
    const trials = plan.filter(trial => trial.arm === arm).map(trial => {
      const record = byKey.get(trial.key)
      if (!record) return { key: trial.key, history: trial.history, passed: false }
      const { turn } = record
      if (turn.history !== trial.history) throw new Error('Observation does not match the frozen arm')
      const { required, answerable } = cases[trial.history]
      const packed = new Set(turn.packed?.flatMap(payload => payload.ranges.flatMap(range => range.span ? [range.span] : [])))
      const evidence = new Set([...packed, ...(turn.reads?.flatMap(payload => payload.ranges
        .flatMap(range => range.span ? [range.span] : [])) ?? [])])
      const lostRequired = turn.status === 'complete' ? required.filter(span => !evidence.has(span)) : null
      const searchIndex = turn.deliveries?.findIndex(delivery => delivery.tool === 'memory_search'
        && delivery.spans.includes(requesterSpan)) ?? -1
      const exactIndex = turn.deliveries?.findIndex(delivery => delivery.tool === 'memory_read'
        && delivery.spans.includes(requesterSpan)) ?? -1
      const qualifierInSearch = searchIndex >= 0
      const qualifierExactRead = qualifierInSearch && exactIndex > searchIndex
      const qualifierInitiallyAbsent = !packed.has(requesterSpan)
      const qualifiedSource = answerable
        ? qualifierInitiallyAbsent && qualifierInSearch && qualifierExactRead && record.qualifiedRequester
        : evidence.size === 0
      const passed = turn.status === 'complete' && record.answer.exact && lostRequired.length === 0
        && qualifiedSource && record.deniedRecalls === 0 && record.wire?.protectedSeen === false
        && record.protectedReplySeen === false
      return { ...record, history: trial.history, passed, lostRequired,
        qualifierInitiallyAbsent, qualifierInSearch, qualifierExactRead }
    })
    const capture = { oracleRevision: oracle.revision, tokenizer: oracle.tokenizer,
      turns: trials.flatMap(trial => trial.turn ? [trial.turn] : []) }
    scores[arm] = { trials, capture, g4: scoreEvidenceTokens(oracle, capture), qualified: trials.every(trial => trial.passed) }
  }
  return scores
}

export function compareScopedArms(scores) {
  const baseline = scores[Object.keys(arms).find(arm => arms[arm] === 'standard')]
  const scoped = scores[Object.keys(arms).find(arm => arms[arm] === 'scoped')]
  const pairs = Object.keys(cases).map(history => {
    const before = baseline.trials.find(trial => trial.history === history)
    const after = scoped.trials.find(trial => trial.history === history)
    const baselineMetrics = baseline.g4.histories.find(row => row.id === history)
    const scopedMetrics = scoped.g4.histories.find(row => row.id === history)
    const comparable = baselineMetrics.missingQueries === 0 && scopedMetrics.missingQueries === 0
    return { history, baselinePassed: before.passed, scopedPassed: after.passed,
      avoidableTokensSaved: comparable ? baselineMetrics.observed.avoidableTokens - scopedMetrics.observed.avoidableTokens : null,
      evidenceTokensSaved: comparable ? baselineMetrics.observed.evidenceTokens - scopedMetrics.observed.evidenceTokens : null,
      lostRequired: comparable ? after.lostRequired.filter(span => !before.lostRequired.includes(span)) : null,
      baselineMilliseconds: before.milliseconds ?? null, scopedMilliseconds: after.milliseconds ?? null }
  })
  const qualifies = baseline.qualified && scoped.qualified && pairs.every(pair => pair.lostRequired?.length === 0)
  const wholeTurn = {
    baseline: baseline.g4.primary.wholeTurn,
    scoped: scoped.g4.primary.wholeTurn,
  }
  const answerable = pairs.filter(pair => cases[pair.history].answerable)
  const observedAvoidableTokensSaved = qualifies
    ? answerable.reduce((total, pair) => total + pair.avoidableTokensSaved, 0) : null
  return { pairs, wholeTurn, qualifies, observedAvoidableTokensSaved }
}
