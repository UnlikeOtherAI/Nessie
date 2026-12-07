import { ClientsOutboxReadInputSchema, DEFAULT_SALES_STAGES, SalesStageListSchema } from '@nessie/schemas'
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
    throw new Error('That cursor is not one this read gave you: it belongs to another list or other filters. '
      + 'Read again without it.')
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
  if (rows.length === 0) return { outputPreview: `No Outbox messages are in ${view ?? args.lifecycle} on your Clients channels.` }
  const [names, outcomes, team] = await Promise.all([
    toolPersonReader(context)(outboxItemPeople(rows)), sentOutcomes(context, rows),
    context.prisma.team.findUniqueOrThrow({ where: { id: scope.teamId },
      select: { salesRulesVersion: true, salesStages: true } }),
  ])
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
  return { outputPreview: `${JSON.stringify({ view, items, nextCursor, rules })}\n${view === 'with_agent'
    ? 'Rewrite each one with clients_message_revise; the note says what the person wants changed.'
    : 'Use clients_message_revise on editable drafts with their current revision. A person reviews them in the Outbox.'}` }
}
