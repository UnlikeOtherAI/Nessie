import type { Prisma, PrismaClient } from '@prisma/client'
import { QueueRetryAfterError } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  CLIENTS_AGENT_REPLY_CAPS,
  CLIENTS_REPLY_PURPOSE,
  clientsResponderOwnsMailArrival,
  withActionContext,
  type CommsAgentWakeJobPayload,
} from '@nessie/schemas'
import {
  bindCommsRoomAgent, commsReplyWindow, prepareCommsAgentEndpointAuthority, CommsSourceAuthorityError,
  readCommsEndpointAuthorityBinding, readCommsQuestionAuthoritySource, commsEndpointAuthorityBindingAllowed,
  type CommsSourceAuthorityDeps,
  commsAgentRoleAuthorized,
  smsAgentGrantAuthorized,
  sharedMailboxIsActive,
  ensureCommsConversationThread,
  findChannelResponder,
  lockCommsConversation,
  pauseCommsConversationForAgent,
  websiteChatAutoReplyAlertKey,
  websiteChatAutoReplyBlock,
  type CommsAgentArrival,
} from '@nessie/team-admin'

import { recordManagedMailDelivery } from '@nessie/team-admin'
import { prepareClientsAnswerSource } from './clients-answer-source.js'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import {
  clientsKickoffConversationId,
  clientsKickoffMetadata,
  loadClientsKickoffFacts,
  renderClientsReplyKickoff,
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
  /** A `return_at` wake on Facebook or Instagram after the customer's 24 hours. */
  | 'reply_window_closed'

export type ClientsReplyRunOutcome =
  | { kind: 'started' | 'pended' | 'folded' }
  | { kind: 'skipped'; reason: ClientsReplySkipReason }

const HOUR_MS = 60 * 60 * 1000
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  facebook: 'Facebook', instagram: 'Instagram', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', web: 'Website chat',
}

const skipped = (reason: ClientsReplySkipReason): ClientsReplyRunOutcome => ({ kind: 'skipped', reason })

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

/** Intake prepares the saved grant once before entering its transport transaction. */
export const prepareClientsReplyAuthority = async (
  prisma: PrismaClient, endpointId: string, deps: CommsSourceAuthorityDeps,
) => {
  const [endpoint, role] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: endpointId }, select: { organizationId: true, teamId: true } }),
    findChannelResponder(prisma, endpointId),
  ])
  const binding = endpoint && role
    ? await readCommsEndpointAuthorityBinding(prisma, { endpointId, agentId: role.agentId }) : null
  let consume: (tx: Prisma.TransactionClient) => Promise<boolean> = async () => false
  if (endpoint && role) {
    try {
      consume = await prepareCommsAgentEndpointAuthority(prisma, { endpointId,
        organizationId: endpoint.organizationId, teamId: endpoint.teamId, agentId: role.agentId,
        expectedBinding: binding }, deps)
    } catch (error) {
      if (!(error instanceof CommsSourceAuthorityError && error.status === 'denied')) throw error
    }
  }
  return { endpointId, binding, consume }
}

