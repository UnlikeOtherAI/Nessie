import { Prisma, type PrismaClient } from '@prisma/client'
import { distilLearning, selectLearningContext, type LearningDocument,
  type LearningInference } from '@deep/agent'
import {
  createRememberLearningClient, RememberAuthorityError,
  type RememberClientDependencies,
} from '@nessie/memory'
import { completeLedgerAttribution, type DecisionModelClient, type LedgerIdentityService } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunIdSchema, parseAgentId } from '@nessie/schemas'
import { requestHash, RememberLearningError, type LearningReceipt, type MemoryRevision } from '@remember-ninja/learning'
import { loadLearningReviewOrigin, materialiseLearningReviewEvidence } from './learning-review-context.js'
import { createMemoryUtilityInference } from './memory-inference.js'
import { markExplicitLearningInstructions } from './learning-instruction-judge.js'
import { admitLearningProposal } from './learning-proposal.js'
import { LEARNING_PROCEDURE_INSTRUCTIONS, verifyLearningRoleAndSupport,
  judgeLearningProcedureCompleteness } from './learning-procedure.js'
import { selectLearningDescriptors } from './learning-descriptor-selection.js'

type ReviewDependencies = {
  prisma: PrismaClient
  ledgerIdentity?: LedgerIdentityService | null
  decisionClient?: DecisionModelClient
  infer?: LearningInference
  clientFactory?: typeof createRememberLearningClient
  brokerOverrides?: Partial<RememberClientDependencies>
  sourceOverrides?: Parameters<typeof loadLearningReviewOrigin>[2]
}

const commitReceipt = async (prisma: PrismaClient, input: {
  reviewId: string; epoch: number; receipt: LearningReceipt; manifestHash: string;
}) => prisma.$transaction(async (tx) => {
  const [locked] = await tx.$queryRaw<Array<{ attempt: number }>>(Prisma.sql`
    SELECT attempt FROM learning_reviews WHERE id = ${input.reviewId}::uuid FOR UPDATE
  `)
  if (!locked || locked.attempt !== input.epoch) throw new RememberAuthorityError('review_fenced_out')
  const review = await tx.learningReview.findUniqueOrThrow({ where: { id: input.reviewId } })
  if (input.receipt.reviewId !== input.reviewId || input.receipt.epoch > input.epoch
    || input.receipt.window.manifestHash !== input.manifestHash
    || input.receipt.window.streamId !== review.streamId
    || input.receipt.window.afterSequence !== Number(review.afterSequence)
    || input.receipt.window.throughSequence !== Number(review.throughSequence)
    || input.receipt.window.policyVersion !== review.policyVersion
    || input.receipt.idempotencyKey !== requestHash({ reviewId: review.id, window: input.receipt.window })) {
    throw new RememberAuthorityError('review_receipt_mismatch')
  }
  await tx.learningReview.update({ where: { id: review.id }, data: {
    status: input.receipt.disposition, receiptId: input.receipt.idempotencyKey, failureCode: null,
  } })
  // Receipts may arrive out of order. Remember attests the contiguous boundary;
  // queue acknowledgement and inference completion never advance this cursor.
  await tx.$executeRaw(Prisma.sql`
    UPDATE learning_evidence_streams SET reviewed_through = GREATEST(reviewed_through, ${input.receipt.contiguousThrough})
    WHERE id = ${review.streamId}::uuid AND next_sequence >= ${input.receipt.contiguousThrough}
  `)
})

