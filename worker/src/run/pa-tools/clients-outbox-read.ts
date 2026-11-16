import { ClientsOutboxReadInputSchema, OutboxViewSchema, type OutboxView } from '@nessie/schemas'
import {
  listOutboxItems, outboxAgentReadableWhere, outboxItemPeople, outboxItemView, outboxPagePosition,
  type OutboxItemRow, type OutboxPagePosition,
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

/** What a cursor was issued for: the list and every filter of the read that gave it. */
export type CursorFilters = { view: OutboxView; requestId: string | null; conversationId: string | null
  since: string | null; until: string | null }

/**
 * A page resumes after the last item's own list time and id (a keyset), so an
 * item moving to another list never shifts the next page. The cursor names
 * the filters it was given for; another read's filters refuse it.
 */
const CursorSchema = z.object({
  f: z.object({ view: OutboxViewSchema, requestId: z.string().nullable(), conversationId: z.string().nullable(),
    since: z.string().nullable(), until: z.string().nullable() }).strict(),
  at: z.string().datetime().nullable(), id: z.string().uuid(),
}).strict()

const sameFilters = (left: CursorFilters, right: CursorFilters): boolean =>
  left.view === right.view && left.requestId === right.requestId && left.conversationId === right.conversationId
  && left.since === right.since && left.until === right.until

export const encodeOutboxCursor = (filters: CursorFilters, position: OutboxPagePosition): string =>
  Buffer.from(JSON.stringify({ f: filters, at: position.at?.toISOString() ?? null, id: position.id }))
    .toString('base64url')

/** Where a cursor of exactly this read resumes, or null for a malformed cursor or another read's. */
export const decodeOutboxCursor = (value: string, filters: CursorFilters): OutboxPagePosition | null => {
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    return sameFilters(cursor.f, filters) ? { at: cursor.at ? new Date(cursor.at) : null, id: cursor.id } : null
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
  const filters: CursorFilters = { view, requestId: args.requestId ?? null,
    conversationId: args.conversationId ?? null, since: args.since ?? null, until: args.until ?? null }
  const after = args.cursor ? decodeOutboxCursor(args.cursor, filters) : undefined
  if (after === null) {
    throw new Error('That cursor is not one this read gave you: it belongs to another list or other filters. '
      + 'Read again without it.')
  }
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
    ...(after ? { after } : {}), limit,
  })
  if (rows.length === 0) return { outputPreview: `No Outbox messages are in ${view} on your Clients channels.` }
  const [names, outcomes] = await Promise.all([
    toolPersonReader(context)(outboxItemPeople(rows)),
    sentOutcomes(context, rows),
  ])
  const items = rows.map((row) => {
    // An agent never sends or answers from the Outbox, so every item reads `canSend` false and carries no `canChange`.
    const item = outboxItemView(row, { answerable: new Set(), names, sendable: new Set() })
    const message = row.messageId ? outcomes.messages.get(row.messageId) : undefined
    const after = row.conversationId ? outcomes.latestInbound.get(row.conversationId) : null
    return {
      ...item,
      ...(message ? { delivery: { state: message.deliveryState, deliveredAt: message.deliveredAt?.toISOString()
        ?? null, readAt: message.readAt?.toISOString() ?? null } } : {}),
      ...(row.sentAt ? { repliedAfter: Boolean(after && after.getTime() > row.sentAt.getTime()) } : {}),
    }
  })
  const nextCursor = truncated ? encodeOutboxCursor(filters, outboxPagePosition(view, rows.at(-1)!)) : null
  return { outputPreview: `${JSON.stringify({ view, items, nextCursor })}\n${view === 'with_agent'
    ? 'Rewrite each one with clients_message_revise; the note says what the person wants changed.'
    : 'Read only: a person answers these in Clients › Outbox.'}` }
}