export const queueClientsReplyRun = async (
  tx: Prisma.TransactionClient,
  arrival: CommsAgentArrival,
  options: { now?: Date; questionAnswerId?: string; manualWake?: boolean;
    /** A settled customer service request whose result this wake tells the customer. */
    serviceRequestId?: string;
    /** A customer run's own `return_at` entry, due now (docs/standards/clients-records.md). */
    recordEntryId?: string;
    authority?: Awaited<ReturnType<typeof prepareClientsReplyAuthority>>;
    answerAuthority?: ((tx: Prisma.TransactionClient) => Promise<boolean>) | null } = {},
): Promise<ClientsReplyRunOutcome> => {
  const now = options.now ?? new Date()
  const questionAnswer = options.questionAnswerId ? await tx.commsQuestion.findFirst({ where: {
    id: options.questionAnswerId, conversationId: arrival.conversationId, endpointId: arrival.endpointId,
    inboundMessageId: arrival.messageId, streamId: arrival.streamId,
    answeredAt: { not: null }, answerNoteId: { not: null },
  } }) : null
  if (options.questionAnswerId && !questionAnswer) return skipped('historical')
  if (questionAnswer?.answerKickoffMessageId) return { kind: 'folded' }
  const serviceResult = options.serviceRequestId ? await tx.commsServiceRequest.findFirst({ where: {
    id: options.serviceRequestId, conversationId: arrival.conversationId, endpointId: arrival.endpointId,
    status: { in: ['done', 'not_possible'] }, resultNoteId: { not: null },
  }, select: { id: true, agentId: true, replyKickoffMessageId: true } }) : null
  if (options.serviceRequestId && !serviceResult) return skipped('historical')
  if (serviceResult?.replyKickoffMessageId) return { kind: 'folded' }
  // A return the run asked for carries no text: only this conversation's own scheduled entry, for its own
  // customer message — a newer message already woke the agent, so the return is superseded.
  const returnVisit = options.recordEntryId ? await tx.commsRecordEntry.findFirst({ where: {
    id: options.recordEntryId, conversationId: arrival.conversationId, endpointId: arrival.endpointId,
    kind: 'return_at', status: 'scheduled', inboundMessageId: arrival.messageId,
  }, select: { id: true, agentId: true } }) : null
  if (options.recordEntryId && !returnVisit) return skipped('historical')
  const [endpoint, responder, conversation, stream] = await Promise.all([
    tx.commsEndpoint.findFirst({
      where: { id: arrival.endpointId, organizationId: arrival.organizationId },
      select: {
        id: true, organizationId: true, teamId: true, label: true, provider: true, status: true,
        roomChannelId: true, monitorUserId: true, gmailProviderAccountId: true,
        gmailConnection: { select: { teamId: true, ownerUserId: true, providerAccountId: true, status: true,
          mailAutomationSettings: true } },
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
      select: { id: true, assignedUserId: true, automationPausedAt: true, state: true,
        agentThreadId: true, replyOwnerAgentId: true, sendFenceRevision: true },
    }),
    tx.commsStream.findFirst({ where: { id: arrival.streamId, endpointId: arrival.endpointId,
      conversations: { some: { conversationId: arrival.conversationId } } },
    select: { customerDisplayName: true, providerFolderId: true, mailAutomationExcluded: true } }),
  ])
  if (!endpoint || !responder || !conversation || !stream) return skipped('no_responder')
  if (questionAnswer && questionAnswer.agentId !== responder.agentId) return skipped('authority_lost')
  if (serviceResult && serviceResult.agentId !== responder.agentId) return skipped('authority_lost')
  if (returnVisit && returnVisit.agentId !== responder.agentId) return skipped('authority_lost')
  // A person always wins: an assigned or paused conversation wakes nobody.
  if (conversation.assignedUserId) return skipped('person_owns')
  if (conversation.automationPausedAt) return skipped('paused')
  if (conversation.replyOwnerAgentId && conversation.replyOwnerAgentId !== responder.agentId) return skipped('authority_lost')
  const smsNumber = endpoint.smsAllocations[0]?.number
  // A website chat has no provider to connect: its widget is the whole of it.
  const providerReady = endpoint.provider === 'web'
    ? endpoint.websiteChat !== null
    : endpoint.provider === 'sms'
    ? smsNumber?.status === 'active' && smsNumber.routingReady && smsNumber.registrationReady
    : endpoint.provider === 'email'
      ? sharedMailboxIsActive(endpoint) && endpoint.monitorUserId !== null
      : endpoint.metaPageConnection?.status === 'active'
  if (endpoint.status !== 'active' || !providerReady) {
    return skipped('channel_not_sending')
  }
  if (returnVisit) {
    // Facebook and Instagram let an agent write only within 24 hours of the customer's message.
    const inbound = await tx.commsMessage.findFirst({ where: { id: arrival.messageId, conversationId: conversation.id },
      select: { occurredAt: true } })
    const window = inbound ? commsReplyWindow({ provider: endpoint.provider, lastInboundAt: inbound.occurredAt,
      author: 'agent', humanAgentTag: false, now }) : null
    if (!window || window.state === 'closed') return skipped('reply_window_closed')
  }
  if (endpoint.provider === 'email') {
    if (!clientsResponderOwnsMailArrival(endpoint.mailboxConnection?.mailAutomationSettings
      ?? endpoint.gmailConnection?.mailAutomationSettings, endpoint.teamId,
      stream?.providerFolderId ?? 'INBOX', responder.agentId, stream?.mailAutomationExcluded)) {
      return skipped('automation_disabled')
    }
    const [access, message] = await Promise.all([
      tx.commsEndpointAgentAccess.findUnique({ where: { endpointId_agentId: {
        endpointId: endpoint.id, agentId: responder.agentId,
      } }, select: { createdAt: true } }),
      tx.commsMessage.findFirst({ where: { id: arrival.messageId, conversationId: conversation.id,
        streamId: arrival.streamId, kind: 'inbound', importedAt: null, noReplyNeededAt: null,
        // A service result answers a message the agent may already have told to wait; a return follows a reply.
        ...(serviceResult || returnVisit ? {} : { repliedAt: null }), rfcMessageId: { not: null } },
      select: { occurredAt: true } }),
    ])
    if (!access || !message || message.occurredAt < access.createdAt) return skipped('historical')
  }
  if (conversation.state === 'needs_routing') return skipped('needs_routing')
  const pause = { organizationId: endpoint.organizationId, conversationId: conversation.id,
    endpointId: endpoint.id, agentId: responder.agentId, now }
  const authorizeGrant = endpoint.provider === 'sms' ? smsAgentGrantAuthorized : commsAgentRoleAuthorized
  const legacyOrganization = options.authority ? null : await tx.organization.findUnique({
    where: { id: endpoint.organizationId }, select: { externalOrgId: true } })
  const authorized = options.authority ? options.authority.endpointId === endpoint.id
    && await options.authority.consume(tx) : legacyOrganization !== null && !legacyOrganization.externalOrgId
      && await authorizeGrant(tx, {
    endpointId: endpoint.id, grantedByUserId: responder.grantorUserId, organizationId: endpoint.organizationId,
  })
  if (!authorized) {
    await pauseCommsConversationForAgent(tx, { ...pause, reason: 'authority' })
    return skipped('authority_lost')
  }
  const authorityBinding = options.authority?.binding ?? await readCommsEndpointAuthorityBinding(tx, {
    endpointId: endpoint.id, agentId: responder.agentId,
  })
  if (questionAnswer && !await commsEndpointAuthorityBindingAllowed(tx, {
    endpointId: endpoint.id, agentId: responder.agentId, organizationId: endpoint.organizationId,
    teamId: endpoint.teamId,
    expectedBinding: readCommsQuestionAuthoritySource(questionAnswer.answerAuthorizationOrigin).endpointAuthority,
  })) return skipped('authority_lost')
  if (questionAnswer && (!options.answerAuthority || !await options.answerAuthority(tx))) {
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
  if (!questionAnswer && !serviceResult && !returnVisit && await hasPendingKickoff(tx, {
    agentId: responder.agentId, threadId, conversationId: conversation.id,
  })) {
    return { kind: 'folded' }
  }
  if (!responder.accessId) return skipped('authority_lost')
  const delivery = await recordManagedMailDelivery(tx, { source: CLIENTS_REPLY_PURPOSE,
    sourceId: responder.accessId, agentId: responder.agentId, channelId: room.id, now,
    dedupeKey: questionAnswer ? `answer:${questionAnswer.id}` : serviceResult ? `service-result:${serviceResult.id}`
      : returnVisit ? `return:${returnVisit.id}` : options.manualWake ? `resume:${arrival.messageId}:${conversation.sendFenceRevision}`
        : `inbound:${arrival.messageId}`,
    payload: { endpointId: endpoint.id, conversationId: conversation.id, messageId: arrival.messageId } })
  if (!delivery) return { kind: 'folded' }
  if (endpoint.provider === 'email' && !conversation.replyOwnerAgentId) {
    await tx.commsConversation.update({ where: { id: conversation.id },
      data: { replyOwnerAgentId: responder.agentId } })
  }
  const facts = await loadClientsKickoffFacts(tx, { conversationId: conversation.id, agentId: responder.agentId })
  const kickoff = await tx.message.create({
    data: {
      threadId,
      role: 'system',
      content: facts ? renderClientsReplyKickoff(facts) : '',
      metadata: clientsKickoffMetadata(conversation.id, authorityBinding),
    },
    select: { id: true },
  })
  if (questionAnswer) await tx.commsQuestion.update({ where: { id: questionAnswer.id },
    data: { answerKickoffMessageId: kickoff.id } })
  // The fresh wake that tells the result: its first run alone carries the result's release.
  if (serviceResult) await tx.commsServiceRequest.update({ where: { id: serviceResult.id },
    data: { replyKickoffMessageId: kickoff.id } })
  // The return's kickoff: its run alone is told it came back.
  if (returnVisit) await tx.commsRecordEntry.update({ where: { id: returnVisit.id },
    data: { status: 'woke', wakeKickoffMessageId: kickoff.id, settledAt: now } })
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
    pending: { actorContext, channelId: room.id, interactive: false, messageId: kickoff.id, replyPlacement: 'channel', ...delivery },
  })
  if (claim === 'claimed') {
    await startAgentRun(tx, {
      actorContext,
      agentId: responder.agentId,
      channelId: room.id,
      messageId: kickoff.id,
      organizationId: endpoint.organizationId,
      ...delivery,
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
  deps: CommsSourceAuthorityDeps = {},
): Promise<ClientsReplyRunOutcome | null> => {
  const readOwed = (client: PrismaClient | Prisma.TransactionClient) => client.commsMessage.findFirst({
    where: {
      conversationId: payload.conversationId, kind: 'inbound',
      importedAt: null, ...(payload.serviceRequestId || payload.recordEntryId ? {} : { repliedAt: null }),
      noReplyNeededAt: null, ...(payload.recordEntryId ? { providerDeletedAt: null } : {}),
    },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true, streamId: true, stream: { select: { endpointId: true } } },
  })
  const initial = await readOwed(prisma)
  const endpointId = initial?.stream?.endpointId
  const authority = endpointId ? await prepareClientsReplyAuthority(prisma, endpointId, deps) : undefined
  const answerAuthority = payload.questionAnswerId && authority?.binding
    ? await prepareClientsAnswerSource(prisma, { questionId: payload.questionAnswerId,
      organizationId: authority.binding.organizationId, teamId: authority.binding.teamId }, deps) : undefined
  return prisma.$transaction(async (tx) => {
  const locked = await lockCommsConversation(tx, payload.conversationId, initial?.streamId ?? undefined)
  if (!locked) {
    if (initial?.streamId) throw new QueueRetryAfterError('Clients reply stream moved', 1000)
    return null
  }
  const [conversation, owed] = await Promise.all([
    tx.commsConversation.findUniqueOrThrow({
      where: { id: payload.conversationId }, select: { organizationId: true },
    }),
    readOwed(tx),
  ])
  if (owed?.streamId && (owed.streamId !== locked.streamId || owed.stream?.endpointId !== endpointId)) {
    throw new QueueRetryAfterError('Clients reply stream moved', 1000)
  }
  const outcome = owed?.streamId && endpointId ? await queueClientsReplyRun(tx, {
    organizationId: conversation.organizationId,
    endpointId,
    conversationId: payload.conversationId,
    streamId: owed.streamId,
    messageId: owed.id,
  }, { questionAnswerId: payload.questionAnswerId, serviceRequestId: payload.serviceRequestId,
    recordEntryId: payload.recordEntryId, manualWake: true, authority, answerAuthority }) : null
  // A return that did not wake the agent ends once, with the structural reason, and is never retried.
  if (payload.recordEntryId && outcome?.kind !== 'started' && outcome?.kind !== 'pended') {
    await tx.commsRecordEntry.updateMany({ where: { id: payload.recordEntryId, status: 'scheduled' },
      data: { status: 'dropped', failureReason: outcome?.kind === 'skipped' ? outcome.reason : 'nothing_owed',
        settledAt: new Date() } })
  }
  return outcome
  })
}
