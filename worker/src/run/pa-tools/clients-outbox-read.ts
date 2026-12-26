import {
  ClientsOutboxReadInputSchema,
  DEFAULT_SALES_STAGES,
  OutboxItemStatusSchema,
  outboxViewOfStatus,
  SalesStageListSchema,
  type OutboxViewCounts,
} from '@nessie/schemas'
import {
  loadOutboxItem, readOutboxToolHistory, listOutboxItems, outboxAgentReadableWhere,
  outboxItemPeople, outboxItemView, outboxPagePosition, outboxRevisionChannel,
  type OutboxItemRow,
} from '@nessie/team-admin'
import { decodeOutboxCursor, encodeOutboxCursor, type CursorFilters } from './clients-outbox-cursor.js'

import { clientsReadRefusal } from '../execute/clients-agent-access.js'
import { toolPersonReader } from '../person-displays.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { agentClientChannels, stampClientsRead } from './clients-conversations.js'

/*
 * `clients_outbox_read` (docs/standards/clients-outbox.md → "Agent tools"):
 * one Outbox list, through the person's own list function with the agent's
 * reader — the items on the channels it was added to, any role, and the
 * requests it made — so the two can never disagree on what a list holds. A
 * sent item says what became of it: its delivery state and whether the
 * person wrote back after it.
 */

const DEFAULT_LIMIT = 25

/** Delivery facts belong to the canonical message. Reply matches belong to the Outbox item. */
const sentOutcomes = async (context: BuiltinToolRuntimeContext, rows: readonly OutboxItemRow[]) => {
  const messageIds = rows.flatMap((row) => row.messageId ? [row.messageId] : [])
  const messages = messageIds.length ? await context.prisma.commsMessage.findMany({
    where: { id: { in: messageIds } }, select: { id: true, deliveryState: true, deliveredAt: true, readAt: true },
  }) : []
  return new Map(messages.map(message => [message.id, message]))
}

