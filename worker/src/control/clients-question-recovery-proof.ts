import { Prisma, type PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, type RunExecuteJobPayload } from '@nessie/schemas'
import { prepareCommsQuestionReplyAuthority, resolveRunTriggerDelivery, type CommsSourceAuthorityDeps } from '@nessie/team-admin'

export const QUESTION_RECOVERY_MANIFEST_FAILURE = 'Required parent assignment manifest is unavailable'

/** No admitted context, physical invocation or observable work can be discarded by a fresh answer wake. */
export const emptyQuestionRunWhere = (agentId: string, kickoff: string): Prisma.RunWhereInput => ({
  agentId, triggerMessageId: kickoff, continuationOfRunId: null, cancelRequestedAt: null,
  goalOwnerKind: null, goalOwnerId: null, delegationInvocationId: null, delegationRootRunId: null,
  contextViewRevision: 0, contextView: { equals: Prisma.DbNull }, workerContexts: { none: {} },
  checkpoint: null, invocations: { none: {} }, toolCalls: { none: {} },
  toolEffects: { none: {} }, thinkingChunks: { none: {} },
})

export const failedQuestionRunWhere = (agentId: string, kickoff: string,
  originalRunId?: string): Prisma.RunWhereInput => ({
  ...emptyQuestionRunWhere(agentId, kickoff), status: 'failed', restartOfRunId: originalRunId ?? null,
  tasks: { some: { events: { some: { eventType: 'run.failed', payload: { path: ['message'],
    equals: originalRunId ? QUESTION_RECOVERY_MANIFEST_FAILURE : 'UOA_AUTHORIZATION_DENIED' } } } } },
})

export const findEmptyQuestionFailure = async (prisma: Pick<PrismaClient, 'run' | 'localInferenceAttempt'>,
  input: { runId?: string; agentId: string; kickoff: string; threadId: string; originalRunId?: string }) => {
  const run = await prisma.run.findFirst({ where: { id: input.runId, threadId: input.threadId,
    ...failedQuestionRunWhere(input.agentId, input.kickoff, input.originalRunId) },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
  return run && !await prisma.localInferenceAttempt.count({ where: { runId: run.id } }) ? run : null
}

/** A server-owned Clients recovery starts from the released answer, not a nonexistent parent transcript. */
export const admitsFreshQuestionRecoveryContext = async (prisma: PrismaClient,
  payload: RunExecuteJobPayload, input: { runId: string; agentId: string; threadId: string;
    organizationId: string; parentRunId: string }, deps: CommsSourceAuthorityDeps = {}): Promise<boolean> => {
  if (payload.actorContext?.actionContext.purpose !== CLIENTS_REPLY_PURPOSE || payload.interactive === true
    || payload.actorContext.actor.actorType !== 'agent' || payload.actorContext.actor.actorId !== input.agentId
    || payload.actorContext.actionContext.effectiveUserId || payload.runId !== input.runId
    || payload.agentId !== input.agentId || payload.threadId !== input.threadId || !payload.messageId) return false
  const question = await prisma.commsQuestion.findFirst({ where: {
    answerRecoveryRunId: input.runId, answerKickoffMessageId: payload.messageId, agentId: input.agentId,
    answeredAt: { not: null }, answerNoteId: { not: null },
    conversation: { organizationId: input.organizationId, agentThreadId: input.threadId },
  } })
  if (!question) return false
  const run = await prisma.run.findFirst({ where: { id: input.runId,
    ...emptyQuestionRunWhere(input.agentId, payload.messageId), threadId: input.threadId,
    status: { in: ['pending', 'running'] }, restartOfRunId: input.parentRunId }, select: { restartOfRunId: true } })
  if (!run?.restartOfRunId || await prisma.localInferenceAttempt.count({ where: { runId: input.runId } })
    || !await findEmptyQuestionFailure(prisma, { ...input, kickoff: payload.messageId, runId: run.restartOfRunId })) {
    return false
  }
  // Obtain online proofs outside a transaction; consume exactly those proofs against current receipt/role state.
  const authority = await prepareCommsQuestionReplyAuthority(prisma, {
    ...input, purpose: CLIENTS_REPLY_PURPOSE, conversationId: question.conversationId,
    receipt: { c: question.conversationId, s: question.streamId, m: question.inboundMessageId,
      r: question.conversationRevision + 1, f: question.sendFenceRevision + 1 },
  }, deps)
  return authority ? prisma.$transaction(tx => authority(tx)) : false
}

/** The retry reads its original occurrence through the currently bound question. */
export const resolveClientsAnswerRecoveryDelivery = async (prisma: PrismaClient,
  input: { runId: string; agentId: string; threadId: string; organizationId: string }) => {
  const run = await prisma.run.findFirst({ where: { id: input.runId, agentId: input.agentId,
    threadId: input.threadId, triggerId: null, triggerDeliveryId: null,
    continuationOfRunId: null }, select: { restartOfRunId: true, triggerMessageId: true } })
  if (!run?.restartOfRunId || !run.triggerMessageId) return null
  const question = await prisma.commsQuestion.findFirst({ where: { answerRecoveryRunId: input.runId,
    answerKickoffMessageId: run.triggerMessageId, agentId: input.agentId, answeredAt: { not: null },
    conversation: { organizationId: input.organizationId, agentThreadId: input.threadId },
  }, select: { id: true } })
  if (!question) return null
  return resolveRunTriggerDelivery(prisma, { ...input, runId: run.restartOfRunId })
}