import type { Prisma, PrismaClient } from '@prisma/client'
import { PreparedUoaReadExpired, prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  NESSIE_PRODUCT_SLUG, type LiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { prepareCommsMailboxAgentAuthorityRead } from './comms-mailbox-agent-authority.js'
import { assertCommsQuestionCurrentState, CommsQuestionError } from './comms-question-answer.js'

export type CommsQuestionReplyReceipt = {
  c: string; s: string; m: string; r: number; f: number; e?: readonly string[]
}

export type PreparedCommsQuestionReplyAuthority = ((tx: Prisma.TransactionClient) => Promise<boolean>) & {
  /** Consume prepared external decisions before the caller waits on Clients locks. */
  consume(tx: Prisma.TransactionClient): Promise<boolean>
  /** Recheck current local bindings and grant state under those locks, in the same transaction. */
  recheck(tx: Prisma.TransactionClient): Promise<boolean>
  /** Convenience for callers with no intervening lock wait. */
  authorize(tx: Prisma.TransactionClient): Promise<boolean>
}

/** A human answer releases one fresh server-created customer wake, never an ordinary or resumed run. */
export const prepareCommsQuestionReplyAuthority = async (
  prisma: PrismaClient,
  input: { organizationId: string; agentId: string; runId: string; purpose?: string | null
    conversationId?: string; receipt: CommsQuestionReplyReceipt },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<PreparedCommsQuestionReplyAuthority | null> => {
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
  // Online reads finish before the caller takes transport/card locks. The opaque receipts are
  // consumed as the first operation in the eventual transaction, then only local state is rechecked.
  const [mailboxAuthority, answererAuthority] = await Promise.all([
    prepareCommsMailboxAgentAuthorityRead(prisma, { endpointId: question.endpointId,
      agentId: input.agentId, sending: true }, deps),
    prepareUoaEntitlementRead(prisma, principal, deps),
  ])
  const answererBinding = await prisma.productAccountLink.findUnique({
    where: { organizationId_userId_productSlug: {
      organizationId: input.organizationId, userId: principal.userId, productSlug: NESSIE_PRODUCT_SLUG,
    } },
    select: { status: true, uoaSub: true, uoaTokenVersion: true },
  })
  const answererOrganizationBinding = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  const consumed = new WeakMap<Prisma.TransactionClient, {
    answerer: LiveEntitlementDecision
    mailboxAllowed: boolean
  }>()
  let consumedBy: Prisma.TransactionClient | undefined

  const consume = async (tx: Prisma.TransactionClient): Promise<boolean> => {
    if (consumedBy && consumedBy !== tx) return false
    const prior = consumed.get(tx)
    if (prior) return prior.answerer.status === 'allowed' && prior.mailboxAllowed
    consumedBy = tx
    let answerer: LiveEntitlementDecision
    let mailbox: 'allowed' | 'denied' | 'unavailable'
    try {
      [answerer, mailbox] = await Promise.all([
        resolveLiveEntitlementDecision(tx, principal, { ...deps, preparedUoaRead: answererAuthority }),
        mailboxAuthority.consume(tx),
      ])
    } catch (error) {
      if (error instanceof PreparedUoaReadExpired) {
        throw new CommsQuestionError('Customer answer authority must be refreshed. Try again.', 503)
      }
      throw error
    }
    if (answerer.status === 'unavailable' || mailbox === 'unavailable') {
      throw new CommsQuestionError('Customer answer authority is temporarily unavailable. Try again.', 503)
    }
    consumed.set(tx, { answerer, mailboxAllowed: mailbox === 'allowed' })
    return answerer.status === 'allowed' && mailbox === 'allowed'
  }

  const recheck = async (tx: Prisma.TransactionClient): Promise<boolean> => {
    const authority = consumed.get(tx)
    if (!authority || authority.answerer.status !== 'allowed' || !authority.mailboxAllowed) return false
    const mailbox = await mailboxAuthority.recheck(tx)
    if (mailbox === 'unavailable') {
      throw new CommsQuestionError('Customer answer authority is temporarily unavailable. Try again.', 503)
    }
    if (mailbox !== 'allowed') return false
    let role
    try {
      role = await assertCommsQuestionCurrentState(tx, { endpointId: question.endpointId,
        agentId: input.agentId, revision: question.questionRevision }, mailbox)
    } catch (error) {
      if (error instanceof CommsQuestionError && error.httpStatus === 409) return false
      throw error
    }
    const decision = authority.answerer
    if (decision.status !== 'allowed') return false
    const [currentBinding, currentOrganizationBinding] = await Promise.all([
      tx.productAccountLink.findUnique({
        where: { organizationId_userId_productSlug: {
          organizationId: input.organizationId, userId: principal.userId, productSlug: NESSIE_PRODUCT_SLUG,
        } },
        select: { status: true, uoaSub: true, uoaTokenVersion: true },
      }),
      tx.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    ])
    if (!answererOrganizationBinding
      || currentOrganizationBinding?.externalOrgId !== answererOrganizationBinding.externalOrgId
      || currentBinding?.status !== answererBinding?.status
      || currentBinding?.uoaSub !== answererBinding?.uoaSub
      || currentBinding?.uoaTokenVersion !== answererBinding?.uoaTokenVersion) return false
    if (decision.entitlements.kind === 'uoa' && !decision.entitlements.teamIds.includes(role.endpoint.teamId)) return false
    if (decision.entitlements.kind === 'local') {
      const [member, teamMember] = await Promise.all([
        tx.organizationMember.findUnique({ where: { organizationId_userId: {
          organizationId: input.organizationId, userId: principal.userId } },
          select: { deactivatedAt: true } }),
        tx.teamMember.findUnique({ where: {
          teamId_userId: { teamId: role.endpoint.teamId, userId: principal.userId },
        } }),
      ])
      if (!member || member.deactivatedAt || !teamMember) return false
    }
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

  const authorize = async (tx: Prisma.TransactionClient) => await consume(tx) && await recheck(tx)
  return Object.assign(authorize, { consume, recheck, authorize })
}
