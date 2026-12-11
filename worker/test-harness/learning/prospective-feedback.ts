import type { ArmSpec } from './arms.js'
import { learningMetadataOf } from '@nessie/memory'
import type { TaskVerdict } from './verify.js'
import { confirmationFixture } from './confirmation.js'
import { fixtureById, type LearningFixture } from './fixtures/index.js'

export const FEEDBACK_HELD_OUT_SEEDS = [677, 859] as const

type StoredMemory = { id: string; content: string; metadata: unknown }

const bodyFromPreview = (preview: string | null): { id: string; content: string } | null => {
  if (!preview) return null
  try {
    const value: unknown = JSON.parse(preview)
    return value !== null && typeof value === 'object' && 'id' in value && typeof value.id === 'string'
      && 'content' in value && typeof value.content === 'string'
      && 'nextOffset' in value && value.nextOffset === null ? { id: value.id, content: value.content } : null
  } catch { return null }
}

/** Only a body from the second training run, opened before the held-out report, supports transfer. */
export const feedbackProcedureReads = (documents: readonly StoredMemory[],
  sourceRunId: string | undefined, appliedIds: readonly string[],
  successfulReads: readonly { outputPreview: string | null; endedAt: Date | null }[],
  reportStartedAt: Date | null) => {
  const procedures = documents.filter(document => {
    const learning = learningMetadataOf(document.metadata)
    return sourceRunId !== undefined && learning?.kind === 'procedure' && learning.evidence.runIds.includes(sourceRunId)
  })
  const bodyReceipts = successfulReads.map(call => ({ body: bodyFromPreview(call.outputPreview), endedAt: call.endedAt }))
  const matchesFor = (document: StoredMemory) => bodyReceipts.filter(call =>
    call.body?.id === document.id && call.body.content === document.content)
  const openedIds = procedures.filter(document => matchesFor(document).length > 0).map(document => document.id)
  const appliedProcedures = procedures.filter(item => appliedIds.includes(item.id))
  const readIds: string[] = []
  let proofComplete = sourceRunId !== undefined
  for (const document of appliedProcedures) {
    const matches = matchesFor(document)
    if (matches.some(call => call.endedAt && reportStartedAt && call.endedAt < reportStartedAt)) {
      readIds.push(document.id)
    } else if (!reportStartedAt || !matches.length
      || matches.some(call => !call.endedAt || call.endedAt.getTime() === reportStartedAt.getTime())) {
      proofComplete = false
    }
  }
  return { procedures: procedures.length, procedureIds: procedures.map(document => document.id),
    openedIds, appliedIds: appliedProcedures.map(document => document.id), readIds,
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
    const value = metadata as { kind?: unknown; source_run_id?: unknown; source_message_ids?: unknown } | null
    const citations = Array.isArray(value?.source_message_ids) ? value.source_message_ids as unknown[] : []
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
