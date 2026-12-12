import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { scoreEvidenceTokens } from './evidence-tokens.ts'

function readPinned(root, file, expected) {
  const bytes = readFileSync(join(root, file + '.json'))
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Recorded receipt changed: ' + file)
  return JSON.parse(bytes.toString('utf8'))
}

/** The recorded span ledger can describe delivery, but cannot make fresh authorization decisions. */
export function attributeRecordedRepeatedEvidence(root, frozen) {
  const oracle = readPinned(root, 'oracle', frozen.native.oracle)
  const capture = readPinned(root, 'capture', frozen.native.capture)
  const journeys = readPinned(root, 'journeys', frozen.native.journeys)
  if (oracle.tokenizer !== frozen.native.tokenizer) throw new Error('Recorded tokenizer pin changed')
  const score = scoreEvidenceTokens(oracle, capture)
  const widths = []
  const histories = capture.turns.map(turn => {
    const journey = journeys.outcomes[turn.history]
    if (turn.status !== 'complete' || turn.reads.length !== 1 || journey.run.status !== 'completed'
      || journey.memoryToolCalls.memory_search !== 1 || journey.memoryToolCalls.memory_read !== 0) {
      throw new Error('The recorded case does not establish one new explicit search delivery')
    }
    const packed = new Map(turn.packed.flatMap(payload => payload.ranges)
      .filter(range => range.span).map(range => [range.span, range.end - range.start]))
    const label = oracle.histories.find(history => history.id === turn.history).queries
      .find(query => query.id === turn.query).placements
    let firstSearchDuplicateTokens = 0
    let firstSearchIrrelevantTokens = 0
    for (const range of turn.reads[0].ranges) {
      if (!range.span) continue
      const tokens = range.end - range.start
      const classification = label[range.placement].classification
      if (classification === 'redundant' && packed.get(range.span) === tokens) {
        firstSearchDuplicateTokens += tokens
        widths.push(tokens)
      } else if (classification === 'irrelevant' && !packed.has(range.span)) {
        firstSearchIrrelevantTokens += tokens
      } else {
        throw new Error('Recorded search placement needs a different attribution rule')
      }
    }
    const metrics = score.histories.find(history => history.id === turn.history)
    const packedHarmfulTokens = metrics.packed.harmful
    if (packedHarmfulTokens + firstSearchDuplicateTokens + firstSearchIrrelevantTokens !== metrics.observed.avoidableTokens) {
      throw new Error('Recorded attributed avoidable counts do not reconcile')
    }
    return { history: turn.history, packedHarmfulTokens, firstSearchDuplicateTokens, firstSearchIrrelevantTokens,
      avoidable: metrics.observed.avoidableTokens, evidence: metrics.observed.evidenceTokens, deliberateSearches: 1,
      reissuedSearches: 0, exactReads: 0, transportReplayIncludedInG4: 0, actualTransportReplayTokens: null }
  })
  const candidateCeiling = widths.reduce((sum, width) => sum + width, 0)
  return { histories, smallestRecordedDuplicateSpan: widths.length ? Math.min(...widths) : null, candidateCeiling,
    provenEligibleSubstitutionTokens: 0, unsupported: 'The receipt lacks a current version and scoped authority proof',
    observed: score.primary.wholeTurn,
    allDuplicatesRemovedBound: { avoidable: score.observed.avoidableTokens - candidateCeiling,
      evidence: score.observed.evidenceTokens - candidateCeiling } }
}
