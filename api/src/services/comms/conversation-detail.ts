import {
  CommsConversationDetailSchema,
  NessieSupportProvenanceSchema,
  type AuthorizedActionContext,
  type NessieSupportReporter,
} from '@nessie/schemas'
import {
  commsReplyLimit, commsReplyWindow, latestOutboxReplyAnchor, readNessieSupportReporter,
  UoaRosterRejectedError, UoaRosterUnavailableError,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import type { loadCommsConversationAccess } from './access.js'
import { commsConversationAutomation, loadCommsAutomationContext } from './automation.js'
import type { ContactServiceDeps } from './contacts/deps.js'
import { loadContactSummaries } from './contacts/read.js'
import { evaluateSuggestionsForContact } from './contacts/suggestions.js'
import { loadConversationContacts } from './conversation-contacts.js'
import { resolveCommsConversationScope } from './conversation-query.js'
import { loadCommsUnreadCounts } from './conversation-reads.js'
import { commsLifecycleStage, inboxSalesBadges, loadCommsStageNames, readInboxSalesStages } from './conversation-stages.js'
import { commsConversationSummary } from './conversation-summary.js'
import { loadCommsLatestDeliveries } from './latest-delivery.js'
import { loadCommsLatestMessages } from './message-preview.js'
import { loadCommsMessagePage } from './message-page.js'
import type { CommsStagesReader } from './overview-lifecycle.js'
import { conversationTranslationState } from './translation.js'

/** The Nessie Support reporters behind these streams: who, from which team and company, and with what. */
const loadNessieSupportReporters = async (
  prisma: PrismaClient,
  streamIds: string[],
): Promise<Map<string, NessieSupportReporter>> => {
  if (streamIds.length === 0) return new Map()
  const links = await prisma.commsNessieSupportLink.findMany({
    where: { streamId: { in: streamIds } },
    select: { streamId: true, sourceOrganizationId: true, sourceTeamId: true, sourceUserId: true, uoaSubject: true,
      provenance: true, endpoint: { select: { teamId: true } } },
  })
  return new Map(await Promise.all(links.map(async (link) => {
    const identity = await readNessieSupportReporter(prisma, link.endpoint.teamId, link).catch((error: unknown) => {
      if (!(error instanceof UoaRosterRejectedError || error instanceof UoaRosterUnavailableError)) throw error
      return { name: null, email: null, teamName: null, organizationName: null }
    })
    return [link.streamId, {
      ...identity, provenance: NessieSupportProvenanceSchema.safeParse(link.provenance).data ?? null,
    }] as const
  })))
}

/** Build the reader from an admitted conversation without writing its read marker. */
export const loadCommsConversationDetail = async ({
  prisma, actor, access, contacts, stages, requestId, before, humanAgentTag, evaluateSuggestions,
}: {
  prisma: PrismaClient
  actor: AuthorizedActionContext
  access: NonNullable<Awaited<ReturnType<typeof loadCommsConversationAccess>>>
  contacts: ContactServiceDeps
  stages: CommsStagesReader
  requestId: string
  before?: Parameters<typeof loadCommsMessagePage>[2]
  humanAgentTag: boolean
  evaluateSuggestions?: true
}) => {
  const { conversation, permissions } = access
  const teamId = conversation.streams[0]?.stream.endpoint.teamId
  const [user, messagePage, latestMessages, lastInbound, automation, unread, translation, anchors] =
    await Promise.all([
    conversation.assignedUserId
      ? prisma.user.findUnique({
        where: { id: conversation.assignedUserId },
        select: { displayName: true },
      }) : null,
    loadCommsMessagePage(prisma, conversation, before, actor.tenant.teamId),
    loadCommsLatestMessages(prisma, [conversation.id]),
    prisma.commsMessage.groupBy({
      by: ['streamId'],
      where: { conversationId: conversation.id, kind: 'inbound' },
      _max: { occurredAt: true },
    }),
    loadCommsAutomationContext(prisma, {
      endpointIds: conversation.streams.map(({ stream }) => stream.endpointId),
      threadIds: conversation.agentThreadId ? [conversation.agentThreadId] : [],
    }),
    loadCommsUnreadCounts(prisma, [conversation.id], actor.actor.actorId),
    teamId ? conversationTranslationState(prisma, {
      conversationId: conversation.id,
      teamId,
      userId: actor.actor.actorId,
    }) : Promise.resolve({
      mode: 'inherit' as const,
      targetLanguage: null,
      active: false,
      available: false,
    }),
    Promise.all(permissions.canReply ? conversation.streams.map(async ({ stream }) => {
      const channel = stream.endpoint.provider
      const anchor = channel === 'email' || channel === 'sms' || channel === 'apple_business'
        ? await latestOutboxReplyAnchor(prisma, conversation.id, stream.id, channel) : null
      return [stream.id, anchor?.replyClaimId ? null : anchor?.id ?? null] as const
    }) : []),
  ])
  const anchorByStream = new Map(anchors)
  const reporters = await loadNessieSupportReporters(prisma,
    conversation.streams.flatMap(({ stream }) => stream.endpoint.provider === 'nessie' ? [stream.id] : []))
  const lastInboundAt = new Map(lastInbound.map((row) => [row.streamId, row._max.occurredAt]))
  const latestDeliveries = await loadCommsLatestDeliveries(prisma, latestMessages)
  const now = new Date()
  const contactRef = (await loadConversationContacts(contacts, actor, [conversation])).get(conversation.id) ?? null
  // Opening the conversation's customer panel is one of the reads that
  // evaluates CRM evidence and asks the judge (suggestions.md §2).
  const contactRow = contactRef
    ? await prisma.commsContact.findUnique({ where: { id: contactRef.id } }) : null
  const scope = await resolveCommsConversationScope(prisma, actor)
  if (evaluateSuggestions && contactRow && !contactRow.mergedIntoId) {
    await evaluateSuggestionsForContact(contacts, actor, contactRow)
  }
  const contact = contactRow && scope
    ? (await loadContactSummaries(contacts, actor, [contactRow], scope)).get(contactRow.id) ?? null : null
  const clientLanguagePolicy = contactRow
    ? await prisma.commsContactLanguagePolicy.findUnique({ where: { contactId: contactRow.id } })
    : null
  const salesStages = scope && await readInboxSalesStages(prisma, scope)
  const salesBadges = scope && salesStages && await inboxSalesBadges(prisma, scope, salesStages, [conversation.id])
  const stageNames = !salesStages && contactRef?.stage
    ? await loadCommsStageNames(stages, actor, requestId, [contactRef.teamId]) : null
  const summaryConversation = { ...conversation, streams: conversation.streams.map((entry) => ({
    ...entry,
    stream: {
      ...entry.stream, customerDisplayName: reporters.get(entry.stream.id)?.name ?? entry.stream.customerDisplayName,
    },
  })) }
  return CommsConversationDetailSchema.parse({
    conversation: {
      ...commsConversationSummary(
        summaryConversation, user?.displayName ?? null, {
          message: latestMessages.get(conversation.id) ?? null,
          delivery: latestDeliveries.get(conversation.id) ?? null,
        }, contactRef,
        commsConversationAutomation(conversation, automation, permissions.canClaim),
        {
          unreadCount: unread.get(conversation.id) ?? 0,
          lifecycle: salesBadges ? salesBadges.get(conversation.id) ?? null
            : contactRef ? commsLifecycleStage(stageNames?.get(contactRef.teamId), contactRef.stage) : null,
        },
      ),
      sendFenceRevision: conversation.sendFenceRevision,
      permissions,
      // The window is the viewer's: a person, who may use Human Agent's
      // 7 days where the deployment holds it. Email has neither window nor limit.
      streams: conversation.streams.map(({ stream }) => ({
        id: stream.id,
        endpointId: stream.endpointId,
        subject: stream.subject,
        outboxReplyAnchorId: anchorByStream.get(stream.id) ?? null,
        customerAddress: stream.customerAddress,
        identityId: stream.identityId,
        provider: stream.endpoint.provider,
        customerDisplayName: reporters.get(stream.id)?.name ?? stream.customerDisplayName,
        replyWindow: stream.endpoint.provider === 'apple_business' && stream.appleClosedAt
          ? { state: 'closed' as const, closesAt: null, extended: false } : commsReplyWindow({
          provider: stream.endpoint.provider,
          lastInboundAt: lastInboundAt.get(stream.id) ?? null,
          author: 'person',
          humanAgentTag,
          now,
        }),
        replyLimit: commsReplyLimit(stream.endpoint.provider),
        nessieSupport: reporters.get(stream.id) ?? null,
      })),
      contact,
    },
    messages: messagePage.messages,
    translation,
    clientLanguagePolicy: clientLanguagePolicy ? {
      languages: clientLanguagePolicy.languages,
      preferredLanguage: clientLanguagePolicy.preferredLanguage,
      handling: clientLanguagePolicy.handling,
      revision: clientLanguagePolicy.revision,
    } : null,
    ...(messagePage.nextCursor ? { nextMessagesCursor: messagePage.nextCursor } : {}),
  })
}
