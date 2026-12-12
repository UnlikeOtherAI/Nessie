import { readCommsQuestionAuthoritySource, commsQuestionAuthoritySource } from './comms-question-authority-source.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision, PreparedUoaReadExpired } from '@nessie/runtime'
import { COMMS_AGENT_WAKE_TOPIC, type AuthorizedActionContext } from '@nessie/schemas'
import { captureCommsSourceAuthority, type CommsSourceAuthorityDeps } from './comms-source-authority.js'
import { prepareCommsMailboxAgentAuthority } from './comms-mailbox-agent-authority.js'
import { listCommsQuestionChannels } from './comms-question-target.js'
import { lockCommsConversation } from './comms-automation-pause.js'
import { appendCommsConversationNote } from './comms-conversation-note.js'

export class CommsQuestionError extends Error {
  readonly code = 'CLIENTS_QUESTION_UNAVAILABLE'
  constructor(message: string, readonly httpStatus: 409 | 503 = 409) { super(message) }
}

const currentMailboxAuthority = async (
  tx: Prisma.TransactionClient, authorize: Awaited<ReturnType<typeof prepareCommsMailboxAgentAuthority>>,
) => {
  try {
    const result = await authorize(tx as PrismaClient)
    if (result === 'unavailable') throw new CommsQuestionError('Account authority is temporarily unavailable. Try again.', 503)
    return result
  } catch (error) {
    if (error instanceof PreparedUoaReadExpired) {
      throw new CommsQuestionError('Account authority must be refreshed. Try again.', 503)
    }
    throw error
  }
}

/** Saving a new role/target revokes old cards without letting them block the new authorized setup. */
export const hasOpenCommsQuestion = async (
  prisma: Prisma.TransactionClient,
  input: { conversationId: string; endpointId: string; agentId: string },
): Promise<boolean> => {
  const [role, conversation] = await Promise.all([
    prisma.commsEndpointAgentAccess.findUnique({ where: { endpointId_agentId: {
      endpointId: input.endpointId, agentId: input.agentId,
    } }, select: { questionRevision: true } }),
    prisma.commsConversation.findUnique({ where: { id: input.conversationId },
      select: { revision: true, sendFenceRevision: true } }),
  ])
  return Boolean(role && conversation && await prisma.commsQuestion.findFirst({ where: {
    conversationId: input.conversationId, agentId: input.agentId, endpointId: input.endpointId,
    questionRevision: role.questionRevision, answeredAt: null, card: { status: 'open' },
    conversationRevision: conversation.revision, sendFenceRevision: conversation.sendFenceRevision,
  }, select: { id: true } }))
}

/** Shared by post and share: no role, target, binding or manager snapshot grants authority. */
export const assertCommsQuestionAuthority = async (
  tx: Prisma.TransactionClient,
  input: { endpointId: string; agentId: string; channelId?: string; revision?: number },
  authorize: Awaited<ReturnType<typeof prepareCommsMailboxAgentAuthority>>,
) => {
  const role = await tx.commsEndpointAgentAccess.findUnique({
    where: { endpointId_agentId: { endpointId: input.endpointId, agentId: input.agentId } },
    include: { endpoint: { select: { organizationId: true, teamId: true, provider: true } } },
  })
  if (!role || role.endpoint.provider !== 'email' || role.mode === 'on_request' || !role.questionChannelId
    || input.channelId && input.channelId !== role.questionChannelId
    || input.revision !== undefined && input.revision !== role.questionRevision
    || await currentMailboxAuthority(tx, authorize) !== 'allowed') {
    throw new CommsQuestionError('The customer responder or its question channel is no longer authorized.')
  }
  const candidates = await listCommsQuestionChannels(tx, { organizationId: role.endpoint.organizationId,
    teamId: role.endpoint.teamId, agentId: role.agentId, userId: role.grantedByUserId })
  if (!candidates.some(row => row.id === role.questionChannelId)) {
    throw new CommsQuestionError('The responder is no longer bound to an available project question channel.')
  }
  return role
}

