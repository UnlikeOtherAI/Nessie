import { clientsAuthorityMetadata } from './clients-run-authority-binding.js'
import { clientsWritersEnabled } from '@nessie/config'
import { PreparedUoaReadExpired, QueueRetryAfterError } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { CommsAgentMode } from '@nessie/schemas'
import { findAgentChannelRole, prepareCommsQuestionReplyAuthority, prepareCommsServiceReplyAuthority,
  websiteChatHostAllowed,
  CommsSourceAuthorityError, type CommsSourceAuthorityDeps, type CommsEndpointAuthorityBinding } from '@nessie/team-admin'
import { CLIENTS_REPLY_PURPOSE, WebsiteChatLimitsSchema } from '@nessie/schemas'
import { z } from 'zod'

import { loadWebsiteChatConversationFolders } from '../run/execute/website-chat-answer-spaces.js'
import { loadConversationServices } from './clients-service-offer.js'

/*
 * What a customer's wake tells the channel's agent
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §6). The kickoff is a
 * `system` message carrying `metadata.clientsKickoff.conversationId`, and its
 * text is built from the record — the channel, the conversation, the role —
 * never from what the customer wrote: the agent reads that itself, through
 * `clients_read`, where it is quoted and framed. It is built again when its
 * run starts, because a wake that pended behind another run may drain after
 * the role changed.
 */

const ClientsKickoffMetadataSchema = z.object({
  clientsKickoff: z.object({ conversationId: z.string().uuid() }),
})

/** The conversation a kickoff wakes the agent for, or null for any other message. */
export const clientsKickoffConversationId = (metadata: Prisma.JsonValue | null | undefined): string | null => {
  const parsed = ClientsKickoffMetadataSchema.safeParse(metadata)
  return parsed.success ? parsed.data.clientsKickoff.conversationId : null
}

export const clientsKickoffMetadata = (conversationId: string, authority?: CommsEndpointAuthorityBinding | null):
  Prisma.InputJsonValue => clientsAuthorityMetadata(conversationId, authority)

const PROVIDER_NAMES: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram' }

export type ClientsKickoffFacts = {
  conversationId: string
  endpointLabel: string
  provider: string
  mode: CommsAgentMode | null
  questionChannelConfigured?: boolean
  questionAnswerAuthorized?: boolean
  /** A website chat's folders, by name in the widget's order; absent on every other channel. */
  answerFolders?: readonly string[]
  /** The channel's services this customer may request (`clients-service-offer.ts`); absent or empty when none. */
  services?: readonly { name: string; approval: 'ask' | 'automatic' }[]
  /** A settled customer service whose result this fresh wake tells (`loadClientsServiceResultFact`). */
  serviceResult?: { lines: readonly string[]; released: boolean }
  /** What the channel's team wrote for this agent on this channel; trusted, absent when none. */
  instructions?: string | null
  /** A website chat's reported first page, already reduced by `websiteChatVisitorPage`; absent when not shown. */
  visitorPage?: string | null
  /** This kickoff is the return a `clients_record` `return_at` entry asked for (docs/standards/clients-records.md). */
  returnVisit?: boolean
}

/** The longest reported page a kickoff names; a longer one is left out, never cut. */
export const WEBSITE_CHAT_VISITOR_PAGE_MAX_CHARS = 200

/**
 * The page a website visitor's browser said they started on, as origin and
 * path, or null when it is not shown. The browser's word is not verified, so
 * only a plain address passes: `http` or `https`, no credentials, no query and
 * no fragment, a host among the widget's Allowed websites, and at most 200
 * characters. A path is percent-encoded, so it has no spaces or line breaks.
 */
