import { isPrivateOutboxBinding, queueCursorBinding } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext, CommsConversationListQuery, CommsConversationListResponse, CommsLifecycleStage,
} from '@nessie/schemas'
import {
  commsConversationOrder, commsConversationsAfter, commsConversationWhere,
  decodeCommsConversationCursor, encodeCommsConversationCursor, resolveCommsConversationScope,
} from './conversation-query.js'
import { loadCommsSenderList } from './sender-list.js'
import { commsConversationSummary } from './conversation-summary.js'
import { loadConversationContacts } from './conversation-contacts.js'
import { loadCommsUnreadCounts } from './conversation-reads.js'
import { commsContactsInStage, commsLifecycleStage, inboxSalesBadges, loadCommsStageNames, readInboxSalesStages } from './conversation-stages.js'
import { commsConversationAutomation, loadCommsAutomationContext } from './automation.js'
import { loadCommsLatestDeliveries } from './latest-delivery.js'
import { loadCommsLatestMessages } from './message-preview.js'
import type { ContactServiceDeps } from './contacts/deps.js'
import type { CommsStagesReader } from './overview-lifecycle.js'

type ListResult = { state: 'ready'; value: CommsConversationListResponse }
  | { state: 'not_found' } | { state: 'invalid_cursor' } | { state: 'crm_unavailable' } | { state: 'lifecycle_unavailable' }

/**
 * Whether the viewer can handle every stream (team channel, replied private Outbox, or responder/manager grant).
 */
const handlesEvery = (
  endpoints: ReadonlyArray<{
    audience: string | null
    externalAccountId: string
    personalOwnerUserId: string | null
    grants: ReadonlyArray<{ role: string }>
  }>,
  actorUserId: string,
): boolean => endpoints.every((endpoint) => endpoint.audience === 'team'
  || (endpoint.audience === 'personal'
    ? isPrivateOutboxBinding(endpoint.externalAccountId) || endpoint.personalOwnerUserId === actorUserId
    : endpoint.grants.some((grant) => grant.role === 'responder' || grant.role === 'manager')))

