import type { Prisma, PrismaClient } from '@prisma/client'
import { PreparedUoaReadExpired, prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { prepareCommsMailboxAgentAuthority } from './comms-mailbox-agent-authority.js'
import { assertCommsQuestionAuthority, CommsQuestionError } from './comms-question-answer.js'

export type CommsQuestionReplyReceipt = {
  c: string; s: string; m: string; r: number; f: number; e?: readonly string[]
}

/** A human answer releases one fresh server-created customer wake, never an ordinary or resumed run. */
export const prepareCommsQuestionReplyAuthority = async (
  prisma: PrismaClient,
  input: { organizationId: string; agentId: string; runId: string; purpose?: string | null
    conversationId?: string; receipt: CommsQuestionReplyReceipt },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<((tx: Prisma.TransactionClient) => Promise<boolean>) | null> => {
  const token = input.receipt
  if (input.purpose !== CLIENTS_REPLY_PURPOSE || input.conversationId !== token.c || token.e) return null
  const run = await prisma.run.findFirst({ where: { id: input.runId, agentId: input.agentId,
    continuationOfRunId: null }, select: { triggerMessageId: true } })
  if (!run?.triggerMessageId) return null
  const question = await prisma.commsQuestion.findFirst({ where: {
    answerKickoffMessageId: run.triggerMessageId, agentId: input.agentId, conversationId: token.c,
    streamId: token.s, inboundMessageId: token.m, answeredAt: { not: null }, answerNoteId: { not: null },
    conversationRevision: token.r - 1, sendFenceRevision: token.f - 1,
    conversation: { organizationId: input.organizationId },
  } })
  if (!question?.answerNoteId) return null
  const note = await prisma.commsMessage.findFirst({ where: { id: question.answerNoteId,
    conversationId: token.c, kind: 'note', authorUserId: { not: null } }, select: { authorUserId: true } })
  if (!note?.authorUserId) return null
  const principal = { organizationId: input.organizationId, userId: note.authorUserId, allowStoredIdentity: true }
  // The intentionally shared answer is rechecked on an unattended customer run:
  // use its canonical UOA issuer reference, never a missing interactive session or local profile authority.
  // Both remote reads happen before the caller takes transport/card locks.
  const [mailboxAuthority, answererAuthority] = await Promise.all([
    prepareCommsMailboxAgentAuthority(prisma, { endpointId: question.endpointId,
      agentId: input.agentId, sending: true }, deps),
    prepareUoaEntitlementRead(prisma, principal, deps),
  ])
  return async tx => {
    // Consume the fresh answerer and mailbox reads immediately after taking
    // the conversation/question locks, before the remaining recovery checks.
    let decision: Awaited<ReturnType<typeof resolveLiveEntitlementDecision>>
    try {
      decision = await resolveLiveEntitlementDecision(tx, principal,
        { ...deps, preparedUoaRead: answererAuthority })
    } catch (error) {
      if (error instanceof PreparedUoaReadExpired) {
        throw new CommsQuestionError('The answerer’s team authority must be refreshed. Try again.', 503)
      }
      throw error
    }
    if (decision.status === 'unavailable') {
      throw new CommsQuestionError('The answerer’s team authority is temporarily unavailable. Try again.', 503)
    }
    if (decision.status !== 'allowed') return false
    const role = await assertCommsQuestionAuthority(tx, { endpointId: question.endpointId,
      agentId: input.agentId, revision: question.questionRevision }, mailboxAuthority)

    const [current, boundRun] = await Promise.all([
      tx.commsQuestion.findFirst({ where: { id: question.id, answerKickoffMessageId: run.triggerMessageId,
        answerNoteId: question.answerNoteId, answeredAt: { not: null },
        conversationRevision: token.r - 1, sendFenceRevision: token.f - 1 } }),
      tx.run.findFirst({ where: { agentId: input.agentId,
        triggerMessageId: run.triggerMessageId, continuationOfRunId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
    ])
    if (!current || (current.answerRecoveryRunId ?? boundRun?.id) !== input.runId) return false
    if (current.answerRecoveryRunId) {
      const recovery = await tx.run.findFirst({ where: { id: current.answerRecoveryRunId,
        agentId: input.agentId, triggerMessageId: run.triggerMessageId,
        restartOfRunId: boundRun?.id, continuationOfRunId: null }, select: { id: true } })
      if (!recovery) return false
    }
    if (decision.entitlements.kind === 'uoa' && !decision.entitlements.teamIds.includes(role.endpoint.teamId)) return false
    if (decision.entitlements.kind === 'local') {
      const [member, teamMember] = await Promise.all([
        tx.organizationMember.findUnique({ where: { organizationId_userId: {
          organizationId: principal.organizationId, userId: principal.userId } },
          select: { deactivatedAt: true } }),
        tx.teamMember.findUnique({ where: {
          teamId_userId: { teamId: role.endpoint.teamId, userId: principal.userId },
        } }),
      ])
      if (!member || member.deactivatedAt || !teamMember) return false
    }
    const [channel, conversation, latest, source] = await Promise.all([
      tx.channel.findFirst({ where: { id: role.questionChannelId!,
        OR: [{ visibility: 'public' }, { members: { some: { userId: principal.userId } } }] }, select: { id: true } }),
      tx.commsConversation.findFirst({ where: { id: token.c, organizationId: input.organizationId,
        sendFenceRevision: token.f, assignedUserId: null, automationPausedAt: null }, select: { id: true } }),
      tx.commsMessage.findFirst({ where: { conversationId: token.c, kind: 'inbound',
        importedAt: null, noReplyNeededAt: null }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { id: true } }),
      tx.commsMessage.findFirst({ where: { id: token.m, conversationId: token.c, streamId: token.s,
        kind: 'inbound', importedAt: null, providerDeletedAt: null, noReplyNeededAt: null,
        stream: { endpointId: question.endpointId, customerAddress: question.customerAddress } },
      select: { id: true } }),
    ])
    return Boolean(channel && conversation && source && latest?.id === token.m)
  }
}
