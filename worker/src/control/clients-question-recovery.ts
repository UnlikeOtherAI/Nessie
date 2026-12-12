import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, withActionContext } from '@nessie/schemas'
import { CommsQuestionError, lockCommsConversation, prepareCommsQuestionReplyAuthority, CommsSourceAuthorityError, type CommsSourceAuthorityDeps } from '@nessie/team-admin'
import { isJsonRecord, PreparedUoaReadExpired } from '@nessie/runtime'
import { isThreadRunSlotBusy } from '../run/thread-serialization.js'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { captureClientsReplyBillingOrigin } from './clients-reply-billing.js'
import { findEmptyQuestionFailure, QUESTION_RECOVERY_MANIFEST_FAILURE } from './clients-question-recovery-proof.js'

/** Preserve the failed record and mint one newly authorized, empty-context wake under a durable question binding. */
export const recoverClientsQuestionAnswer = async (
  prisma: PrismaClient, questionId: string, authorityDeps: CommsSourceAuthorityDeps = {},
): Promise<string | null> => {
  const question = await prisma.commsQuestion.findFirst({ where: { id: questionId,
    answeredAt: { not: null }, answerKickoffMessageId: { not: null } },
  include: { conversation: { select: { organizationId: true, agentThreadId: true } } } })
  const kickoff = question?.answerKickoffMessageId
  const threadId = question?.conversation.agentThreadId
  if (!question || !kickoff || !threadId) return null
  const emptyFailure = { agentId: question.agentId, kickoff, threadId }
  const failed = await findEmptyQuestionFailure(prisma, emptyFailure)
  if (!failed) return null
  const recoveryId = question.answerRecoveryRunId
  if (recoveryId && !await findEmptyQuestionFailure(prisma, { ...emptyFailure,
    runId: recoveryId, originalRunId: failed.id })) return null
  const organizationId = question.conversation.organizationId
  // Online manager, monitor and answerer proofs are obtained BEFORE any Clients/card/slot lock.
  const authority = await prepareCommsQuestionReplyAuthority(prisma, { organizationId,
    agentId: question.agentId, runId: recoveryId ?? failed.id, purpose: CLIENTS_REPLY_PURPOSE,
    conversationId: question.conversationId, receipt: { c: question.conversationId,
      s: question.streamId, m: question.inboundMessageId,
      r: question.conversationRevision + 1, f: question.sendFenceRevision + 1 } }, authorityDeps)
  if (!authority) return null
  return prisma.$transaction(async tx => {
    await lockCommsConversation(tx, question.conversationId)
    await tx.$queryRaw`SELECT id FROM comms_questions WHERE id = ${question.id}::uuid FOR UPDATE`
    const [current, original] = await Promise.all([
      tx.commsQuestion.findFirst({ where: { id: question.id, answerRecoveryRunId: recoveryId,
        answerKickoffMessageId: kickoff, answerNoteId: question.answerNoteId } }),
      findEmptyQuestionFailure(tx, { ...emptyFailure, runId: failed.id }),
    ])
    if (recoveryId && !await findEmptyQuestionFailure(tx, { ...emptyFailure,
      runId: recoveryId, originalRunId: failed.id })) return null
    const owed = await tx.commsMessage.findFirst({ where: { id: question.inboundMessageId,
      conversationId: question.conversationId, repliedAt: null, noReplyNeededAt: null }, select: { id: true } })
    const receipt = await tx.commsConversation.findFirst({ where: { id: question.conversationId,
      revision: question.conversationRevision + 1 }, select: { id: true } })
    if (!current || !original || !owed || !receipt || !await authority(tx)) return null
    if (await isThreadRunSlotBusy(tx, { agentId: question.agentId, threadId })) return null
    const role = await tx.commsEndpointAgentAccess.findUniqueOrThrow({ where: {
      endpointId_agentId: { endpointId: question.endpointId, agentId: question.agentId } },
    select: { id: true, grantedByUserId: true, endpoint: { select: { teamId: true } } } })
    const room = await tx.thread.findUniqueOrThrow({ where: { id: threadId }, select: {
      channelId: true, channel: { select: { projectId: true, teamId: true } } } })
    const billingOrigin = await captureClientsReplyBillingOrigin(tx, { organizationId,
      teamId: role.endpoint.teamId, grantorUserId: role.grantedByUserId })
    if (!billingOrigin) return null
    const actorContext = withActionContext(buildAgentActorContext({ agentId: question.agentId,
      channelId: room.channelId, threadId, organizationId, projectId: room.channel.projectId,
      teamId: room.channel.teamId, source: CLIENTS_REPLY_PURPOSE }), { billingOrigin })
    const [root] = await tx.$queryRaw<Array<{ deliveryId: string }>>`
      SELECT r.trigger_delivery_id AS "deliveryId" FROM runs r
      JOIN independent_run_admission_receipts proof ON proof.run_id = r.id AND proof.verified
      WHERE r.id = ${failed.id}::uuid AND launch_run_contributors_current(r.id)
    `
    const delivery = root?.deliveryId ? await tx.agentTriggerDelivery.findFirst({ where: {
      id: root.deliveryId, source: CLIENTS_REPLY_PURPOSE, status: 'delivered', dedupeKey: `answer:${questionId}`,
      trigger: { managedSourceKey: `clients.reply:${role.id}`, enabled: true, status: 'active' },
    }, select: { payload: true } }) : null
    if (!isJsonRecord(delivery?.payload) || delivery.payload.questionId !== questionId
      || delivery.payload.actorId !== role.grantedByUserId || delivery.payload.organizationId !== organizationId
      || delivery.payload.teamId !== role.endpoint.teamId
      || delivery.payload.uoaSubject !== (billingOrigin.uoaIdentity?.subject ?? null)) return null
    const started = await startAgentRun(tx, { restartOfRunId: failed.id, actorContext, agentId: question.agentId,
      channelId: room.channelId, messageId: kickoff, organizationId, threadId,
      purpose: 'Customer reply from the intentionally shared answer' })
    await tx.commsQuestion.update({ where: { id: question.id }, data: { answerRecoveryRunId: started.runId } })
    return started.runId
  })
}

