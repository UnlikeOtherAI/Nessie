import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, withActionContext } from '@nessie/schemas'
import { CommsQuestionError, lockCommsConversation, prepareCommsQuestionReplyAuthority } from '@nessie/team-admin'
import { PreparedUoaReadExpired, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isThreadRunSlotBusy } from '../run/thread-serialization.js'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { captureClientsReplyBillingOrigin } from './clients-reply-billing.js'

/** A failed pre-inference issuer check has no provider effects to replay. Everything else stays terminal. */
const failedBeforeInference = (kickoff: string, agentId: string) => ({
  agentId, triggerMessageId: kickoff, continuationOfRunId: null, restartOfRunId: null,
  status: 'failed' as const, cancelRequestedAt: null, checkpoint: null,
  invocations: { none: {} }, toolCalls: { none: {} }, toolEffects: { none: {} }, thinkingChunks: { none: {} },
  tasks: { some: { events: { some: { eventType: 'run.failed',
    payload: { path: ['message'], equals: 'UOA_AUTHORIZATION_DENIED' } } } } },
})

/** Preserve the failed record and mint one newly authorized, empty-context wake under a durable question binding. */
export const recoverClientsQuestionAnswer = async (
  prisma: PrismaClient, questionId: string, authorityDeps: ResolveLiveEntitlementsDeps = {},
): Promise<string | null> => {
  const question = await prisma.commsQuestion.findFirst({ where: { id: questionId,
    answerRecoveryRunId: null, answeredAt: { not: null }, answerKickoffMessageId: { not: null } },
  include: { conversation: { select: { organizationId: true, agentThreadId: true } } } })
  const kickoff = question?.answerKickoffMessageId
  const threadId = question?.conversation.agentThreadId
  if (!question || !kickoff || !threadId) return null
  const failed = await prisma.run.findFirst({ where: failedBeforeInference(kickoff, question.agentId),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
  if (!failed) return null
  const organizationId = question.conversation.organizationId
  // Online manager, monitor and answerer proofs are obtained BEFORE any Clients/card/slot lock.
  const authority = await prepareCommsQuestionReplyAuthority(prisma, { organizationId,
    agentId: question.agentId, runId: failed.id, purpose: CLIENTS_REPLY_PURPOSE,
    conversationId: question.conversationId, receipt: { c: question.conversationId,
      s: question.streamId, m: question.inboundMessageId,
      r: question.conversationRevision + 1, f: question.sendFenceRevision + 1 } }, authorityDeps)
  if (!authority) return null
  return prisma.$transaction(async tx => {
    await lockCommsConversation(tx, question.conversationId)
    await tx.$queryRaw`SELECT id FROM comms_questions WHERE id = ${question.id}::uuid FOR UPDATE`
    const [current, original] = await Promise.all([
      tx.commsQuestion.findFirst({ where: { id: question.id, answerRecoveryRunId: null,
        answerKickoffMessageId: kickoff, answerNoteId: question.answerNoteId } }),
      tx.run.findFirst({ where: { id: failed.id, ...failedBeforeInference(kickoff, question.agentId) },
        select: { id: true } }),
    ])
    const owed = await tx.commsMessage.findFirst({ where: { id: question.inboundMessageId,
      conversationId: question.conversationId, repliedAt: null, noReplyNeededAt: null }, select: { id: true } })
    const receipt = await tx.commsConversation.findFirst({ where: { id: question.conversationId,
      revision: question.conversationRevision + 1 }, select: { id: true } })
    if (!current || !original || !owed || !receipt || !await authority(tx)) return null
    if (await isThreadRunSlotBusy(tx, { agentId: question.agentId, threadId })) return null
    const role = await tx.commsEndpointAgentAccess.findUniqueOrThrow({ where: {
      endpointId_agentId: { endpointId: question.endpointId, agentId: question.agentId } },
    select: { grantedByUserId: true, endpoint: { select: { teamId: true } } } })
    const room = await tx.thread.findUniqueOrThrow({ where: { id: threadId }, select: {
      channelId: true, channel: { select: { projectId: true, teamId: true } } } })
    const billingOrigin = await captureClientsReplyBillingOrigin(tx, { organizationId,
      teamId: role.endpoint.teamId, grantorUserId: role.grantedByUserId })
    if (!billingOrigin) return null
    const actorContext = withActionContext(buildAgentActorContext({ agentId: question.agentId,
      channelId: room.channelId, threadId, organizationId, projectId: room.channel.projectId,
      teamId: room.channel.teamId, source: CLIENTS_REPLY_PURPOSE }), { billingOrigin })
    const started = await startAgentRun(tx, { actorContext, agentId: question.agentId,
      channelId: room.channelId, messageId: kickoff, organizationId, threadId,
      purpose: 'Customer reply from the intentionally shared answer' })
    await tx.run.update({ where: { id: started.runId }, data: { restartOfRunId: failed.id } })
    await tx.commsQuestion.update({ where: { id: question.id }, data: { answerRecoveryRunId: started.runId } })
    return started.runId
  })
}

/** Existing Clients maintenance only: select the exact known issuer-denied failure, never arbitrary failed work. */
export const recoverClientsQuestionAnswers = async (prisma: PrismaClient, afterId: string | null = null,
  onRecovered?: (runId: string) => Promise<void>,
): Promise<string | null> => {
  const candidates = await prisma.$queryRaw<{ id: string }[]>`
    SELECT q.id FROM comms_questions q
    JOIN LATERAL (SELECT r.id, r.status FROM runs r
      WHERE r.trigger_message_id = q.answer_kickoff_message_id AND r.agent_id = q.agent_id
      AND r.continuation_of_run_id IS NULL ORDER BY r.created_at, r.id LIMIT 1) original ON true
    WHERE q.answer_recovery_run_id IS NULL AND q.answered_at IS NOT NULL AND original.status = 'failed'
    AND (${afterId}::uuid IS NULL OR q.id > ${afterId}::uuid)
    AND EXISTS (SELECT 1 FROM tasks t JOIN task_events e ON e.task_id = t.id
      WHERE t.run_id = original.id AND e.event_type = 'run.failed'
      AND e.payload->>'message' = 'UOA_AUTHORIZATION_DENIED')
    ORDER BY q.id LIMIT 20`
  for (const row of candidates) {
    try {
      const recovered = await recoverClientsQuestionAnswer(prisma, row.id)
      if (recovered) await onRecovered?.(recovered)
    } catch (error) {
      // Retain the exact failed item when fresh authority is denied/unavailable; do not invent authority.
      if (!(error instanceof PreparedUoaReadExpired) && !(error instanceof CommsQuestionError)
        && !(error instanceof Error
        && ['UOA_AUTHORIZATION_DENIED', 'UOA_AUTHORIZATION_UNAVAILABLE'].includes(error.message))) throw error
    }
  }
  return candidates.at(-1)?.id ?? null
}
