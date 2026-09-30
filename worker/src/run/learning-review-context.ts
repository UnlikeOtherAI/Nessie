import type { PrismaClient } from '@prisma/client'
import {
  learningEvidenceManifest, loadRememberSource, rememberActorIdentity, requireRememberLiveAuthority,
  resolveLearningCohort, RememberAuthorityError,
} from '@nessie/memory'
import { BindingSchema, SourceSchema, type LearningWindow } from '@remember-ninja/learning'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import type { LearningEvidence } from '@deep/agent'

export const loadLearningReviewOrigin = async (
  prisma: PrismaClient,
  reviewId: string,
  overrides: { authorize?: typeof requireRememberLiveAuthority; loadSource?: typeof loadRememberSource } = {},
) => {
  const review = await prisma.learningReview.findUniqueOrThrow({ where: { id: reviewId }, include: { stream: true } })
  const events = await prisma.learningEvidenceEvent.findMany({ where: { streamId: review.streamId,
    sequence: { gt: review.afterSequence, lte: review.throughSequence } }, orderBy: { sequence: 'asc' } })
  if (!events.length || events.length !== Number(review.throughSequence - review.afterSequence)
    || events.some((event, index) => event.sequence !== review.afterSequence + BigInt(index + 1))
    || learningEvidenceManifest(events) !== review.manifestHash) {
    throw new RememberAuthorityError('evidence_window_mismatch')
  }
  const actor = AuthorizedActionContextSchema.parse(events[0]!.actorContext)
  const { identity, userId, teamId } = rememberActorIdentity(actor)
  if (review.stream.organizationId !== actor.tenant.organizationId || review.stream.userId !== userId
    || events.some((event) => {
      const other = AuthorizedActionContextSchema.parse(event.actorContext)
      return other.tenant.organizationId !== actor.tenant.organizationId
        || other.actionContext.effectiveUserId !== userId
        || JSON.stringify(other.actionContext.uoaIdentity) !== JSON.stringify(identity)
    })) throw new RememberAuthorityError('evidence_origin_mismatch')
  const resolution = await resolveLearningCohort(prisma, { actorContext: actor,
    agentId: review.stream.agentId, threadId: review.stream.threadId })
  if (resolution.mode !== 'remember' || !resolution.cohort
    || resolution.configurationId !== review.stream.cohortId || resolution.policyVersion !== review.policyVersion) {
    throw new RememberAuthorityError('cohort_changed')
  }
  await (overrides.authorize ?? requireRememberLiveAuthority)(prisma, actor)
  const window: LearningWindow = { streamId: review.streamId, afterSequence: Number(review.afterSequence),
    throughSequence: Number(review.throughSequence), manifestHash: review.manifestHash,
    policyVersion: review.policyVersion }
  const binding = BindingSchema.parse({ subject: identity.subject, organizationId: identity.organizationId,
    teamId: identity.teamId, tokenVersion: identity.tokenVersion, localOrganizationId: actor.tenant.organizationId,
    localTeamId: teamId, agentId: review.stream.agentId, requestId: actor.actionContext.requestId,
    runId: events[0]!.runId, destinationId: `knowledge:${review.stream.agentId}`,
    operation: 'memory.write', bodyHash: review.manifestHash, grantId: randomUUID() })
  const sources = events.map((event) => SourceSchema.parse({ kind: event.sourceKind, id: event.sourceId,
    revision: event.sourceRevision, rootId: event.sourceRootId, epoch: event.sourceEpoch,
    ...(event.sourceAnchor ? { sectionAnchor: event.sourceAnchor } : {}) }))
  return { review, actor, identity, userId, teamId, window, sources, binding,
    cohort: resolution.cohort, sourceRunId: events[0]!.runId }
}

/** A known canonical receipt can be recovered without resurrecting withdrawn source bytes. */
export const materialiseLearningReviewEvidence = async (
  prisma: PrismaClient,
  origin: Awaited<ReturnType<typeof loadLearningReviewOrigin>>,
  loadSource: typeof loadRememberSource = loadRememberSource,
) => {
  const evidence: LearningEvidence[] = []
  const ownedHumanMessageIds = new Set<string>()
  for (const source of origin.sources) {
    const content = await loadSource(prisma, source, origin.binding, origin.actor)
    if (!content) throw new RememberAuthorityError('source_withdrawn_or_unavailable')
    const id = `${source.kind}:${source.id}:${source.revision}`
    evidence.push({ id, kind: source.kind === 'message' ? 'message' : 'run',
      content: content.content, provenance: 'observed' })
    if (content.humanAuthorId === origin.userId && source.kind === 'message') ownedHumanMessageIds.add(id)
  }
  return { ...origin, evidence, ownedHumanMessageIds }
}