/** Existing Clients maintenance only: select the exact known issuer-denied failure, never arbitrary failed work. */
export const recoverClientsQuestionAnswers = async (prisma: PrismaClient, afterId: string | null = null,
  onRecovered?: (runId: string) => Promise<void>, authorityDeps: CommsSourceAuthorityDeps = {},
): Promise<string | null> => {
  const candidates = await prisma.$queryRaw<{ id: string }[]>`
    SELECT q.id FROM comms_questions q
    JOIN LATERAL (SELECT r.id, r.status FROM runs r
      WHERE r.trigger_message_id = q.answer_kickoff_message_id AND r.agent_id = q.agent_id
      AND r.continuation_of_run_id IS NULL ORDER BY r.created_at, r.id LIMIT 1) original ON true
    WHERE q.answered_at IS NOT NULL AND original.status = 'failed'
    AND (q.answer_recovery_run_id IS NULL OR EXISTS (SELECT 1 FROM runs recovery
      JOIN tasks recovery_task ON recovery_task.run_id = recovery.id
      JOIN task_events recovery_event ON recovery_event.task_id = recovery_task.id
      WHERE recovery.id = q.answer_recovery_run_id AND recovery.status = 'failed'
      AND recovery.restart_of_run_id = original.id AND recovery_event.event_type = 'run.failed'
      AND recovery_event.payload->>'message' = ${QUESTION_RECOVERY_MANIFEST_FAILURE}))
    AND (${afterId}::uuid IS NULL OR q.id > ${afterId}::uuid)
    AND EXISTS (SELECT 1 FROM tasks t JOIN task_events e ON e.task_id = t.id
      WHERE t.run_id = original.id AND e.event_type = 'run.failed'
      AND e.payload->>'message' = 'UOA_AUTHORIZATION_DENIED')
    ORDER BY q.id LIMIT 20`
  for (const row of candidates) {
    try {
      const recovered = await recoverClientsQuestionAnswer(prisma, row.id, authorityDeps)
      if (recovered) await onRecovered?.(recovered)
    } catch (error) {
      // Retain the exact failed item when fresh authority is denied/unavailable; do not invent authority.
      if (!(error instanceof CommsSourceAuthorityError || error instanceof PreparedUoaReadExpired)
        && !(error instanceof CommsQuestionError)
        && !(error instanceof Error
        && ['UOA_AUTHORIZATION_DENIED', 'UOA_AUTHORIZATION_UNAVAILABLE'].includes(error.message))) throw error
    }
  }
  return candidates.at(-1)?.id ?? null
}
