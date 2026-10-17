import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  CLIENTS_AGENT_REPLY_CAPS,
  CLIENTS_REPLY_PURPOSE,
  clientsResponderOwnsMailArrival,
  withActionContext,
  type CommsAgentWakeJobPayload,
} from '@nessie/schemas'
import {
  PreparedUoaReadExpired,
  QueueRetryAfterError,
  UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import {
  bindCommsRoomAgent,
  commsAgentRoleAuthorized,
  smsAgentGrantAuthorized,
  ensureCommsConversationThread,
  findChannelResponder,
  lockCommsConversation,
  pauseCommsConversationForAgent,
  prepareCommsMailboxAgentAuthorityRead,
  type PreparedCommsMailboxAgentAuthorityRead,
  websiteChatAutoReplyAlertKey,
  websiteChatAutoReplyBlock,
  type CommsAgentArrival,
} from '@nessie/team-admin'

import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import {
  clientsKickoffConversationId,
  clientsKickoffMetadata,
  loadClientsKickoffFacts,
  prepareClientsQuestionAnswerWakeAuthority,
  renderClientsReplyKickoff,
  type PreparedClientsQuestionAnswerAuthority,
} from './clients-reply-kickoff.js'
import { claimThreadRunOrPend, lockThreadRunSlot } from '../run/thread-serialization.js'
import { captureClientsReplyBillingOrigin } from './clients-reply-billing.js'

/**
 * `queueClientsReplyRun`: a customer's new message wakes the channel's
 * responder as a `clients.reply` run in the conversation's thread of the
 * channel's activity room (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §6), modelled line by line on `queueTicketWorkRun`. It runs inside the
 * transaction that stored the message — intake's `onEligibleInbound`, under the
 * endpoint, stream and conversation locks — so the message and its wake commit
 * together or not at all.
 *
 * - **What decides a wake is structural**: the channel's responder, the
 *   conversation's owner and pause, the channel's state, the conversation's
 *   routing, the role's authority and a count. Never what the message says.
 * - The run acts as the agent: `actorType: 'agent'`, no effective user,
 *   `interactive: false`, purpose `clients.reply`.
 * - **Wakes fold when they are enqueued.** While a kickoff for the
 *   conversation is still pending, a new wake adds nothing: the run that
 *   drains it reads the whole conversation when it starts.
 */

export type ClientsReplySkipReason =
  | 'no_responder' | 'person_owns' | 'paused' | 'channel_not_sending'
  | 'needs_routing' | 'authority_lost' | 'limit_reached' | 'historical'
  | 'automation_disabled'
  /** A website chat's manager paused its automatic replies. */
  | 'widget_paused'
  /** A website chat's automatic replies for this UTC day are spent. */
  | 'widget_day_spent'

export type ClientsReplyRunOutcome =
  | { kind: 'started' | 'pended' | 'folded' }
  | { kind: 'skipped'; reason: ClientsReplySkipReason }

const HOUR_MS = 60 * 60 * 1000
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  facebook: 'Facebook', instagram: 'Instagram', sms: 'SMS', email: 'Email', web: 'Website chat',
}

const skipped = (reason: ClientsReplySkipReason): ClientsReplyRunOutcome => ({ kind: 'skipped', reason })

export type PreparedClientsReplyAuthority = PreparedCommsMailboxAgentAuthorityRead

/** Prepare live email delegation before taking Clients locks; only its opaque
 * runtime receipts cross into the transaction for the current grantor/monitor. */