export const executeLearningReview = async (
  deps: ReviewDependencies,
  payload: unknown,
  queueAttempt = 0,
): Promise<void> => {
  if (!payload || typeof payload !== 'object' || !('schemaVersion' in payload) || payload.schemaVersion !== 1
    || !('reviewId' in payload) || !RunIdSchema.safeParse(payload.reviewId).success) {
    throw new Error('learning_review_payload_invalid')
  }
  const reviewId = RunIdSchema.parse(payload.reviewId)
  const epoch = Math.max(1, queueAttempt)
  const claimed = await deps.prisma.learningReview.updateMany({
    where: { id: reviewId, attempt: { lt: epoch }, status: { notIn: ['committed', 'no_change', 'sealed_without_learning'] } },
    data: { attempt: epoch, status: 'reviewing',
      workerBuild: process.env['NESSIE_BUILD_SHA'] ?? process.env['GIT_SHA'] ?? 'unknown' },
  })
  if (claimed.count !== 1) return
  try {
    const origin = await loadLearningReviewOrigin(deps.prisma, reviewId, deps.sourceOverrides)
    const { actor, userId, teamId, cohort, review, window, sources } = origin
    const attribution = completeLedgerAttribution({ actorType: 'system', actorId: userId,
      organizationId: actor.tenant.organizationId, userId, teamId, agentId: null, runId: null, agentKind: 'system',
      requestId: `learning-review:${reviewId}`, systemComponent: 'memory-consolidation',
      threadId: review.stream.threadId, channelId: actor.actionContext.channelId,
      projectId: actor.tenant.projectId, uoaIdentity: origin.identity, toolCallId: `${reviewId}:distil` })
    const inferenceActor = AuthorizedActionContextSchema.parse({ ...actor,
      actor: { actorType: 'agent', actorId: attribution.agentId },
      actionContext: { ...actor.actionContext, agentId: parseAgentId(attribution.agentId),
        requestId: attribution.requestId, effectiveUserId: userId } })
    const infer = deps.infer ?? createMemoryUtilityInference(deps, { attribution, actorContext: inferenceActor })
    const factory = deps.clientFactory ?? createRememberLearningClient
    const requestContext = { actorContext: actor, agentId: review.stream.agentId,
      runId: origin.sourceRunId,
      destinationId: `knowledge:${review.stream.agentId}` }
    // The source run, when present, is attribution; a human correction review
    // has no browser run. Never substitute the system inference run here.
    const client = factory({ prisma: deps.prisma, ...deps.brokerOverrides }, requestContext)
    const acknowledged = await client.call('receipt', { idempotencyKey: requestHash({ reviewId, window }), cohort })
    if (acknowledged) {
      await commitReceipt(deps.prisma, { reviewId, epoch, receipt: acknowledged, manifestHash: review.manifestHash })
      return
    }
    await client.call('fence', { reviewId, cohort, window, epoch, expiresAt: Math.floor(Date.now() / 1000) + 300 })
    const context = await materialiseLearningReviewEvidence(deps.prisma, origin, deps.sourceOverrides?.loadSource)
    const selected = selectLearningContext({ evidence: context.evidence, documents: [], maxInputTokens: 12_000 })
    if (selected.omittedEvidenceIds.length) throw new RememberAuthorityError('evidence_budget_exceeded')
    const evidence = await markExplicitLearningInstructions([...selected.evidence], {
      ownedHumanMessageIds: context.ownedHumanMessageIds, decisionClient: deps.decisionClient, attribution, infer,
    })
    const query = evidence.map((item) => item.content).join('\n').slice(0, 2000)
    const discovered = await client.call('discover', { query,
      limit: 10, mode: 'inspection', scope: cohort.scope })
    const documents: LearningDocument[] = []
    const revisionByDocumentVersion = new Map<string, MemoryRevision>()
    const documentSources = []
    const relevant = await selectLearningDescriptors({ query,
      descriptors: discovered.descriptors.filter(item => requestHash(item.cohort) === requestHash(cohort)),
      attribution, decisionClient: deps.decisionClient, infer })
    for (const descriptor of relevant) {
      if (requestHash(descriptor.cohort) !== requestHash(cohort)
        || sources.length + documentSources.length >= 100) continue
      const materialised = await client.call('materialise', {
        revisionId: descriptor.revisionId, mode: 'inspection', maxTokens: 4_000,
      })
      if (materialised.status !== 'materialised') continue
      const revision = materialised.revision
      const version = documents.length + 1
      documents.push({ id: revision.recordId, version, role: revision.role, markdown: revision.markdown })
      revisionByDocumentVersion.set(`${revision.recordId}:${version}`, revision)
      documentSources.push({ kind: 'memory_revision' as const, id: revision.revisionId,
        revision: revision.canonicalHash, rootId: revision.revisionId, epoch: 0 })
    }
    const distilled = await distilLearning({ evidence, documents,
      infer: request => infer({ ...request, messages: [
        { role: 'system', content: LEARNING_PROCEDURE_INSTRUCTIONS }, ...request.messages,
      ] }),
      maxInputTokens: 16_000, maxOutputTokens: 4_000 })
    if (distilled.context.omittedEvidenceIds.length) throw new RememberAuthorityError('evidence_budget_exceeded')
    const verification = await verifyLearningRoleAndSupport({ proposal: distilled.proposal, context: distilled.context,
      infer, maxInputTokens: 20_000, maxOutputTokens: 2_000 })
    const sourceByEvidenceId = new Map(context.evidence.map((item, index) => [item.id, sources[index]!]))
    const admission = admitLearningProposal({ distilled, verification, cohort,
      sourceByEvidenceId, revisionByDocumentVersion, newRecordId: reviewId,
      procedureComplete: distilled.proposal.transition !== 'no-change' && distilled.proposal.role === 'procedure'
        ? await judgeLearningProcedureCompleteness(distilled.proposal.markdown, infer) : false })
    const writer = factory({ prisma: deps.prisma, ...deps.brokerOverrides }, {
      ...requestContext, ...(admission.authority ? { admission: admission.authority } : {}),
    })
    const receipt = await writer.call('admit', {
      reviewId, cohort, window, epoch,
      idempotencyKey: requestHash({ reviewId, window }), proposal: admission.proposal,
      sources: [...sources, ...documentSources].map((source) => ({ source, relation: 'derived_from' })),
    })
    await commitReceipt(deps.prisma, { reviewId, epoch, receipt, manifestHash: review.manifestHash })
  } catch (error) {
    const code = error instanceof RememberAuthorityError || error instanceof RememberLearningError
      ? error.code : 'learning_review_failed'
    const authorityBlocked = error instanceof RememberAuthorityError || ['learning_processor_consent_required',
      'learning_ranker_setup_required'].includes(code)
    await deps.prisma.learningReview.updateMany({ where: { id: reviewId, attempt: epoch, status: 'reviewing' },
      data: { status: authorityBlocked ? 'blocked_authority' : 'retryable_failure', failureCode: code } })
    throw error
  }
}
