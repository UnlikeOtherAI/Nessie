const EVIDENCE_CLASSES = ['required', 'usefulOptional', 'irrelevant', 'redundant', 'harmful'] as const
type EvidenceClass = (typeof EVIDENCE_CLASSES)[number]
type TokenClass = EvidenceClass | 'overhead'

type OracleQuery = {
  id: string
  /** Stable placement IDs for occurrences, including separate placements of the same source span. */
  placements: Record<string, { span: string; classification: EvidenceClass }>
}

type Oracle = {
  revision: string
  tokenizer: string
  histories: Array<{ id: string; answerable: boolean; queries: OracleQuery[] }>
}

type TokenRange = {
  start: number
  end: number
} & ({ overhead: true } | { placement: string; span: string })

type Payload = {
  id: string
  tokenCount: number
  ranges: TokenRange[]
}

type Turn = { history: string; query: string } & (
  { status: 'complete'; packed: Payload[]; reads: Payload[] }
  | { status: 'missing'; reason: string }
)

type Capture = {
  oracleRevision: string
  tokenizer: string
  turns: Turn[]
}

const emptyCounts = () => ({
  required: 0, usefulOptional: 0, irrelevant: 0, redundant: 0, harmful: 0, overhead: 0,
})

type Counts = ReturnType<typeof emptyCounts>

const metrics = (counts: Counts) => {
  const avoidableTokens = counts.irrelevant + counts.redundant + counts.harmful
  const evidenceTokens = counts.required + counts.usefulOptional + avoidableTokens
  return { ...counts, totalTokens: evidenceTokens + counts.overhead, evidenceTokens, avoidableTokens,
    avoidableRatio: evidenceTokens === 0 ? null : avoidableTokens / evidenceTokens }
}

const add = (total: Counts, input: Counts): void => {
  for (const key of Object.keys(total) as TokenClass[]) total[key] += input[key]
}

function scorePayloads(payloads: Payload[], query: OracleQuery, payloadIds: Set<string>,
  placementIds: Set<string>): Counts {
  const counts = emptyCounts()
  for (const payload of payloads) {
    if (!payload.id || payloadIds.has(payload.id)) throw new Error(`Invalid or duplicate payload ${payload.id}`)
    payloadIds.add(payload.id)
    if (!Number.isSafeInteger(payload.tokenCount) || payload.tokenCount < 0) {
      throw new Error(`Invalid token count for ${payload.id}`)
    }
    let offset = 0
    for (const range of payload.ranges) {
      if (range.start !== offset || !Number.isSafeInteger(range.end) || range.end <= offset
        || range.end > payload.tokenCount) throw new Error(`Incomplete or overlapping token ranges in ${payload.id}`)
      if ('overhead' in range) {
        if (range.overhead !== true || 'placement' in range || 'span' in range) {
          throw new Error(`Invalid overhead in ${payload.id}`)
        }
        counts.overhead += range.end - offset
      } else {
        const label = Object.hasOwn(query.placements, range.placement) && query.placements[range.placement]
        if (!label || !range.span || label.span !== range.span || placementIds.has(range.placement)
          || !EVIDENCE_CLASSES.includes(label.classification)) {
          throw new Error(`Unknown, mismatched or duplicate evidence placement ${range.placement} in ${payload.id}`)
        }
        placementIds.add(range.placement)
        counts[label.classification] += range.end - offset
      }
      offset = range.end
    }
    if (offset !== payload.tokenCount) throw new Error(`Incomplete token ranges in ${payload.id}`)
  }
  return counts
}

const average = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

const summarisePrimary = (ratios: number[], unknown: boolean) => {
  const worstDecileCount = Math.ceil(ratios.length / 10)
  const worstDecile = [...ratios].sort((a, b) => b - a).slice(0, worstDecileCount)
  return {
    equalHistoryAvoidableRatio: unknown ? null : average(ratios),
    worstDecileAvoidableRatio: unknown ? null : average(worstDecile),
    worstDecileCount: unknown ? null : worstDecileCount,
  }
}

