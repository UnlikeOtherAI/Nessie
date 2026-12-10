import { redactDetectedSecrets } from '@nessie/schemas'
import { Prisma } from '@prisma/client'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildViewerThreadWhere, canReadCommunicationAgent } from '@nessie/team-admin'
import { resolveAccessibleChannelIds, resolveActingMember, resolveEffectiveUserId } from './access.js'
import {
  recordMessageChannelRead,
  recordPrivateConversationMessageRead,
  UNRESTRICTED_MESSAGES_ONLY,
} from './message-search-basis.js'
import { requireConsumedSources } from './tool-message-basis.js'
import { buildMessageLink, truncate } from './tool-output.js'

export const MESSAGE_HISTORY_DEFAULT_LIMIT = 30
export const MESSAGE_HISTORY_MAX_LIMIT = 50
/**
 * A page is bounded twice: by rows and by characters per row. Fifty rows at
 * this length stay under the shared tool-result cap, so a page is never cut in
 * the middle and its cursor is never lost to truncation.
 */
const MESSAGE_HISTORY_MAX_CONTENT_CHARS = 500
const CARD_DETAIL_PAGE_CHARS = 4000

type MessageHistoryRow = {
  agent_id: string | null
  author_name: string | null
  channel_id: string
  channel_label: string
  channel_visibility: string
  channel_type?: string
  system_channel_type?: string | null
  content: string
  created_at: Date
  id: string
  metadata: unknown
  on_behalf_of_user_id: string | null
  role: string
  root_message_id: string | null
  thread_id: string
  user_id: string | null
}

