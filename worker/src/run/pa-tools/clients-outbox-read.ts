import { ClientsOutboxReadInputSchema, OutboxViewSchema, type OutboxView } from '@nessie/schemas'
import {
  listOutboxItems, outboxAgentReadableWhere, outboxItemPeople, outboxItemView, type OutboxItemRow,
} from '@nessie/team-admin'
import { z } from 'zod'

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

const CursorSchema = z.object({ v: OutboxViewSchema, o: z.number().int().min(0) }).strict()

const encodeCursor = (view: OutboxView, offset: number): string =>
  Buffer.from(JSON.stringify({ v: view, o: offset })).toString('base64url')

/** The offset a cursor of this list carries, or null for a malformed cursor or another list's. */
const decodeCursor = (value: string, view: OutboxView): number | null => {
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    return cursor.v === view ? cursor.o : null
  } catch {
    return null
  }
}

/** What became of the sent items: each message's delivery, and the latest customer message after it. */
const sentOutcomes = async (context: BuiltinToolRuntimeContext, rows: readonly OutboxItemRow[]) => {
  const messageIds = rows.flatMap((row) => row.messageId ? [row.messageId] : [])
  const conversationIds = [...new Set(rows.flatMap((row) => row.conversationId ? [row.conversationId] : []))]
  const [messages, inbound] = await Promise.all([
    messageIds.length ? context.prisma.commsMessage.findMany({ where: { id: { in: messageIds } },
      select: { id: true, deliveryState: true, deliveredAt: true, readAt: true } }) : [],
    conversationIds.length ? context.prisma.commsMessage.groupBy({ by: ['conversationId'],
      where: { conversationId: { in: conversationIds }, kind: 'inbound' }, _max: { occurredAt: true } }) : [],
  ])
  const latestInbound = new Map(inbound.map((row) => [row.conversationId, row._max.occurredAt]))
  return { messages: new Map(messages.map((message) => [message.id, message])), latestInbound }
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
  const view = args.view ?? 'with_agent'
  const offset = args.cursor ? decodeCursor(args.cursor, view) : 0
  if (offset === null) throw new Error('That cursor is not one this list gave you. Read again without it.')
  const channels = await agentClientChannels(context, 'read')
  const scope = { organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) }
  stampClientsRead(context, [{ teamId: scope.teamId }])
  const limit = args.limit ?? DEFAULT_LIMIT
  const { rows, truncated } = await listOutboxItems(context.prisma, scope, {
    view, ...(args.requestId ? { request: args.requestId } : {}),
    ...(args.conversationId ? { conversationId: args.conversationId } : {}),
  }, {
    readable: outboxAgentReadableWhere({ ...scope, agentId: context.agentId,
      endpointIds: channels.map((channel) => channel.endpointId) }),
    ...(args.since ? { since: new Date(args.since) } : {}),
    ...(args.until ? { until: new Date(args.until) } : {}),
    offset, limit,
  })
  if (rows.length === 0) return { outputPreview: `No Outbox messages are in ${view} on your Clients channels.` }
  const [names, outcomes] = await Promise.all([
    toolPersonReader(context)(outboxItemPeople(rows)),
    sentOutcomes(context, rows),
  ])
  const items = rows.map((row) => {
    // An agent never sends from the Outbox, so every item reads `canSend: false`.
    const item = outboxItemView(row, { names, sendable: new Set() })
    const message = row.messageId ? outcomes.messages.get(row.messageId) : undefined
    const after = row.conversationId ? outcomes.latestInbound.get(row.conversationId) : null
    return {
      ...item,
      ...(message ? { delivery: { state: message.deliveryState, deliveredAt: message.deliveredAt?.toISOString()
        ?? null, readAt: message.readAt?.toISOString() ?? null } } : {}),
      ...(row.sentAt ? { repliedAfter: Boolean(after && after.getTime() > row.sentAt.getTime()) } : {}),
    }
  })
  const nextCursor = truncated ? encodeCursor(view, offset + rows.length) : null
  return { outputPreview: `${JSON.stringify({ view, items, nextCursor })}\n${view === 'with_agent'
    ? 'Rewrite each one with clients_message_revise; the note says what the person wants changed.'
    : 'Read only: a person answers these in Clients › Outbox.'}` }
}
