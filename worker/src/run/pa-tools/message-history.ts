import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveAccessibleChannelIds } from './access.js'
import {
  privateAgentIdsOf,
  readableThreads,
  resolveRunThreadReader,
  runReaderKey,
  type ReadableThread,
} from './message-thread-reader.js'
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

/**
 * What one `nextBefore` continues, and nothing else: the reader the run reads
 * as (`runReaderKey`), the exact room or thread, and `mine`. The cursor is
 * sealed with the run's own key, as every tool cursor is (the entity-search
 * continuation's `sealOpaqueCursor`), so one handed out in another run, room,
 * thread or read is refused rather than moving this read's window.
 */
export type HistoryCursorScope = { reader: string; channelId: string; threadId: string | null; mine: boolean }

const historyCursorCodec = (runId: string) => ({
  prefix: 'mh1.', keyPurpose: 'nessie.message-history-cursor.v1\0', secret: runId,
})

const SealedHistoryCursorSchema = z.object({
  reader: z.string(), channelId: z.string(), threadId: z.string().nullable(), mine: z.boolean(),
  createdAt: z.string(), id: z.string(),
}).strict()

const CURSOR_REFUSED = 'before must be the nextBefore value the previous page of this same read returned.'

export const encodeHistoryCursor = (
  runId: string, scope: HistoryCursorScope, row: { created_at: Date; id: string },
): string => sealOpaqueCursor(historyCursorCodec(runId), {
  ...scope, createdAt: row.created_at.toISOString(), id: row.id,
})

/** A cursor is only ever one this tool returned for this same read; anything else is refused, not guessed at. */
export const parseHistoryCursor = (runId: string, scope: HistoryCursorScope, value: string): HistoryCursor => {
  let sealed: z.infer<typeof SealedHistoryCursorSchema>
  try {
    sealed = SealedHistoryCursorSchema.parse(openOpaqueCursor(historyCursorCodec(runId), value.trim()))
  } catch {
    throw new Error(CURSOR_REFUSED)
  }
  const createdAt = new Date(sealed.createdAt)
  if (sealed.reader !== scope.reader || sealed.channelId !== scope.channelId || sealed.threadId !== scope.threadId
    || sealed.mine !== scope.mine || !UUID.test(sealed.id) || Number.isNaN(createdAt.getTime())) {
    throw new Error(CURSOR_REFUSED)
  }
  return { createdAt, id: sealed.id }
}

const parseCardRef = (ref: unknown): { id: string; offset: number } => {
  const [id, position, ...rest] = typeof ref === 'string' ? ref.split('/') : []
  const offset = Number(position ?? 0)
  if (!id || !UUID.test(id) || rest.length || (position !== undefined && !/^\d+$/.test(position))
    || !Number.isSafeInteger(offset)) throw new Error('Use the cardRef from the conversation or the last page.')
  return { id, offset }
}

const NOT_READABLE = 'That conversation is not one you can read.'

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
 * guessed: the page is the conversation as it happened. A page and an exact
 * `threadId` read the same threads (the message thread rule): a person by
 * their own thread and agent visibility, a run with nobody behind it inside
 * the agent's page reach. A page filters them in its query, before the limit,
 * so a thread the reader may not see never takes a slot or moves the cursor.
 * Exact card reads apply the same unrestricted-message rule and check the
 * run's current conversation admission.
 */
export const runMessageHistoryTool = async (
  context: BuiltinToolRuntimeContext,
  input: {
    cardRef?: unknown
    before?: string; channelId?: string; limit?: unknown; mine?: boolean; threadId?: string
  },
): Promise<ToolExecutionResult> => {
  let channelId = input.channelId?.trim() || context.channel.id
  // The threads this read may return; a page resolves them for its room below.
  let threads: ReadableThread[] | null = null
  const card = input.cardRef === undefined ? null : parseCardRef(input.cardRef)
  if (card && (input.threadId || input.channelId || input.before || input.limit != null || input.mine)) {
    throw new Error('Use cardRef alone to reopen a card in this conversation.')
  }
  const requestedThread = card ? context.run.threadId : input.threadId
  if (requestedThread) {
    if (!UUID.test(requestedThread)) throw new Error('threadId must be a conversation id from agent_conversations_list.')
    const reader = await resolveRunThreadReader(context)
    const [thread] = await readableThreads(context, reader, {
      id: requestedThread, ...(card || input.channelId ? { channelId } : {}),
    })
    if (!thread) throw new Error(NOT_READABLE)
    for (const agentId of privateAgentIdsOf([thread])) {
      requireConsumedSources(context).add({ scopeType: 'agent', scopeId: agentId })
    }
    if (card) {
      // A settled card is re-admitted for the run's person (`run-setup.ts`);
      // a run with nobody behind it has no such admission, so it refuses.
      const content = reader.kind === 'agent' ? null : await context.runContext?.readSettledCard?.({
        messageId: card.id, threadId: thread.id, viewerUserId: reader.userId,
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
    threads = [thread]
    channelId = thread.channelId
  }
  if (card) throw new Error('That card is unavailable in this conversation.')
  const take = resolveLimit(input.limit)
  const cursorScope: HistoryCursorScope = {
    reader: runReaderKey(context), channelId, threadId: requestedThread ?? null, mine: input.mine === true,
  }
  const cursor = input.before?.trim() ? parseHistoryCursor(context.run.id, cursorScope, input.before) : null
  const inputSummary = [
    `channelId=${channelId}`,
    `limit=${take}`,
    ...(input.mine ? ['mine=true'] : []),
    ...(cursor ? [`before=${cursor.createdAt.toISOString()}`] : []),
  ].join(' ')

  if (!threads) {
    const reach = await resolveAccessibleChannelIds(context)
    // A room with no thread this reader may read is refused like one out of reach.
    threads = reach.includes(channelId)
      ? await readableThreads(context, await resolveRunThreadReader(context, reach), { channelId })
      : []
  }
  if (threads.length === 0) {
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
      AND t."id" = ANY(${threads.map((thread) => thread.id)}::uuid[])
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
  const onPage = new Set(page.map((row) => row.thread_id))
  for (const agentId of privateAgentIdsOf(threads.filter((thread) => onPage.has(thread.id)))) {
    requireConsumedSources(context).add({ scopeType: 'agent', scopeId: agentId })
  }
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
    ? `nextBefore=${encodeHistoryCursor(context.run.id, cursorScope, last)}`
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