export const prepareClientsReplyAuthority = async (
  prisma: PrismaClient,
  input: { endpointId: string; agentId: string },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<{ status: 'prepared' | 'denied' | 'unavailable'; authority: PreparedClientsReplyAuthority }> => {
  let prepared: PreparedClientsReplyAuthority
  try {
    prepared = await prepareCommsMailboxAgentAuthorityRead(prisma, {
      endpointId: input.endpointId, agentId: input.agentId, sending: true,
    }, deps)
  } catch (error) {
    if (error instanceof UoaEntitlementAuthorizationError) {
      const failed = async () => error.kind
      return { status: error.kind, authority: { consume: failed, recheck: failed, authorize: failed } }
    }
    if (error instanceof PreparedUoaReadExpired) {
      const failed = async () => 'unavailable' as const
      return { status: 'unavailable', authority: { consume: failed, recheck: failed, authorize: failed } }
    }
    throw error
  }
  const normalize = async (read: (tx: Prisma.TransactionClient) => Promise<'allowed' | 'denied' | 'unavailable'>,
    tx: Prisma.TransactionClient) => {
    try { return await read(tx) } catch (error) {
      if (error instanceof UoaEntitlementAuthorizationError) return error.kind
      if (error instanceof PreparedUoaReadExpired) return 'unavailable' as const
      throw error
    }
  }
  return { status: 'prepared', authority: {
    consume: tx => normalize(prepared.consume, tx), recheck: tx => normalize(prepared.recheck, tx),
    authorize: tx => normalize(prepared.authorize, tx),
  } }
}

/** Whether the conversation is at either automatic-reply limit, counted as the send's claim counts. */
const atReplyLimit = async (tx: Prisma.TransactionClient, conversationId: string, now: Date): Promise<boolean> => {
  const agentReplies = (since: number) => tx.commsMessage.count({
    where: {
      conversationId, kind: 'outbound', authorAgentId: { not: null },
      createdAt: { gt: new Date(now.getTime() - since) },
    },
  })
  const [lastHour, lastDay] = await Promise.all([agentReplies(HOUR_MS), agentReplies(24 * HOUR_MS)])
  return lastHour >= CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour
    || lastDay >= CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay
}

/** A `clients.reply` kickoff for this conversation still pending in its thread. */
const hasPendingKickoff = async (
  tx: Prisma.TransactionClient,
  input: { agentId: string; threadId: string; conversationId: string },
): Promise<boolean> => {
  const pendings = await tx.runThreadPendingMessage.findMany({
    where: { agentId: input.agentId, threadId: input.threadId, principalUserId: null },
    orderBy: { seq: 'asc' },
    select: { actorContext: true, message: { select: { metadata: true } } },
  })
  return pendings.some((pending) => {
    const context = AuthorizedActionContextSchema.safeParse(pending.actorContext)
    return context.success
      && context.data.actionContext.purpose === CLIENTS_REPLY_PURPOSE
      && clientsKickoffConversationId(pending.message.metadata) === input.conversationId
  })
}

export const queueClientsReplyRun = async (
  tx: Prisma.TransactionClient,
  arrival: CommsAgentArrival,
  options: {
    now?: Date
    questionAnswerId?: string
    questionAnswerAuthority?: PreparedClientsQuestionAnswerAuthority | null
    authorizeAgent?: (tx: Prisma.TransactionClient) => Promise<'allowed' | 'denied' | 'unavailable'>
    /** Consumed under the mailbox endpoint lock earlier in this same transaction. */
    agentAuthorityDecision?: 'allowed' | 'denied'
  } = {},
): Promise<ClientsReplyRunOutcome> => {
  const now = options.now ?? new Date()
  const questionAnswer = options.questionAnswerId ? await tx.commsQuestion.findFirst({ where: {
    id: options.questionAnswerId, conversationId: arrival.conversationId, endpointId: arrival.endpointId,
    inboundMessageId: arrival.messageId, streamId: arrival.streamId,
    answeredAt: { not: null }, answerNoteId: { not: null },
  } }) : null
  if (options.questionAnswerId && !questionAnswer) return skipped('historical')
  if (questionAnswer?.answerKickoffMessageId) return { kind: 'folded' }
  const [endpoint, responder, conversation, stream] = await Promise.all([
    tx.commsEndpoint.findFirst({
      where: { id: arrival.endpointId, organizationId: arrival.organizationId },
      select: {
        id: true, organizationId: true, teamId: true, label: true, provider: true, status: true,
        roomChannelId: true, monitorUserId: true,
        mailboxConnection: { select: { status: true, teamId: true, mailAutomationSettings: true } },
        metaPageConnection: { select: { status: true } },
        smsAllocations: { where: { endedAt: null }, select: { number: { select: {
          status: true, routingReady: true, registrationReady: true,
        } } } },
        websiteChat: { select: { limits: true, autoRepliesDay: true, autoRepliesCount: true } },
      },
    }),
    findChannelResponder(tx, arrival.endpointId),
    tx.commsConversation.findFirst({
      where: { id: arrival.conversationId, organizationId: arrival.organizationId },
      select: { id: true, assignedUserId: true, automationPausedAt: true, state: true, agentThreadId: true },
    }),
    tx.commsStream.findFirst({ where: { id: arrival.streamId, endpointId: arrival.endpointId,
      conversations: { some: { conversationId: arrival.conversationId } } },
    select: { customerDisplayName: true, providerFolderId: true, mailAutomationExcluded: true } }),
  ])
  if (!endpoint || !responder || !conversation || !stream) return skipped('no_responder')
  if (questionAnswer && questionAnswer.agentId !== responder.agentId) return skipped('authority_lost')
  // A person always wins: an assigned or paused conversation wakes nobody.
  if (conversation.assignedUserId) return skipped('person_owns')
  if (conversation.automationPausedAt) return skipped('paused')
  const smsNumber = endpoint.smsAllocations[0]?.number
  // A website chat has no provider to connect: its widget is the whole of it.
  const providerReady = endpoint.provider === 'web'
    ? endpoint.websiteChat !== null
    : endpoint.provider === 'sms'
    ? smsNumber?.status === 'active' && smsNumber.routingReady && smsNumber.registrationReady
    : endpoint.provider === 'email'
      ? endpoint.mailboxConnection?.status === 'active'
        && endpoint.mailboxConnection.teamId === endpoint.teamId && endpoint.monitorUserId !== null
      : endpoint.metaPageConnection?.status === 'active'
  if (endpoint.status !== 'active' || !providerReady) {
    return skipped('channel_not_sending')
  }
  if (endpoint.provider === 'email') {
    if (!clientsResponderOwnsMailArrival(endpoint.mailboxConnection?.mailAutomationSettings, endpoint.teamId,
      stream?.providerFolderId ?? 'INBOX', responder.agentId, stream?.mailAutomationExcluded)) {
      return skipped('automation_disabled')
    }
    const [access, message] = await Promise.all([
      tx.commsEndpointAgentAccess.findUnique({ where: { endpointId_agentId: {
        endpointId: endpoint.id, agentId: responder.agentId,
      } }, select: { createdAt: true } }),
      tx.commsMessage.findFirst({ where: { id: arrival.messageId, conversationId: conversation.id,
        streamId: arrival.streamId, kind: 'inbound', importedAt: null, noReplyNeededAt: null,
        repliedAt: null, rfcMessageId: { not: null } }, select: { occurredAt: true } }),
    ])
    if (!access || !message || message.occurredAt < access.createdAt) return skipped('historical')
  }
  if (conversation.state === 'needs_routing') return skipped('needs_routing')
  const pause = { organizationId: endpoint.organizationId, conversationId: conversation.id,
    endpointId: endpoint.id, agentId: responder.agentId, now }
  const authorizeGrant = endpoint.provider === 'sms' ? smsAgentGrantAuthorized : commsAgentRoleAuthorized
  const authority = endpoint.provider === 'email' && options.agentAuthorityDecision
    ? options.agentAuthorityDecision
    : endpoint.provider === 'email' && options.authorizeAgent
      ? await options.authorizeAgent(tx)
      : await authorizeGrant(tx, {
        endpointId: endpoint.id, grantedByUserId: responder.grantorUserId,
        organizationId: endpoint.organizationId,
      }) ? 'allowed' : 'denied'
  if (authority === 'unavailable') {
    throw new QueueRetryAfterError('Clients reply authority unavailable', 60_000)
  }
  const authorized = authority === 'allowed'
  if (!authorized) {
    await pauseCommsConversationForAgent(tx, { ...pause, reason: 'authority' })
    return skipped('authority_lost')
  }
  const billingOrigin = await captureClientsReplyBillingOrigin(tx, {
    organizationId: endpoint.organizationId, teamId: endpoint.teamId, grantorUserId: responder.grantorUserId,
  })
  if (!billingOrigin) return skipped('authority_lost')
  if (await atReplyLimit(tx, conversation.id, now)) {
    await pauseCommsConversationForAgent(tx, { ...pause, reason: 'limit' })
    return skipped('limit_reached')
  }
  // A website chat's own stop: its manager's pause, or the day's automatic
  // replies spent. Paused like a limit, with one alert per widget and UTC day.
  const widgetBlock = endpoint.websiteChat ? websiteChatAutoReplyBlock(endpoint.websiteChat, now) : null
  if (widgetBlock) {
    await pauseCommsConversationForAgent(tx, {
      ...pause, reason: 'limit', alertKey: websiteChatAutoReplyAlertKey(endpoint.id, widgetBlock, now),
    })
    return skipped(widgetBlock === 'AUTO_REPLIES_PAUSED' ? 'widget_paused' : 'widget_day_spent')
  }

  const customerLabel = stream?.customerDisplayName ?? `${PROVIDER_NAMES[endpoint.provider] ?? 'Clients'} customer`
  const { threadId, room } = await ensureCommsConversationThread(tx, {
    conversation, endpoint, agentId: responder.agentId, customerLabel,
  })
  await bindCommsRoomAgent(tx, { channelId: room.id, agentId: responder.agentId })
  // The claim/drain lock first: the pending kickoff is then read consistently
  // with every other wake and drain of this thread.
  await lockThreadRunSlot(tx, { agentId: responder.agentId, threadId })
  if (!questionAnswer && await hasPendingKickoff(tx, {
    agentId: responder.agentId, threadId, conversationId: conversation.id,
  })) {
    return { kind: 'folded' }
  }
  const facts = await loadClientsKickoffFacts(tx, { conversationId: conversation.id, agentId: responder.agentId,
    ...(options.questionAnswerId ? {
      questionAnswerMessageId: options.questionAnswerId,
      preparedQuestionAnswerAuthority: options.questionAnswerAuthority ?? null,
    } : {}) })
  const kickoff = await tx.message.create({
    data: {
      threadId,
      role: 'system',
      content: facts ? renderClientsReplyKickoff(facts) : '',
      metadata: clientsKickoffMetadata(conversation.id),
    },
    select: { id: true },
  })
  if (questionAnswer) await tx.commsQuestion.update({ where: { id: questionAnswer.id },
    data: { answerKickoffMessageId: kickoff.id } })
  // As the agent, and never as a person: nobody's identity stands behind a
  // stranger's message.
  const actorContext = withActionContext(buildAgentActorContext({
    agentId: responder.agentId,
    channelId: room.id,
    effectiveUserId: null,
    organizationId: endpoint.organizationId,
    projectId: room.projectId,
    source: CLIENTS_REPLY_PURPOSE,
    teamId: room.teamId,
    threadId,
  }), { billingOrigin })
  const claim = await claimThreadRunOrPend(tx, {
    agentId: responder.agentId,
    threadId,
    pending: { actorContext, channelId: room.id, interactive: false, messageId: kickoff.id, replyPlacement: 'channel' },
  })
  if (claim === 'claimed') {
    await startAgentRun(tx, {
      actorContext,
      agentId: responder.agentId,
      channelId: room.id,
      messageId: kickoff.id,
      organizationId: endpoint.organizationId,
      purpose: `Client reply: ${customerLabel}`,
      threadId,
    })
  }
  return { kind: claim === 'claimed' ? 'started' : 'pended' }
}

/**
 * `comms.agent.wake`: a person pressed Resume auto replies on a conversation a
 * customer message is still owed in. In a transaction of its own, under the
 * locks intake takes, the newest unanswered customer message wakes the
 * channel's responder exactly as a new one would. Null when nothing is owed.
 */
export const wakeClientsConversation = async (
  prisma: PrismaClient,
  payload: CommsAgentWakeJobPayload,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<ClientsReplyRunOutcome | null> => {
  // Discover and prepare before lockCommsConversation starts its transaction.
  // The transaction below consumes the exact grantor's prepared authority
  // before locks, then rechecks the local binding under those locks.
  const link = await prisma.commsConversationStream.findFirst({
    where: { conversationId: payload.conversationId }, orderBy: { streamId: 'asc' },
    select: { stream: { select: { endpointId: true } } },
  })
  const endpointId = link?.stream.endpointId
  const endpoint = endpointId ? await prisma.commsEndpoint.findUnique({
    where: { id: endpointId }, select: { provider: true },
  }) : null
  const email = endpoint?.provider === 'email'
  const responder = email && endpointId ? await findChannelResponder(prisma, endpointId) : null
  let preparedQuestionAnswerAuthority: PreparedClientsQuestionAnswerAuthority | null | undefined
  if (payload.questionAnswerId) {
    try {
      preparedQuestionAnswerAuthority = await prepareClientsQuestionAnswerWakeAuthority(
        prisma, payload.questionAnswerId, deps,
      )
    } catch (error) {
      if (error instanceof PreparedUoaReadExpired || error instanceof UoaEntitlementAuthorizationError
        && error.kind === 'unavailable') {
        throw new QueueRetryAfterError('Customer answer authority unavailable', 60_000)
      }
      throw error
    }
  }
  // Finish the potentially slower answerer proof first; the mailbox responder
  // receipt is the last preflight and is consumed immediately after the lock.
  const preparedAuthority = responder && endpointId
    ? await prepareClientsReplyAuthority(prisma, {
      endpointId, agentId: responder.agentId,
    }, deps)
    : null
  return prisma.$transaction(async (tx) => {
    if (preparedQuestionAnswerAuthority) {
      try { await preparedQuestionAnswerAuthority.consume(tx) }
      catch (error) {
        if (error instanceof PreparedUoaReadExpired || error instanceof UoaEntitlementAuthorizationError
          && error.kind === 'unavailable') {
          throw new QueueRetryAfterError('Customer answer authority unavailable', 60_000)
        }
        throw error
      }
    }
    let responderPrepared: 'allowed' | 'denied' | 'unavailable' | undefined
    if (preparedAuthority?.status === 'prepared') {
      responderPrepared = await preparedAuthority.authority.consume(tx)
      if (responderPrepared === 'unavailable') {
        throw new QueueRetryAfterError('Clients reply authority unavailable', 60_000)
      }
    }
    const locked = await lockCommsConversation(tx, payload.conversationId)
    if (!locked) return null
    const currentEndpoint = await tx.commsEndpoint.findUnique({
      where: { id: locked.endpointId }, select: { provider: true },
    })
    const currentEmail = currentEndpoint?.provider === 'email'
    const currentResponder = currentEmail ? await findChannelResponder(tx, locked.endpointId) : null
    if (currentEmail && currentResponder && (!email || endpointId !== locked.endpointId || !preparedAuthority
      || !responder || currentResponder.agentId !== responder.agentId
      || currentResponder.grantorUserId !== responder.grantorUserId)) {
      throw new QueueRetryAfterError('Clients reply authority needs a fresh preparation', 1_000)
    }
    const authorityResult = currentEmail && currentResponder && preparedAuthority
      ? preparedAuthority.status === 'prepared' && responderPrepared === 'allowed'
        ? await preparedAuthority.authority.recheck(tx) : responderPrepared ?? preparedAuthority.status
      : undefined
    if (authorityResult === 'unavailable') {
      throw new QueueRetryAfterError('Clients reply authority unavailable', 60_000)
    }
    const agentAuthorityDecision = authorityResult === 'allowed' || authorityResult === 'denied'
      ? authorityResult : undefined
    const [conversation, owed] = await Promise.all([
      tx.commsConversation.findUniqueOrThrow({
        where: { id: payload.conversationId }, select: { organizationId: true },
      }),
      tx.commsMessage.findFirst({
        where: {
          conversationId: payload.conversationId, kind: 'inbound',
          importedAt: null, repliedAt: null, noReplyNeededAt: null,
        },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        select: { id: true, streamId: true },
      }),
    ])
    if (!owed?.streamId) return null
    return queueClientsReplyRun(tx, {
      organizationId: conversation.organizationId,
      endpointId: locked.endpointId,
      conversationId: payload.conversationId,
      streamId: owed.streamId,
      messageId: owed.id,
    }, {
      questionAnswerId: payload.questionAnswerId,
      ...(payload.questionAnswerId ? { questionAnswerAuthority: preparedQuestionAnswerAuthority } : {}),
      ...(agentAuthorityDecision ? { agentAuthorityDecision } : {}),
    })
  })
}