/** Inbox list selection and enrichment, scoped before any CRM or message read. */
export const loadCommsConversationList = async ({ prisma, contacts, stages, actor, requestId, query }: {
  prisma: PrismaClient; contacts: ContactServiceDeps; stages: CommsStagesReader
  actor: AuthorizedActionContext; requestId: string; query: CommsConversationListQuery
}): Promise<ListResult> => {
  const sort = query.sort ?? 'waiting'
  const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
  if (!scope) return { state: 'not_found' }
  const binding = queueCursorBinding([scope.organizationId, scope.actorUserId, ...scope.teamIds], query)
  const cursor = query.cursor ? decodeCommsConversationCursor(query.cursor, sort, binding) : null
  if (query.cursor && !cursor) {
    return { state: 'invalid_cursor' }
  }
  // Start sales-stage resolution in parallel with conversation selection whenever
  // the query does not require validating a lifecycle filter before listing.
  const salesStagesPromise = query.stage && !query.lifecycle
    ? Promise.resolve(null)
    : readInboxSalesStages(prisma, scope)
  let salesStages: Awaited<typeof salesStagesPromise> = null
  if (query.lifecycle) {
    salesStages = await salesStagesPromise
    if (!salesStages) return { state: 'lifecycle_unavailable' }
  }
  let where = commsConversationWhere(scope, query)
  if (query.stage) {
    // A stage lives in the CRM: it narrows to the contacts it holds there,
    // among those the rest of the criteria reach.
    const contactIds = await commsContactsInStage(contacts, actor, where, query.stage)
    if (contactIds === 'unavailable') {
      return { state: 'crm_unavailable' }
    }
    where = commsConversationWhere(scope, { ...query, contactIds })
  }
  const senderPage = query.groupBy && !query.lifecycle
    ? await loadCommsSenderList(prisma, where, sort, query.cursor, binding) : null
  const senderIds = senderPage?.groups.map((group) => group.anchorId)
  if (senderIds && senderIds.length === 0) {
    await salesStagesPromise
    return { state: 'ready', value: { conversations: [] } }
  }
  const [rows, resolvedSalesStages] = await Promise.all([
    prisma.commsConversation.findMany({
      where: senderIds ? { AND: [where, { id: { in: senderIds } }] }
        : cursor ? { AND: [where, commsConversationsAfter(cursor)] } : where,
      include: { streams: { include: { stream: { include: {
        endpoint: { select: {
          provider: true, audience: true, externalAccountId: true, personalOwnerUserId: true, roomChannelId: true,
          grants: { where: { userId: actor.actor.actorId }, select: { role: true } },
        } },
      } } } } },
      orderBy: commsConversationOrder(sort),
      take: 51,
    }),
    query.lifecycle ? Promise.resolve(salesStages) : salesStagesPromise,
  ])
  salesStages = resolvedSalesStages
  if (rows.length === 0) {
    return { state: 'ready', value: { conversations: [] } }
  }

  const page = senderPage ? senderPage.groups.flatMap((group) => rows.filter((row) => row.id === group.anchorId))
    : rows.slice(0, 50)
  // Independent CRM and database reads start together. Delivery ticks alone
  // depend on the latest-message read, so chain them there, beside the rest.
  const [users, messageFacts, automation, unread, rowContacts, stageNames, salesBadges] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: page.flatMap((row) => row.assignedUserId ? [row.assignedUserId] : []) } },
      select: { id: true, displayName: true },
    }),
    loadCommsLatestMessages(prisma, page.map((row) => row.id)).then(async (messages) => ({
      messages, deliveries: await loadCommsLatestDeliveries(prisma, messages),
    })),
    loadCommsAutomationContext(prisma, {
      endpointIds: page.flatMap((row) => row.streams.map(({ stream }) => stream.endpointId)),
      threadIds: page.flatMap((row) => row.agentThreadId ? [row.agentThreadId] : []),
    }),
    loadCommsUnreadCounts(prisma, senderPage?.groups.flatMap((group) => group.conversationIds)
      ?? page.map((row) => row.id), actor.actor.actorId),
    loadConversationContacts(contacts, actor, page),
    salesStages || page.length === 0 ? new Map<string, Map<string, CommsLifecycleStage>>()
      : loadCommsStageNames(stages, actor, requestId, scope.teamIds),
    salesStages ? inboxSalesBadges(prisma, scope, salesStages, page.map(row => row.id), query.lifecycle) : null,
  ])
  const { messages: latestMessages, deliveries: latestDeliveries } = messageFacts
  const labels = new Map(users.map((user) => [user.id, user.displayName]))
  const last = page.at(-1)
  return { state: 'ready', value: {
    conversations: page.map((row) => {
      const contact = rowContacts.get(row.id) ?? null
      const group = senderPage?.groups.find((item) => item.anchorId === row.id)
      return { ...commsConversationSummary(
        row,
        row.assignedUserId ? labels.get(row.assignedUserId) ?? null : null,
        { message: latestMessages.get(row.id) ?? null, delivery: latestDeliveries.get(row.id) ?? null },
        contact,
        commsConversationAutomation(row, automation,
          handlesEvery(row.streams.map(({ stream }) => stream.endpoint), actor.actor.actorId)),
        {
          unreadCount: group ? group.conversationIds.reduce((sum, id) => sum + (unread.get(id) ?? 0), 0)
            : unread.get(row.id) ?? 0,
          lifecycle: salesBadges ? salesBadges.get(row.id) ?? null
            : contact ? commsLifecycleStage(stageNames.get(contact.teamId), contact.stage) : null,
        },
      ), ...(group ? { senderIdentityId: group.identityId, conversationCount: group.conversationIds.length,
        endpointCount: group.endpointIds.length, latestMessageAt: group.latestMessageAt?.toISOString() ?? null,
        oldestNeedsReplyAt: group.oldestNeedsReplyAt?.toISOString() ?? null } : {}) }
    }),
    ...(senderPage?.nextCursor ? { nextCursor: senderPage.nextCursor } : {}),
    ...(!senderPage && rows.length > 50 && last
      ? { nextCursor: encodeCommsConversationCursor(sort, last, binding) } : {}),
  } }
}