type HistoryCursor = { createdAt: Date; id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const CURSOR_SEPARATOR = '|'

export const encodeHistoryCursor = (row: { created_at: Date; id: string }): string =>
  `${row.created_at.toISOString()}${CURSOR_SEPARATOR}${row.id}`

/** A cursor is only ever one this tool returned; anything else is refused, not guessed at. */
export const parseHistoryCursor = (value: string): HistoryCursor => {
  const [timestamp, id, ...rest] = value.trim().split(CURSOR_SEPARATOR)
  const createdAt = new Date(timestamp ?? '')
  if (rest.length > 0 || !id || !UUID.test(id) || Number.isNaN(createdAt.getTime())) {
    throw new Error('before must be the nextBefore value a previous message_history page returned.')
  }
  return { createdAt, id }
}

const parseCardRef = (ref: unknown): { id: string; offset: number } => {
  const [id, position, ...rest] = typeof ref === 'string' ? ref.split('/') : []
  const offset = Number(position ?? 0)
  if (!id || !UUID.test(id) || rest.length || (position !== undefined && !/^\d+$/.test(position))
    || !Number.isSafeInteger(offset)) throw new Error('Use the cardRef from the conversation or the last page.')
  return { id, offset }
}

const NOT_READABLE = 'That conversation is not one you can read.'

const THREAD_SELECT = {
  id: true, channelId: true, agentId: true, agent: { select: { visibility: true } },
} as const

type AdmittedThread = {
  agent: { visibility: string } | null
  agentId: string | null
  channelId: string
  id: string
  /** The person a settled card is re-admitted for; null when nobody is behind the run. */
  viewerUserId: string | null
}

/** A person's run: the conversation passes their own thread and agent visibility. */
const admitPersonThread = async (
  context: BuiltinToolRuntimeContext, threadId: string, channelId: string | null,
): Promise<AdmittedThread | null> => {
  const member = await resolveActingMember(context)
  const thread = await context.prisma.thread.findFirst({
    where: {
      id: threadId,
      ...buildViewerThreadWhere(member.userId, member.organizationId, member.teamId),
      ...(channelId ? { channelId } : {}),
    }, select: THREAD_SELECT,
  })
  if (!thread || !await canReadCommunicationAgent(context.prisma, member.actorContext,
    thread.agentId ?? context.agentId)) return null
  return { ...thread, viewerUserId: member.userId }
}

/**
 * A run with nobody behind it — a team-wide schedule, an event trigger, ticket
 * work — acts as the agent and has no person whose thread visibility could be
 * asked. It reaches a conversation only through the rooms its channel-page read
 * already reaches (`resolveAccessibleChannelIds`: the rooms it is bound to, in
 * the run's team, no Clients activity room), and in those only the room's own
 * threads and its own conversations: one with another agent is that agent's
 * and its person's, and nothing in the access model lets one agent read another
 * agent's conversation. A soft-deleted room is gone for every reader, and an
 * integrated dashboard chat and a mail conversation open only through their own
 * person-shaped access (the dashboard's, the mailbox's reader rule), which an
 * agent never passes, so all three are refused. The page read that follows,
 * with its row filters and provenance, is the one every other read takes.
 */
const admitAgentThread = async (
  context: BuiltinToolRuntimeContext, threadId: string, channelId: string | null,
): Promise<AdmittedThread | null> => {
  const reach = await resolveAccessibleChannelIds(context)
  const thread = await context.prisma.thread.findFirst({
    where: {
      id: threadId,
      channelId: { in: channelId ? reach.filter((id) => id === channelId) : reach },
      OR: [{ agentId: null }, { agentId: context.agentId }],
      emailConversation: { is: null },
      channel: { deletedAt: null, dashboardId: null },
    }, select: THREAD_SELECT,
  })
  return thread ? { ...thread, viewerUserId: null } : null
}

const resolveLimit = (value: unknown): number => {
  const parsed = Number(value)
  if (value === undefined || value === null || !Number.isFinite(parsed)) {
    return MESSAGE_HISTORY_DEFAULT_LIMIT
  }
  return Math.min(Math.max(Math.trunc(parsed), 1), MESSAGE_HISTORY_MAX_LIMIT)
}

/**
 * Read one conversation in order, newest first.
 *
 * Page reads return exactly the rows `message_search` may return — accessible
 * channels, soft-deleted and basis-carrying rows excluded — and the read owes
 * the run the same provenance. What differs is only that nothing has to be
 * guessed: the page is the conversation as it happened. An exact `threadId`
 * is admitted for the run's person by their own thread visibility, and for a
 * run with nobody behind it only inside the agent's page reach
 * (`admitAgentThread`); both refuse in the same words. Exact card reads
 * also check the run's current conversation admission, including its basis.
 */
export const runMessageHistoryTool = async (
  context: BuiltinToolRuntimeContext,
  input: {
    cardRef?: unknown
    before?: string; channelId?: string; limit?: unknown; mine?: boolean; threadId?: string
  },
): Promise<ToolExecutionResult> => {
  let channelId = input.channelId?.trim() || context.channel.id
  let threadId: string | null = null
  const card = input.cardRef === undefined ? null : parseCardRef(input.cardRef)
  if (card && (input.threadId || input.channelId || input.before || input.limit != null || input.mine)) {
    throw new Error('Use cardRef alone to reopen a card in this conversation.')
  }
  const requestedThread = card ? context.run.threadId : input.threadId
  if (requestedThread) {
    if (!UUID.test(requestedThread)) throw new Error('threadId must be a conversation id from agent_conversations_list.')
    const scopedChannelId = card || input.channelId ? channelId : null
    const thread = resolveEffectiveUserId(context)
      ? await admitPersonThread(context, requestedThread, scopedChannelId)
      : await admitAgentThread(context, requestedThread, scopedChannelId)
    if (!thread) throw new Error(NOT_READABLE)
    if (thread.agentId && thread.agent?.visibility === 'private') {
      requireConsumedSources(context).add({ scopeType: 'agent', scopeId: thread.agentId })
    }
    if (card) {
      // A settled card is re-admitted for the run's person (`run-setup.ts`);
      // a run with nobody behind it has no such admission, so it refuses.
      const content = thread.viewerUserId === null ? null : await context.runContext?.readSettledCard?.({
        messageId: card.id, threadId: thread.id, viewerUserId: thread.viewerUserId,
          consumedSources: requireConsumedSources(context),
      })
      if (content == null) throw new Error('That card is unavailable in this conversation.')
      // Scan the complete text before paging. A page boundary can split a credential.
      const safe = redactDetectedSecrets(content)
      let end = card.offset + CARD_DETAIL_PAGE_CHARS
      if (end < safe.length && /[\uD800-\uDBFF]/.test(safe.charAt(end - 1))) end--
      return {
        inputSummary: `cardRef=${input.cardRef}`,
        outputPreview: safe.slice(card.offset, end) + (end < safe.length ? `\nnextCardRef=${card.id}/${end}` : ''),
        toolName: 'message_history',
      }
    }
    threadId = thread.id
    channelId = thread.channelId
  }
  if (card) throw new Error('That card is unavailable in this conversation.')
  const take = resolveLimit(input.limit)
  const cursor = input.before?.trim() ? parseHistoryCursor(input.before) : null
  const inputSummary = [
    `channelId=${channelId}`,
    `limit=${take}`,
    ...(input.mine ? ['mine=true'] : []),
    ...(cursor ? [`before=${cursor.createdAt.toISOString()}`] : []),
  ].join(' ')

  const accessible = threadId ? [channelId] : await resolveAccessibleChannelIds(context)
  if (!accessible.includes(channelId)) {
    return {
      inputSummary,
      outputPreview: NOT_READABLE,
      toolName: 'message_history',
    }
  }

  // One row past the page decides whether a cursor is owed, so the last page
  // never promises an earlier one that is not there.
  const rows = await context.prisma.$queryRaw<MessageHistoryRow[]>(Prisma.sql`
    SELECT
      m."id",
      m."thread_id",
      m."root_message_id",
      c."id" AS channel_id,
      c."label" AS channel_label,
      c."visibility" AS channel_visibility,
      c."type" AS channel_type,
      c."system_channel_type",
      m."content",
      m."role",
      m."agent_id",
      m."metadata",
      m."on_behalf_of_user_id",
      m."user_id",
      m."created_at",
      COALESCE(u."display_name", a."name") AS author_name
    FROM "messages" m
    JOIN "threads" t ON t."id" = m."thread_id"
    JOIN "channels" c ON c."id" = t."channel_id"
    LEFT JOIN "users" u ON u."id" = m."user_id"
    LEFT JOIN "agents" a ON a."id" = m."agent_id"
    WHERE m."deleted_at" IS NULL
      AND t."channel_id" = ${channelId}::uuid
      ${threadId ? Prisma.sql`AND t."id" = ${threadId}::uuid` : Prisma.empty}
      AND ${UNRESTRICTED_MESSAGES_ONLY}
      ${input.mine ? Prisma.sql`AND m."agent_id" = ${context.agentId}::uuid` : Prisma.empty}
      ${cursor
        ? Prisma.sql`AND (m."created_at", m."id") < (${cursor.createdAt}::timestamp, ${cursor.id}::uuid)`
        : Prisma.empty}
    ORDER BY m."created_at" DESC, m."id" DESC
    LIMIT ${take + 1}
  `)

  const page = rows.slice(0, take).map((row) => ({
    ...row, channel_visibility: row.channel_type === 'dm' || row.system_channel_type
      ? 'private' : row.channel_visibility,
  }))
  recordMessageChannelRead(
    context,
    page.map((row) => ({ id: row.channel_id, visibility: row.channel_visibility })),
  )
  const sources = await context.prisma.messageDisclosureSource.findMany({
    where: { messageId: { in: page.map((row) => row.id) } },
    select: { messageId: true, sourceAuthorUserId: true, sourceChannelId: true },
  })
  const sourcesByMessage = new Map<string, typeof sources>()
  for (const source of sources) {
    const current = sourcesByMessage.get(source.messageId) ?? []
    current.push(source)
    sourcesByMessage.set(source.messageId, current)
  }
  recordPrivateConversationMessageRead(context, page.map((row) => ({
    agentId: row.agent_id,
    channelId: row.channel_id,
    channelVisibility: row.channel_visibility,
    disclosureSources: sourcesByMessage.get(row.id) ?? [],
    metadata: row.metadata,
    onBehalfOfUserId: row.on_behalf_of_user_id,
    role: row.role,
    userId: row.user_id,
  })))

  if (page.length === 0) {
    return {
      inputSummary,
      outputPreview: cursor ? 'No earlier messages.' : 'No messages in that conversation.',
      toolName: 'message_history',
    }
  }

  const lines = page.map((row, index) => [
    `${index + 1}. ${row.created_at.toISOString()} | ${row.author_name ?? 'Unknown'}`
      + `${row.agent_id === context.agentId ? ' (you)' : ''}`
      + `${row.root_message_id ? ' | in a reply thread' : ''}`
      + ` | messageId=${row.id}`,
    `   link=${buildMessageLink({
      channelId: row.channel_id,
      messageId: row.id,
      rootMessageId: row.root_message_id,
      threadId: row.thread_id,
    })}`,
    `   ${truncate(row.content.replace(/\s+/g, ' ').trim(), MESSAGE_HISTORY_MAX_CONTENT_CHARS)}`,
  ].join('\n'))

  const last = page.at(-1)
  const more = rows.length > take && last
    ? `nextBefore=${encodeHistoryCursor(last)}`
    : 'No earlier messages.'

  return {
    inputSummary,
    outputPreview: [
      `Messages in #${page[0]?.channel_label ?? ''}, newest first (${page.length})`,
      ...lines,
      more,
    ].join('\n'),
    toolName: 'message_history',
  }
}
