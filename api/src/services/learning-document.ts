import type { PrismaClient } from '@prisma/client'
import { contentHash, requestHash, type AdmissionAuthority, type Cohort } from '@remember-ninja/learning'
import { createRememberLearningClient, rememberActorIdentity } from '@nessie/memory'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { LearningConfigurationError } from './learning-configuration.js'

export const assertLearningDocumentWrite = (actor: AuthorizedActionContext, revision: { cohort: Cohort }): void => {
  const { identity } = rememberActorIdentity(actor)
  if (revision.cohort.organizationId !== identity.organizationId
    || (revision.cohort.scope === 'personal' ? revision.cohort.subject !== identity.subject
      : revision.cohort.teamId !== identity.teamId || !isAdminActor(actor))) {
    throw new LearningConfigurationError('MEMORY_WRITE_DENIED', 403)
  }
}

/** Human edits save a new candidate. Saving is never independent browser verification. */
export const reviseLearningDocument = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  agentId: string, input: { expectedRevisionId: string; markdown: string; requestId: string },
) => {
  const client = createRememberLearningClient({ prisma }, { actorContext: actor,
    agentId, destinationId: `knowledge:${agentId}`, runId: null })
  const loaded = await client.call('materialise', { revisionId: input.expectedRevisionId, mode: 'inspection', maxTokens: 1_000_000 })
  if (loaded.status !== 'materialised') throw new LearningConfigurationError('MEMORY_VERSION_UNAVAILABLE', 409)
  const revision = loaded.revision
  assertLearningDocumentWrite(actor, revision)
  const reviewId = input.requestId
  const window = { streamId: `knowledge-edit:${reviewId}`, afterSequence: 0, throughSequence: 1,
    manifestHash: requestHash({ revisionId: revision.revisionId, markdownHash: contentHash(input.markdown) }), policyVersion: 'human-edit-v1' }
  await client.call('fence', { reviewId, cohort: revision.cohort, window, epoch: 1, expiresAt: Date.now() + 60_000 })
  const admission: AdmissionAuthority = { markdownHash: contentHash(input.markdown), role: revision.role,
    support: 'unverified', explicitSubjectInstruction: false, risk: revision.risk,
    mayEdit: true, mayActivate: false, approvalRef: null }
  const writer = createRememberLearningClient({ prisma }, { actorContext: actor, agentId,
    destinationId: `knowledge:${agentId}`, runId: null, admission })
  return writer.call('admit', { reviewId, cohort: revision.cohort, window, epoch: 1,
    idempotencyKey: `human-edit:${reviewId}`, sources: revision.evidence,
    proposal: { recordId: revision.recordId, expectedRevisionId: revision.revisionId,
      role: revision.role, markdown: input.markdown, descriptor: revision.descriptor,
      applicability: revision.applicability, risk: revision.risk, evidence: revision.evidence,
      manifest: revision.manifest, revalidateAfter: revision.revalidateAfter } })
}
