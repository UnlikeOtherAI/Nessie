import type { ArmSpec } from './arms.js'
import { confirmationFixture } from './confirmation.js'
import { fixtureById, type LearningFixture } from './fixtures/index.js'

export const FEEDBACK_HELD_OUT_SEEDS = [677, 859] as const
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
