import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { requestHash, SourceSchema, type MemorySource } from '@remember-ninja/learning'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveLearningCohort, type LearningCohortResolution } from './learning-cohort.js'
import { rememberActorIdentity, RememberAuthorityError, freezeRememberActor } from './remember-identity.js'

export const LEARNING_REVIEW_TOPIC = 'memory.learning.review'
export type LearningEvidenceCapture = {
  actorContext: AuthorizedActionContext
  agentId: string
  threadId: string
  eventKey: string
  kind: 'human_admission' | 'run_terminal' | 'correction' | 'outcome'
  sources: readonly MemorySource[]
  runId?: string | null
  taskId?: string | null
}

export type LearningReviewQueuePayload = { schemaVersion: 1; reviewId: string }

export const learningEvidenceManifest = (rows: readonly {
  id: string; sequence: bigint; kind: string; sourceKind: string; sourceId: string; sourceRevision: string;
  sourceRootId: string; sourceEpoch: number; sourceAnchor: string | null; actorContext: unknown;
}[]): string => requestHash(rows.map((row) => ({
  id: row.id, sequence: Number(row.sequence), kind: row.kind, sourceKind: row.sourceKind,
  sourceId: row.sourceId, sourceRevision: row.sourceRevision, sourceRootId: row.sourceRootId,
  sourceEpoch: row.sourceEpoch, sourceAnchor: row.sourceAnchor, actorContext: row.actorContext,
})))

/** Called inside the source writer's transaction: event, cursor and queue intent commit together. */
export const appendLearningEvidence = async (
  tx: Prisma.TransactionClient,
  input: LearningEvidenceCapture,
  resolution?: LearningCohortResolution,
): Promise<{ reviewId: string | null; mode: LearningCohortResolution['mode'] }> => {
  // A first configuration insert is a cutover too. Serialize it with capture,
  // so reader/writer mode cannot change between source admission and commit.
  await tx.$executeRaw(Prisma.sql`LOCK TABLE learning_cohorts IN SHARE MODE`)
  const selected = resolution ?? await resolveLearningCohort(tx, input)
  if (selected.mode !== 'remember') return { reviewId: null, mode: selected.mode }
  if (!selected.cohort || !selected.configurationId || !selected.policyVersion) {
    throw new RememberAuthorityError(selected.unavailableReason ?? 'cohort_unavailable')
  }
  const { actor, userId } = rememberActorIdentity(input.actorContext)
  const configuration = await tx.learningCohort.findUniqueOrThrow({ where: { id: selected.configurationId } })
  if (configuration.organizationId !== actor.tenant.organizationId || configuration.agentId !== input.agentId
    || configuration.mode !== 'remember' || configuration.policyVersion !== selected.policyVersion
    || configuration.teamId !== (actor.actionContext.teamId ?? actor.tenant.teamId)
    || (configuration.scope === 'personal' && configuration.userId !== userId)) {
    throw new RememberAuthorityError('cohort_changed')
  }
  if (input.sources.length === 0 || input.sources.length > 100) throw new Error('learning_source_bound_exceeded')
  const sources = input.sources.map((source) => SourceSchema.parse(source))
  // Prisma's empty-update upsert can race as a read/create. The native conflict
  // path waits for the winner, then locks the one canonical append cursor.
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO learning_evidence_streams (id, organization_id, user_id, agent_id, thread_id, cohort_id)
    VALUES (${randomUUID()}::uuid, ${actor.tenant.organizationId}::uuid, ${userId}::uuid,
      ${input.agentId}::uuid, ${input.threadId}::uuid, ${selected.configurationId}::uuid)
    ON CONFLICT (cohort_id, user_id, thread_id) DO NOTHING
  `)
  const [stream] = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM learning_evidence_streams
    WHERE cohort_id = ${selected.configurationId}::uuid AND user_id = ${userId}::uuid
      AND thread_id = ${input.threadId}::uuid FOR UPDATE
  `)
  if (!stream) throw new Error('learning_stream_unavailable')
  const eventKey = `${selected.configurationId}:${input.eventKey}`
  const existing = await tx.learningEvidenceEvent.findFirst({
    where: { streamId: stream.id, eventKey: `${eventKey}:0` }, select: { id: true },
  })
  if (existing) return { reviewId: null, mode: selected.mode }
  const current = await tx.learningEvidenceStream.findUniqueOrThrow({ where: { id: stream.id } })
  const after = current.nextSequence
  const references = sources.map((source, index) => ({
    id: randomUUID(), streamId: stream.id, sequence: after + BigInt(index + 1),
    eventKey: `${eventKey}:${index}`, kind: input.kind, sourceKind: source.kind,
    sourceId: source.id, sourceRevision: source.revision,
    sourceRootId: source.rootId, sourceEpoch: source.epoch, sourceAnchor: source.sectionAnchor ?? null,
    actorContext: freezeRememberActor({ ...actor, actionContext: { ...actor.actionContext,
      agentId: input.agentId, threadId: input.threadId, effectiveUserId: userId } }) as Prisma.InputJsonObject,
    runId: input.runId ?? null, taskId: input.taskId ?? null,
  }))
  const through = after + BigInt(references.length)
  if (through > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('learning_sequence_bound_exceeded')
  await tx.learningEvidenceEvent.createMany({ data: references })
  await tx.learningEvidenceStream.update({ where: { id: stream.id }, data: { nextSequence: through } })
  const manifestHash = learningEvidenceManifest(references)
  const review = await tx.learningReview.create({ data: {
    streamId: stream.id, afterSequence: after, throughSequence: through,
    manifestHash, policyVersion: selected.policyVersion,
  } })
  const payload: LearningReviewQueuePayload = { schemaVersion: 1, reviewId: review.id }
  await enqueueQueueJob(tx, { topic: LEARNING_REVIEW_TOPIC, payload,
    idempotencyKey: `learning-review:${selected.configurationId}:${stream.id}:${after}:${through}:${selected.policyVersion}` })
  return { reviewId: review.id, mode: selected.mode }
}

export const captureLearningEvidence = async (
  prisma: PrismaClient,
  input: LearningEvidenceCapture,
): Promise<{ reviewId: string | null; mode: LearningCohortResolution['mode'] }> =>
  prisma.$transaction((tx) => appendLearningEvidence(tx, input))