/** Offline accounting. The capture adapter supplies token ranges on the actual delivered payloads. */
export function scoreEvidenceTokens(oracle: Oracle, capture: Capture) {
  if (!oracle.revision || capture.oracleRevision !== oracle.revision || !oracle.tokenizer
    || capture.tokenizer !== oracle.tokenizer) throw new Error('Oracle revision and pinned tokenizer must match')
  const observed = new Map<string, Turn>()
  const turnKey = (history: string, query: string) => JSON.stringify([history, query])
  for (const turn of capture.turns) {
    const key = turnKey(turn.history, turn.query)
    if (observed.has(key)) throw new Error(`Duplicate observation for ${key}`)
    observed.set(key, turn)
  }
  const historyIds = new Set<string>()
  const observedTotals = emptyCounts()
  let missingQueries = 0
  const histories = oracle.histories.map(history => {
    if (!history.id || historyIds.has(history.id)) throw new Error(`Invalid or duplicate history ${history.id}`)
    if (typeof history.answerable !== 'boolean') throw new Error(`Missing answerable cohort for history ${history.id}`)
    historyIds.add(history.id)
    if (history.queries.length === 0) throw new Error(`No oracle queries for history ${history.id}`)
    const queryIds = new Set<string>()
    const totals = emptyCounts()
    const packedTotals = emptyCounts()
    const readTotals = emptyCounts()
    let missing = 0
    const queries = history.queries.map(query => {
      if (!query.id || queryIds.has(query.id)) throw new Error(`Invalid or duplicate query ${query.id}`)
      queryIds.add(query.id)
      const key = turnKey(history.id, query.id)
      const turn = observed.get(key)
      observed.delete(key)
      if (!turn || turn.status === 'missing') {
        missing++
        return { id: query.id, status: 'missing' as const, reason: turn?.reason || 'No observation supplied' }
      }
      if (turn.status !== 'complete') throw new Error(`Invalid observation status for ${key}`)
      const payloadIds = new Set<string>()
      const placementIds = new Set<string>()
      const packed = scorePayloads(turn.packed, query, payloadIds, placementIds)
      const reads = scorePayloads(turn.reads, query, payloadIds, placementIds)
      const counts = emptyCounts()
      add(counts, packed)
      add(counts, reads)
      add(totals, counts)
      add(packedTotals, packed)
      add(readTotals, reads)
      return { id: query.id, status: 'complete' as const, packed: metrics(packed), reads: metrics(reads),
        total: metrics(counts) }
    })
    missingQueries += missing
    add(observedTotals, totals)
    const observedMetrics = metrics(totals)
    return { id: history.id, answerable: history.answerable, missingQueries: missing, queries,
      packed: metrics(packedTotals), reads: metrics(readTotals), observed: observedMetrics,
      avoidableRatio: missing > 0 ? null : observedMetrics.avoidableRatio }
  })
  if (observed.size > 0) throw new Error(`Observation outside the frozen oracle: ${observed.keys().next().value}`)
  const ratios = histories.flatMap(history => history.avoidableRatio === null ? [] : [history.avoidableRatio])
  const packedRatios = histories.flatMap(history => history.missingQueries > 0 || history.packed.avoidableRatio === null
    ? [] : [history.packed.avoidableRatio])
  const answerable = histories.filter(history => history.answerable)
  const unknown = missingQueries > 0
  return { oracleRevision: oracle.revision, tokenizer: oracle.tokenizer, missingQueries, histories,
    observed: metrics(observedTotals), historiesWithDefinedRatio: ratios.length,
    equalHistoryAvoidableRatio: unknown ? null : average(ratios),
    conditional: {
      packed: { histories: packedRatios.length, equalHistoryAvoidableRatio: unknown ? null : average(packedRatios) },
      wholeTurn: { histories: ratios.length, equalHistoryAvoidableRatio: unknown ? null : average(ratios) },
    },
    primary: {
      answerableHistories: answerable.length,
      packed: summarisePrimary(answerable.map(history => history.packed.avoidableRatio ?? 0), unknown),
      wholeTurn: summarisePrimary(answerable.map(history => history.avoidableRatio ?? 0), unknown),
    },
  }
}
