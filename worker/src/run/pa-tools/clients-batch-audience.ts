import type { PrismaClient } from '@prisma/client'
import type { OutreachBatchPreview } from '@nessie/schemas'
import {
  beginOutreachAudience,
  commitOutreachAudienceStep,
  estimateOutreachBatch,
  nextOutreachAudienceStep,
  outreachAudienceDefinition,
  outreachAudienceProgress,
  outreachBatchPreview,
  OutreachError,
  prepareOutreachRenderings,
  type OutreachBatchRow,
  type OutreachScope,
} from '@nessie/team-admin'

/** Plain addresses read a step at a time, as `nextOutreachAudienceStep` hands them out. */
const ADDRESSES_A_STEP = 200

/**
 * What an agent's proposal can show its approver before they press Send
 * (docs/standards/outreach.md → "Agent tools"). Only a batch to plain numbers
 * or addresses is worked out here, as the run's live requester: a contact list
 * or CRM records are the CRM's answer to a person, and only the API reads the
 * CRM as one, so those are read as the approver when they press Send. A
 * language the batch would have to translate is made there too, through the
 * team's translation: the worker has no translation of its own. Null when the
 * card cannot show the audience as it will go out.
 */
export const outreachProposalPreview = async (
  prisma: PrismaClient,
  scope: OutreachScope,
  proposed: OutreachBatchRow,
): Promise<OutreachBatchPreview | null> => {
  if (outreachAudienceDefinition(proposed).kind !== 'addresses') return null
  const batchId = proposed.id
  let batch = await beginOutreachAudience(prisma, scope, batchId, null)
  for (;;) {
    const progress = outreachAudienceProgress(batch)
    if (!progress) return null
    const step = await nextOutreachAudienceStep(prisma, batch, progress, ADDRESSES_A_STEP)
    if (step.kind === 'read') return null
    const done = step.kind === 'done'
    batch = await commitOutreachAudienceStep(prisma, scope, batchId, { ...progress, revision: batch.revision }, {
      candidates: done ? [] : step.candidates, looked: done ? 0 : step.candidates.length,
      next: done ? null : step.next, noAddress: 0, restricted: 0,
    })
    if (done || batch.audienceState !== 'resolving') break
  }
  if (batch.audienceState !== 'ready') return null
  try {
    await prepareOutreachRenderings(prisma, scope, batchId, {})
  } catch (error) {
    if (error instanceof OutreachError && error.code === 'OUTREACH_TRANSLATION_UNAVAILABLE') return null
    throw error
  }
  // Priced without a quote: the card says the segments and that each text is priced as it is sent.
  await estimateOutreachBatch(prisma, scope, batchId, {})
  return outreachBatchPreview(prisma, scope, batchId)
}