export const runClientsOutboxReadTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<{ outputPreview: string }> => {
  const confined = clientsReadRefusal(context.actorContext)
  if (confined) throw new Error(confined)
  const parsed = ClientsOutboxReadInputSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(`The read is not complete: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`)
  }
  const args = parsed.data
  const scope = { organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) }
  const view = args.view ?? (args.itemId || args.lifecycle ? undefined : 'with_agent')
  const filters: CursorFilters = { view: view ?? null, binding: [scope.organizationId, scope.teamId, context.agentId].join('.'),
    lifecycle: args.lifecycle ?? null, requestId: args.requestId ?? null,
    conversationId: args.conversationId ?? null, since: args.since ?? null, until: args.until ?? null }
  const after = args.cursor ? decodeOutboxCursor(args.cursor, filters) : undefined
  if (after === null) {
    throw new Error('The cursor is incomplete, was copied incorrectly or belongs to another list or other filters. '
      + 'Copy nextCursor exactly from the previous page of this read, or start again without a cursor.')
  }
  const channels = await agentClientChannels(context, 'read', true)
  const endpointIds = channels.map(channel => channel.endpointId)
  const readable = outboxAgentReadableWhere({ ...scope, agentId: context.agentId, endpointIds })
  stampClientsRead(context, [{ teamId: scope.teamId }])
  const limit = args.limit ?? DEFAULT_LIMIT
  if (args.itemId && (args.history || args.version)) {
    const result = await readOutboxToolHistory(context.prisma, args.itemId, readable, args, endpointIds)
    return { outputPreview: JSON.stringify(result) }
  }
  const { rows, truncated } = args.itemId
    ? { rows: [await loadOutboxItem(context.prisma, scope, args.itemId, readable, endpointIds)], truncated: false }
    : await listOutboxItems(context.prisma, scope, { view, lifecycle: args.lifecycle,
      request: args.requestId, conversationId: args.conversationId }, {
      readable, evidenceEndpointIds: endpointIds, ...(args.since ? { since: new Date(args.since) } : {}),
      ...(args.until ? { until: new Date(args.until) } : {}), ...(after ? { after } : {}), limit,
    })
  if (rows.length === 0) {
    const emptyHint = view === 'with_agent'
      ? ' If the person gave feedback in conversation rather than pressing Send back in the Outbox, read waiting drafts with view="to_review" (and requestId when checking one batch).'
      : ''
    return { outputPreview: `No Outbox messages are in ${view ?? args.lifecycle} on your Clients channels.${emptyHint}` }
  }
  const batchRequestIds = view === 'with_agent'
    ? [...new Set(rows.flatMap((row) => row.requestId ? [row.requestId] : []))]
    : []
  const batchGroupsPromise = batchRequestIds.length > 0 && typeof context.prisma.outboxItem?.groupBy === 'function'
    ? context.prisma.outboxItem.groupBy({
      by: ['requestId', 'status'],
      where: { AND: [readable, { requestId: { in: batchRequestIds } }] },
      _count: { _all: true },
    })
    : Promise.resolve([])
  const [names, outcomes, team, batchGroups] = await Promise.all([
    toolPersonReader(context)(outboxItemPeople(rows)), sentOutcomes(context, rows),
    context.prisma.team.findUniqueOrThrow({ where: { id: scope.teamId },
      select: { salesRulesVersion: true, salesStages: true } }),
    batchGroupsPromise,
  ])
  const emptyCounts = (): OutboxViewCounts => ({
    scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0,
  })
  const requestTitles = new Map(rows.flatMap((row) =>
    row.requestId ? [[row.requestId, row.request?.title ?? null] as const] : []))
  const requestCounts = new Map<string, OutboxViewCounts>()
  for (const group of batchGroups) {
    if (!group.requestId) continue
    const status = OutboxItemStatusSchema.safeParse(group.status)
    if (!status.success) continue
    const counts = requestCounts.get(group.requestId) ?? emptyCounts()
    counts[outboxViewOfStatus(status.data)] += group._count._all
    requestCounts.set(group.requestId, counts)
  }
  const requests = batchRequestIds.map((requestId) => ({
    requestId,
    requestTitle: requestTitles.get(requestId) ?? null,
    counts: requestCounts.get(requestId) ?? emptyCounts(),
  }))
  const rules = { version: team.salesRulesVersion,
    stages: SalesStageListSchema.parse(team.salesStages ?? DEFAULT_SALES_STAGES) }
  const drafts = rows.filter(row => row.request?.agentId === context.agentId
    && (row.status === 'with_agent' || row.status === 'to_review'))
  const [revisionChannel, writeChannels] = await Promise.all([
    outboxRevisionChannel(context.prisma, scope, drafts),
    drafts.length ? agentClientChannels(context, 'write', true) : [],
  ])
  const writable = new Set(writeChannels.map(channel => channel.endpointId))
  const editable = new Set(drafts.filter(row => writable.has(revisionChannel(row))).map(row => row.id))
  const items = rows.map((row) => {
    const item = outboxItemView(row, { answerable: editable, names, sendable: new Set() })
    const message = row.messageId ? outcomes.get(row.messageId) : undefined
    return {
      ...item,
      ...(message ? { delivery: { state: message.deliveryState, deliveredAt: message.deliveredAt?.toISOString()
        ?? null, readAt: message.readAt?.toISOString() ?? null } } : {}),
      ...(row.sentAt ? { repliedAfter: row.answeredByMessageId != null } : {}),
    }
  })
  const nextCursor = truncated
    ? encodeOutboxCursor(filters, outboxPagePosition(view, rows.at(-1)!, args.lifecycle)) : null
  const hasWaitingSiblings = requests.some((request) => request.counts.to_review > 0)
  const hasScheduledSiblings = requests.some((request) => request.counts.scheduled > 0)
  const withAgentHint = hasWaitingSiblings
    ? ' Other drafts from the same batch are still in to_review (see requests). If the note teaches a procedural or structural rule for outreach content, or asks to check the other messages in the batch, read them with clients_outbox_read (view="to_review", requestId, following nextCursor) and revise every affected draft with clients_message_revise and expectedRevision — and save durable procedural rules (memory_save kind="procedure" or your working record) for future outreach.'
    : ' If the note teaches a procedural or structural rule rather than a one-off change for one recipient, save that durable lesson (memory_save kind="procedure" or your working record) for future outreach.'
  const scheduledHint = hasScheduledSiblings
    ? ' Scheduled drafts in the batch cannot be revised until a person cancels their schedule.'
    : ''
  // Keep the position in the first part of a shortened preview.
  return { outputPreview: `${JSON.stringify({ view, nextCursor, items, rules, ...(requests.length ? { requests } : {}) })}\n${view === 'with_agent'
    ? `Rewrite each one with clients_message_revise; the note says what the person wants changed.${withAgentHint}${scheduledHint}`
    : 'Use clients_message_revise on editable drafts with their current revision. A person reviews them in the Outbox.'}` }
}
