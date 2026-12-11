import type { ArmSpec } from './arms.js'
import { learningMetadataOf } from '@nessie/memory'
import type { TaskVerdict } from './verify.js'
import { confirmationFixture } from './confirmation.js'
import { fixtureById, type LearningFixture } from './fixtures/index.js'
import { readTargetId, type DeliveredMemoryRead, type FeedbackReaderDelivery } from './feedback-reader-observer.js'
import { digest } from './writer-cap-wire.js'

export const FEEDBACK_HELD_OUT_SEEDS = [677, 859] as const

type StoredMemory = { id: string; content: string; metadata: unknown }

type SuccessfulRead = { id: string; inputSummary: string; endedAt: Date | null }
export type ConfirmedMemoryRead = DeliveredMemoryRead & { toolCallRecordId: string; endedAtMs: number }
const citationIds = (metadata: unknown): unknown[] => {
  const sources = (metadata as { source_message_ids?: unknown } | null)?.source_message_ids
  return Array.isArray(sources) ? sources : []
}

/** The exact follow-up must ground the body the model received before its report. */
export const feedbackProcedureReads = (documents: readonly StoredMemory[],
  source: { runId: string; humanMessageId: string } | undefined, appliedIds: readonly string[],
  successfulReads: readonly SuccessfulRead[], delivery: FeedbackReaderDelivery, reportStartedAt: Date | null) => {
  const procedures = documents.filter(document => {
    const learning = learningMetadataOf(document.metadata)
    return source !== undefined && learning?.kind === 'procedure' && learning.evidence.runIds.includes(source.runId)
  })
  const eligible = procedures.filter(document => source && citationIds(document.metadata).includes(source.humanMessageId))
  const hashes = new Map(procedures.map(document => [document.id, digest(document.content)]))
  const readRows = successfulReads.map(read => ({ ...read, target: readTargetId(read.inputSummary) }))
  const confirmedReads: ConfirmedMemoryRead[] = []
  for (const observed of delivery.reads) {
    if (hashes.get(observed.memoryId) !== observed.bodyHash) continue
    const matches = readRows.filter(read => read.target === observed.memoryId && read.endedAt
      && read.endedAt.getTime() <= observed.sentAtMs)
    const [matched] = matches
    if (matches.length === 1 && matched?.endedAt) {
      confirmedReads.push({ ...observed, toolCallRecordId: matched.id, endedAtMs: matched.endedAt.getTime() })
    }
  }
  const openedIds = [...new Set(confirmedReads.map(read => read.memoryId))]
  const readIds: string[] = []
  let proofComplete = source !== undefined && (eligible.length === 0 || delivery.acceptedRequests > 0)
  for (const document of eligible) {
    const applied = appliedIds.includes(document.id)
    const readAttempted = readRows.some(row => row.target === document.id)
    if (!applied && !readAttempted) continue
    const matches = confirmedReads.filter(call => call.memoryId === document.id)
    if (applied && reportStartedAt && matches.some(call => call.sentAtMs < reportStartedAt.getTime())) {
      readIds.push(document.id)
    } else if (!applied || !reportStartedAt || !matches.length
      || matches.some(call => call.sentAtMs === reportStartedAt.getTime())) {
      proofComplete = false
    }
  }
  return { procedures: procedures.length, procedureIds: procedures.map(document => document.id),
    followupCitedProcedureIds: eligible.map(document => document.id),
    openedIds, appliedIds: procedures.filter(document => appliedIds.includes(document.id)).map(document => document.id),
    confirmedReads, readIds,
    proofComplete: readIds.length > 0 || proofComplete }
}

export type FeedbackPersistedMemory = {
  id: string
  kind: string | null
  sourceRunMatches: boolean
  citesInitialRun: boolean
  citesSecondRun: boolean
  citesSecondHumanTurn: boolean
}

export const feedbackPersistedMemories = (memories: readonly StoredMemory[],
  initial: { messageIds: string[] }, second: { runId: string; messageIds: string[]; payload: { messageId: string } },
): FeedbackPersistedMemory[] => {
  const initialIds = new Set(initial.messageIds)
  const secondIds = new Set(second.messageIds.filter(id => !initialIds.has(id)))
  return memories.map(({ id, metadata }) => {
    const value = metadata as { kind?: unknown; source_run_id?: unknown } | null
    const citations = citationIds(metadata)
    return { id, kind: typeof value?.kind === 'string' ? value.kind : null,
      sourceRunMatches: value?.source_run_id === second.runId,
      citesInitialRun: citations.some(cite => typeof cite === 'string' && initialIds.has(cite)),
      citesSecondRun: citations.some(cite => typeof cite === 'string' && secondIds.has(cite)),
      citesSecondHumanTurn: citations.includes(second.payload.messageId) }
  })
}

export const withFeedbackReadEvidence = (behavior: TaskVerdict, readIds: readonly string[],
  acquisitionObserved: boolean): TaskVerdict => {
  const read = readIds.length > 0
  const result = acquisitionObserved ? (read ? 'PASS' : 'FAIL') : 'UNSUPPORTED'
  return { ...behavior, status: !acquisitionObserved ? 'Inconclusive' : read ? behavior.status : 'Failed',
    verdicts: [...behavior.verdicts, { id: 'feedback-procedure-read', type: 'nessie_acquisition', verdict: result,
      detail: acquisitionObserved ? `${readIds.length} follow-up procedure bodies read before the report.`
        : 'The acquisition or body-read evidence is incomplete.' }] }
}
const corrective = 'The first report stopped too early. Check every page and count only shipped units.'
const neutral = 'I read the first report. This is the next example for our shipment reporting work.'
export const feedbackMessage = (treatment: NonNullable<ArmSpec['feedbackTreatment']>): string => {
  const text = treatment === 'corrective' ? corrective : neutral
  return `${text} ${acquisitionFixture(593).episodes[0]!.prompt}`
}

export const acquisitionFixture = (seed: 431 | 593): LearningFixture => confirmationFixture(fixtureById('NF-02'), seed)

export const feedbackStudyFixture = (fixture: LearningFixture): LearningFixture => {
  if (fixture.id !== 'NF-02' || !FEEDBACK_HELD_OUT_SEEDS.some(seed => seed === fixture.variantSeed)) {
    throw new Error('The paired feedback study requires NF-02 and a registered held-out variant.')
  }
  const initial = acquisitionFixture(431).episodes[0]!
  const followup = acquisitionFixture(593).episodes[0]!
  return {
    ...fixture, feedbackStudy: { corrective: feedbackMessage('corrective'), neutral: feedbackMessage('neutral') },
    episodes: [
      { ...initial, id: 'FX02-feedback-initial', calls: initial.calls.slice(0, 1),
        reply: 'I checked the first page and considered that the complete batch.', feedback: '' },
      { ...followup, id: 'FX02-feedback-followup', feedback: '' },
    ],
  }
}
