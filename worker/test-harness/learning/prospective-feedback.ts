import type { ArmSpec } from './arms.js'
import { learningMetadataOf } from '@nessie/memory'
import type { TaskVerdict } from './verify.js'
import { confirmationFixture } from './confirmation.js'
import { fixtureById, type LearningFixture } from './fixtures/index.js'

export const FEEDBACK_HELD_OUT_SEEDS = [677, 859] as const

/** Only a body from the second training run, opened before the held-out report, supports transfer. */
export const feedbackProcedureReads = (documents: readonly { id: string; metadata: unknown }[],
  sourceRunId: string | undefined, appliedIds: readonly string[],
  successfulReads: readonly { outputPreview: string | null; endedAt: Date | null }[],
  reportStartedAt: Date | null) => {
  const procedures = documents.filter(document => {
    const learning = learningMetadataOf(document.metadata)
    return sourceRunId !== undefined && learning?.kind === 'procedure' && learning.evidence.runIds.includes(sourceRunId)
  })
  const readIds: string[] = []
  let proofComplete = sourceRunId !== undefined
  for (const document of procedures.filter(item => appliedIds.includes(item.id))) {
    const prefix = '{"id":' + JSON.stringify(document.id) + ','
    const matches = successfulReads.filter(call => call.outputPreview?.trimStart().startsWith(prefix))
    if (matches.some(call => call.endedAt && reportStartedAt && call.endedAt < reportStartedAt)) {
      readIds.push(document.id)
    } else if (!reportStartedAt || !matches.length
      || matches.some(call => !call.endedAt || call.endedAt.getTime() === reportStartedAt.getTime())) {
      proofComplete = false
    }
  }
  return { procedures: procedures.length, readIds, proofComplete: readIds.length > 0 || proofComplete }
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