/** Prepare fresh human team authority before taking the existing Clients locks. */
export const prepareCommsQuestionAnswer = async (
  prisma: PrismaClient,
  input: { cardId: string; channelId: string; actor: AuthorizedActionContext },
  resolveAnswerer: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
  deps: CommsSourceAuthorityDeps = {},
) => {
  if (input.actor.actor.actorType !== 'user' || input.actor.actionContext.agentCredentialId
    || input.actor.actionContext.agentId) throw new CommsQuestionError('A colleague must share this answer themselves.')
  const principal = { organizationId: input.actor.tenant.organizationId, userId: input.actor.actor.actorId,
    uoaIdentity: input.actor.actionContext.uoaIdentity }
  const pending = await prisma.commsQuestion.findUnique({ where: { cardId: input.cardId },
    select: { endpointId: true, agentId: true, answerAuthorizationOrigin: true } })
  if (!pending) throw new CommsQuestionError('This customer question is no longer available.')
  const source = readCommsQuestionAuthoritySource(pending.answerAuthorizationOrigin)
  const [preparedUoaRead, mailboxAuthority] = await Promise.all([
    prepareUoaEntitlementRead(prisma, principal),
    prepareCommsMailboxAgentAuthority(prisma, { endpointId: pending.endpointId,
      agentId: pending.agentId, sending: true, expectedBinding: source.endpointAuthority }, deps),
  ])
  return async (tx: Prisma.TransactionClient, answer: string): Promise<void> => {
    const question = await tx.commsQuestion.findUnique({ where: { cardId: input.cardId } })
    if (!question || question.answeredAt) throw new CommsQuestionError('This customer question is no longer open.')
    const locked = await lockCommsConversation(tx, question.conversationId)
    if (locked?.endpointId !== question.endpointId) throw new CommsQuestionError('The customer conversation changed.')
    const role = await assertCommsQuestionAuthority(tx, { endpointId: question.endpointId, agentId: question.agentId,
      channelId: input.channelId, revision: question.questionRevision }, mailboxAuthority)
    if (role.endpoint.organizationId !== principal.organizationId
      || role.endpoint.teamId !== input.actor.tenant.teamId) throw new CommsQuestionError('This question is in another team.')
    const decision = await resolveAnswerer(tx, principal, { preparedUoaRead })
    if (decision.status === 'unavailable') {
      throw new CommsQuestionError('Your team authority is temporarily unavailable. Try again.', 503)
    }
    const localMember = decision.status === 'allowed' && decision.entitlements.kind === 'local'
      ? await tx.organizationMember.findUnique({ where: { organizationId_userId: {
        organizationId: principal.organizationId, userId: principal.userId,
      } }, select: { deactivatedAt: true } }) : null
    if (decision.status !== 'allowed'
      || decision.entitlements.kind === 'uoa' && !decision.entitlements.teamIds.includes(role.endpoint.teamId)
      || decision.entitlements.kind === 'local' && (!localMember || localMember.deactivatedAt
        || !await tx.teamMember.findUnique({ where: {
        teamId_userId: { teamId: role.endpoint.teamId, userId: principal.userId },
      } }))) throw new CommsQuestionError('Your current team access could not be confirmed.')
    const channel = await tx.channel.findFirst({ where: { id: input.channelId,
      OR: [{ visibility: 'public' }, { members: { some: { userId: principal.userId } } }] }, select: { id: true } })
    const conversation = await tx.commsConversation.findFirst({ where: { id: question.conversationId,
      revision: question.conversationRevision, sendFenceRevision: question.sendFenceRevision,
      organizationId: principal.organizationId, assignedUserId: null, automationPausedAt: null },
    select: { id: true } })
    const latest = await tx.commsMessage.findFirst({ where: { conversationId: question.conversationId,
      kind: 'inbound', importedAt: null, noReplyNeededAt: null }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true } })
    const owed = await tx.commsMessage.findFirst({ where: { id: question.inboundMessageId,
      streamId: question.streamId,
      conversationId: question.conversationId, kind: 'inbound', importedAt: null, repliedAt: null,
      noReplyNeededAt: null, stream: { endpointId: question.endpointId, customerAddress: question.customerAddress } },
    select: { id: true } })
    if (!channel || !conversation || !owed || latest?.id !== question.inboundMessageId) {
      throw new CommsQuestionError('The customer conversation changed. Ask a fresh question for its latest message.')
    }
    const note = await appendCommsConversationNote(tx, { conversationId: question.conversationId,
      authorUserId: principal.userId,
      body: `Answer intentionally shared for customer message ${question.inboundMessageId}:\n${answer}` })
    await tx.commsQuestion.update({ where: { id: question.id },
      data: { answeredAt: new Date(), answerNoteId: note.id,
        answerAuthorizationOrigin: commsQuestionAuthoritySource(source.endpointAuthority,
          await captureCommsSourceAuthority(tx, {
            organizationId: principal.organizationId, teamId: role.endpoint.teamId, userId: principal.userId,
          }, input.actor)) } })
    await enqueueQueueJob(tx, { topic: COMMS_AGENT_WAKE_TOPIC, payload: {
      conversationId: question.conversationId, questionAnswerId: question.id,
    },
      idempotencyKey: `clients-question-answer:${question.id}` })
  }
}