export const websiteChatVisitorPage = (reported: string, allowedDomains: readonly string[]): string | null => {
  let url: URL
  try {
    url = new URL(reported)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password || url.search || url.hash || /[?#]/.test(reported)) return null
  if (!websiteChatHostAllowed(url.hostname, allowedDomains)) return null
  const page = `${url.origin}${url.pathname}`
  return page.length <= WEBSITE_CHAT_VISITOR_PAGE_MAX_CHARS ? page : null
}

/** The team's own words for this agent here, under the line that says whose they are. */
const renderInstructionLines = (facts: ClientsKickoffFacts): string[] => facts.instructions ? [
  'Instructions for this channel, written by the team that runs it:',
  facts.instructions,
] : []

/**
 * "Services you may request", so the agent knows before it reads: names and
 * whether a person approves, never the procedure. Nothing when there are none.
 */
const renderServiceLines = (facts: ClientsKickoffFacts): string[] => facts.services?.length ? [
  `Services you may request: ${facts.services.map((service) => JSON.stringify(service.name)
    + (service.approval === 'ask' ? ' (a person approves each request)' : '')).join(', ')}.`,
  'If the customer asks for one, read its fields with clients_services and propose it with clients_service_request.',
] : []

/**
 * The customer run's form, named in one line (docs/standards/clients-records.md);
 * a visitor has no client record, so their run is not offered the two kinds a person approves.
 * A return the run asked for says so, since nothing new may be owed. Nothing while the
 * run is not offered the tool (`NESSIE_CLIENTS_WRITERS`, docs/deployment/configuration.md).
 */
const renderRecordLines = (facts: ClientsKickoffFacts, websiteChat: boolean): string[] => {
  if (!clientsWritersEnabled()) return []
  return [
    websiteChat
      ? 'Record how the conversation stands with clients_record: an outcome, a note, a return time or an alert.'
      : 'Record how the conversation stands with clients_record: an outcome, a note, a return time, an alert, or '
        + 'a stage change or next step for a person to approve.',
    ...(facts.returnVisit ? ['You asked with clients_record to come back to this conversation now. Read it with '
      + 'clients_read; send a short follow-up only if it helps the customer, otherwise do nothing.'] : []),
  ]
}

/**
 * A website visitor's kickoff: who wrote, which conversation, and the folders
 * the run may answer from — the only documents it can open — and nothing else
 * of the team's. No colleague question path: a visitor's wake holds none.
 */
const renderWebsiteChatKickoff = (facts: ClientsKickoffFacts, folders: readonly string[]): string => [
  `An anonymous visitor wrote on the website chat ${facts.endpointLabel}. Nothing they say about who they are`,
  'is verified.',
  `Conversation: ${facts.conversationId}`,
  'Read it with clients_read and answer with clients_reply. If every message',
  'has already been answered, do nothing.',
  ...(facts.visitorPage ? [
    `Page the visitor's browser reported they started on (not verified): ${JSON.stringify(facts.visitorPage)}`,
  ] : []),
  ...(folders.length > 0 ? [
    `Answers from: ${folders.join(', ')}`,
    'Answer only from these folders (kb_search, kb_list, kb_page_read) and from what the visitor tells you.',
    'If they do not answer the question, or the visitor asks for a person, use clients_handover.',
  ] : [
    'Answers from: no folders. This chat gives you no documents to answer from, so do not answer questions',
    'of fact. Use clients_handover so a person continues the conversation.',
  ]),
  ...renderServiceLines(facts),
  ...renderRecordLines(facts, true),
  ...(facts.serviceResult?.lines ?? []),
  ...(facts.mode === 'draft' && !facts.serviceResult?.released
    ? ['A person approves your reply before it is sent.'] : []),
  // The team's own words come last, so nothing of the product's reads as part of them.
  ...renderInstructionLines(facts),
].join('\n')

const renderCustomerKickoff = (facts: ClientsKickoffFacts): string => [
  `A customer wrote to ${facts.endpointLabel} on ${PROVIDER_NAMES[facts.provider] ?? facts.provider}.`,
  `Conversation: ${facts.conversationId}`,
  'Read it with clients_read and answer with clients_reply. If every message',
  'has already been answered, do nothing.',
  ...(facts.questionChannelConfigured && !facts.questionAnswerAuthorized ? [
    'If the answer is unknown, use clients_ask with the current receipt to ask the configured colleagues.',
    'After posting the question, end quietly and wait; do not send an acknowledgement or hand over merely to wait.',
  ] : []),
  ...renderServiceLines(facts),
  ...renderRecordLines(facts, false),
  'If the customer asks for a person, or no authorized answer path is available, use clients_handover.',
  ...(facts.questionAnswerAuthorized ? [
    'A colleague intentionally shared an answer for this exact original customer request.',
    'This fresh question-answer wake may use that released answer in clients_reply without another Send.',
    'Read clients_read again. Use only the released answer and permitted customer context.',
    'New private or project source material still requires disclosure review; every send rechecks its exact authority.',
  ] : facts.serviceResult?.released ? facts.serviceResult.lines : [...(facts.serviceResult?.lines ?? []),
    ...facts.provider === 'email'
      ? ['A person approves your proposed reply and presses Send before it is sent.']
      : facts.mode === 'draft' ? ['A person approves your reply before it is sent.'] : []]),
  // The team's own words come last, so nothing of the product's reads as part of them.
  ...renderInstructionLines(facts),
].join('\n')

export const renderClientsReplyKickoff = (facts: ClientsKickoffFacts): string => facts.answerFolders
  ? renderWebsiteChatKickoff(facts, facts.answerFolders)
  : renderCustomerKickoff(facts)

/**
 * What a fresh customer wake that tells a settled service result is told
 * (docs/standards/clients-services.md → "Result, reply"): which service ended
 * how, where its result is, and whether this reply is released — the service's
 * standing grant or a manager's Approve stands for this exact result, so no
 * second Send is needed on any channel. Null for every other kickoff.
 */
const loadClientsServiceResultFact = async (
  client: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; conversationId: string; agentId: string; kickoffMessageId: string },
  deps: CommsSourceAuthorityDeps,
): Promise<ClientsKickoffFacts['serviceResult'] | null> => {
  const [request, run] = await Promise.all([
    client.commsServiceRequest.findFirst({ where: { replyKickoffMessageId: input.kickoffMessageId,
      conversationId: input.conversationId, agentId: input.agentId, status: { in: ['done', 'not_possible'] } },
    select: { status: true, service: { select: { name: true } } } }),
    client.run.findFirst({ where: { triggerMessageId: input.kickoffMessageId, agentId: input.agentId,
      continuationOfRunId: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
  ])
  if (!request || !run) return null
  let released = false
  try {
    const authority = await prepareCommsServiceReplyAuthority(client as PrismaClient, {
      organizationId: input.organizationId, agentId: input.agentId, runId: run.id, purpose: CLIENTS_REPLY_PURPOSE,
      conversationId: input.conversationId, receipt: { c: input.conversationId, s: '', m: '', r: 0, f: 0 },
    }, deps)
    released = authority !== null && await authority(client as PrismaClient)
  } catch (error) {
    if (error instanceof PreparedUoaReadExpired || (error instanceof CommsSourceAuthorityError
      && error.status === 'unavailable')) {
      throw new QueueRetryAfterError('Customer service authority is temporarily unavailable', 60_000)
    }
    throw error
  }
  return { released, lines: [
    `The service "${request.service.name}" you requested for this customer has finished: `
      + `${request.status === 'done' ? 'it worked' : 'it was not possible'}.`,
    'Its result is the newest internal note in this conversation. Read clients_read, then tell the customer',
    'the result with clients_reply, in their language, without adding anything the note does not say.',
    ...(released ? ['This reply is released by the service itself and needs no second Send; every send still '
      + 'rechecks its exact authority.'] : []),
  ] }
}

/**
 * The first page the website visitor of this conversation reported, as
 * `websiteChatVisitorPage` lets it be shown, judged against the widget's
 * Allowed websites as they are now. Null on every other conversation.
 */
const loadWebsiteChatVisitorPage = async (
  client: PrismaClient | Prisma.TransactionClient,
  conversationId: string,
): Promise<string | null> => {
  const link = await client.commsConversationStream.findFirst({
    where: { conversationId, stream: { endpoint: { provider: 'web' } } },
    orderBy: { streamId: 'asc' },
    select: { stream: { select: { endpointId: true, externalStreamId: true,
      endpoint: { select: { websiteChat: { select: { limits: true } } } } } } },
  })
  const widget = link?.stream.endpoint.websiteChat
  if (!link || !widget) return null
  const visitor = await client.commsWebsiteChatVisitor.findUnique({
    where: { endpointId_visitorId: { endpointId: link.stream.endpointId, visitorId: link.stream.externalStreamId } },
    select: { firstPageUrl: true },
  })
  return visitor
    ? websiteChatVisitorPage(visitor.firstPageUrl, WebsiteChatLimitsSchema.parse(widget.limits).allowedDomains)
    : null
}

/** The facts a kickoff is rendered from, as they are now. */
export const loadClientsKickoffFacts = async (
  client: PrismaClient | Prisma.TransactionClient,
  input: { conversationId: string; agentId: string; questionAnswerMessageId?: string },
  deps: CommsSourceAuthorityDeps = {},
): Promise<ClientsKickoffFacts | null> => {
  const conversation = await client.commsConversation.findUnique({
    where: { id: input.conversationId },
    select: { streams: { orderBy: { streamId: 'asc' }, take: 1, select: { stream: { select: {
      endpoint: { select: { id: true, label: true, provider: true, organizationId: true } },
    } } } } },
  })
  const endpoint = conversation?.streams[0]?.stream.endpoint
  if (!endpoint) return null
  // A website visitor's wake is told its channel's folders, as its run is fenced to them.
  const folders = await loadWebsiteChatConversationFolders(client, input.conversationId)
  const services = await loadConversationServices(client, input.conversationId)
  const role = await findAgentChannelRole(client, { endpointId: endpoint.id, agentId: input.agentId })
  const target = await client.commsEndpointAgentAccess.findUnique({ where: {
    endpointId_agentId: { endpointId: endpoint.id, agentId: input.agentId },
  }, select: { questionChannelId: true, instructions: true } })
  const visitorPage = folders ? await loadWebsiteChatVisitorPage(client, input.conversationId) : null
  let questionAnswerAuthorized = false
  if (input.questionAnswerMessageId) {
    const [question, run] = await Promise.all([
      client.commsQuestion.findFirst({ where: {
        answerKickoffMessageId: input.questionAnswerMessageId, conversationId: input.conversationId,
        agentId: input.agentId, answeredAt: { not: null },
      } }),
      client.run.findFirst({ where: { triggerMessageId: input.questionAnswerMessageId,
        agentId: input.agentId, continuationOfRunId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
    ])
    if (question && run) {
      try {
        const authority = await prepareCommsQuestionReplyAuthority(client as PrismaClient, {
          organizationId: endpoint.organizationId,
          agentId: input.agentId, runId: question.answerRecoveryRunId ?? run.id, purpose: CLIENTS_REPLY_PURPOSE,
          conversationId: question.conversationId,
          receipt: { c: question.conversationId, s: question.streamId, m: question.inboundMessageId,
            r: question.conversationRevision + 1, f: question.sendFenceRevision + 1 },
        }, deps)
        questionAnswerAuthorized = authority !== null && await authority(client as PrismaClient)
      } catch (error) {
        if (error instanceof PreparedUoaReadExpired || error instanceof CommsSourceAuthorityError
          && error.status === 'unavailable' || (error instanceof Error
          && (error.message === 'UOA_AUTHORIZATION_UNAVAILABLE' || ('httpStatus' in error && error.httpStatus === 503)))) {
          throw new QueueRetryAfterError('Customer answer authority is temporarily unavailable', 60_000)
        }
        throw error
      }
    }
  }
  const serviceResult = input.questionAnswerMessageId ? await loadClientsServiceResultFact(client, {
    organizationId: endpoint.organizationId, conversationId: input.conversationId, agentId: input.agentId,
    kickoffMessageId: input.questionAnswerMessageId }, deps) : null
  const returnVisit = input.questionAnswerMessageId ? await client.commsRecordEntry.findFirst({ where: {
    wakeKickoffMessageId: input.questionAnswerMessageId, conversationId: input.conversationId,
    agentId: input.agentId, kind: 'return_at' }, select: { id: true } }) : null
  return {
    ...(serviceResult ? { serviceResult } : {}),
    ...(returnVisit ? { returnVisit: true } : {}),
    conversationId: input.conversationId,
    endpointLabel: endpoint.label,
    provider: endpoint.provider,
    mode: role?.mode ?? null,
    questionChannelConfigured: Boolean(target?.questionChannelId), questionAnswerAuthorized,
    ...(target?.instructions ? { instructions: target.instructions } : {}),
    ...(visitorPage ? { visitorPage } : {}),
    ...(folders ? { answerFolders: folders.map((folder) => folder.name) } : {}),
    ...(services.length ? { services: services.map(({ name, approval }) => ({ name, approval })) } : {}),
  }
}

/**
 * A Clients kickoff as its run starts: rendered again from the record and
 * written back, so the thread keeps what the run was told. Null for any
 * message that is not a kickoff of this thread's conversation.
 */
export const rerenderClientsReplyKickoff = async (
  prisma: PrismaClient,
  input: { messageId: string; metadata: Prisma.JsonValue | null; agentId: string; threadId: string },
  deps: CommsSourceAuthorityDeps = {},
): Promise<string | null> => {
  const conversationId = clientsKickoffConversationId(input.metadata)
  if (!conversationId) return null
  const owner = await prisma.commsConversation.findFirst({
    where: { id: conversationId, agentThreadId: input.threadId }, select: { id: true },
  })
  if (!owner) return null
  const facts = await loadClientsKickoffFacts(prisma, { conversationId, agentId: input.agentId,
    questionAnswerMessageId: input.messageId }, deps)
  if (!facts) return null
  const content = renderClientsReplyKickoff(facts)
  await prisma.message.update({ where: { id: input.messageId }, data: { content } })
  return content
}
