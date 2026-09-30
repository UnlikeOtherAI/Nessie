import { Prisma, type PrismaClient } from '@prisma/client'
import { buildPage, decodeKeysetCursor, parseAgentId, parseChannelId, parseThreadId,
  parseUserId, resolvePageLimit, type AgentConversationRecord, type PaginationMeta,
  type UoaSessionIdentity } from '@nessie/schemas'
import { buildConversationSearchWhere, normalizeConversationSearch } from './agent-conversation-search.js'
import { loadLastMessageAtByThread, loadUnreadCountsByThread } from './channel-records.js'
import { AGENT_CONVERSATION_CANDIDATE_LIMIT, DEFAULT_CONVERSATION_TITLE,
  buildAgentConversationWhere, buildViewerThreadWhere } from './agent-conversation-access.js'
import { isAgentVisibleForConversations } from './agent-conversation-lifecycle.js'
import { loadActiveRuns, loadLastMessagePreviews, loadLastRunOutcomes,
  type ConversationScope } from './agent-conversation-activity.js'

export { AGENT_CONVERSATION_CANDIDATE_LIMIT, DEFAULT_CONVERSATION_TITLE,
  buildAgentConversationWhere, buildViewerThreadWhere } from './agent-conversation-access.js'
export { loadRunProgressLine } from './agent-conversation-activity.js'
export { startAgentConversation, renameThreadForUser,
  type StartAgentConversationOutcome, type RenameThreadOutcome } from './agent-conversation-lifecycle.js'

/** List and single-record projections share the same original-person read. */
const conversationThreadSelect = {
  id: true,
  agentId: true,
  title: true,
  startedByUserId: true,
  createdAt: true,
  channel: {
    select: {
      id: true,
      label: true,
      type: true,
      systemChannelType: true,
      project: { select: { channelRoot: true, name: true } },
      agentBindings: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { agentId: true, principalUserId: true },
      },
    },
  },
} satisfies Prisma.ThreadSelect

type ConversationThreadRow = Prisma.ThreadGetPayload<{ select: typeof conversationThreadSelect }>

/**
 * The agent a General thread is listed under when nobody asked for one.
 *
 * A conversation names its agent; a General row borrows one from the room's
 * bindings, oldest first so the answer is the same on every read. A presence
 * binding placed by somebody else is not this viewer's. Inside an agent's own
 * list the requested agent wins over this — see `buildConversationRecords`.
 */
const resolveGeneralThreadAgentId = (
  row: ConversationThreadRow,
  userId: string,
): string | null =>
  row.channel.agentBindings.find(
    (binding) => binding.principalUserId === null || binding.principalUserId === userId,
  )?.agentId ?? null

/**
 * One projection for the list and for the single read, so a card and the row
 * that opened it can never disagree about what a conversation is.
 */
const buildConversationRecords = async (
  prisma: PrismaClient,
  input: {
    /**
     * The agent whose list this is, when the read had one. A General row is
     * listed under the agent that was asked for — it is in *that* agent's list
     * because that agent is bound to the room — and its active run and last
     * outcome are that agent's too. Absent for a single conversation read,
     * where nobody named an agent and the oldest binding is the only answer.
     */
    agentId?: string | undefined
    /** Precomputed by the list, which already needed it to order the page. */
    lastActivityByThread?: Map<string, string>
    organizationId: string
    rows: ConversationThreadRow[]
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<AgentConversationRecord[]> => {
  // Which agent each row belongs to is settled before anything is loaded,
  // because it decides which runs are the row's own.
  const scoped = input.rows.flatMap((row) => {
    const agentId =
      row.agentId ?? input.agentId ?? resolveGeneralThreadAgentId(row, input.userId)
    // A General thread of a room with no agent this viewer can see is not a
    // conversation with anybody. It is absent rather than rendered agentless.
    return agentId ? [{ agentId, row }] : []
  })
  const threadIds = scoped.map(({ row }) => row.id)
  const scopes: ConversationScope[] = scoped.map(({ agentId, row }) => ({
    agentId,
    threadId: row.id,
  }))
  const [lastActivity, unread, previews, activeRuns, outcomes] = await Promise.all([
    input.lastActivityByThread
      ? Promise.resolve(input.lastActivityByThread)
      : loadLastMessageAtByThread(prisma, threadIds),
    loadUnreadCountsByThread(prisma, threadIds, input.userId),
    loadLastMessagePreviews(prisma, {
    uoaIdentity: input.uoaIdentity,
      organizationId: input.organizationId,
      threadIds,
      userId: input.userId,
    }),
    loadActiveRuns(prisma, {
    uoaIdentity: input.uoaIdentity,
      organizationId: input.organizationId,
      scopes,
      userId: input.userId,
    }),
    loadLastRunOutcomes(prisma, scopes),
  ])

  const records: AgentConversationRecord[] = []
  for (const { agentId, row } of scoped) {
    const isGeneral = row.agentId === null
    const project = row.channel.project
    records.push({
      id: parseThreadId(row.id),
      agentId: parseAgentId(agentId),
      // Never empty: a General row is named by its room, and a conversation
      // opened with neither a title nor an opening line falls back in words.
      title: isGeneral
        ? row.channel.label
        : row.title?.trim() || DEFAULT_CONVERSATION_TITLE,
      titleIsDefault: !isGeneral && !row.title?.trim(),
      isGeneral,
      channel: {
        id: parseChannelId(row.channel.id),
        label: row.channel.label,
        type: row.channel.type,
        systemChannelType: row.channel.systemChannelType ?? null,
        projectName: row.channel.type === 'dm' || project.channelRoot ? null : project.name,
      },
      startedByUserId: row.startedByUserId ? parseUserId(row.startedByUserId) : null,
      lastActivityAt: lastActivity.get(row.id) ?? null,
      lastMessagePreview: previews.get(row.id) ?? null,
      unreadCount: unread.get(row.id) ?? 0,
      activeRun: activeRuns.get(row.id) ?? null,
      lastRunOutcome: outcomes.get(row.id) ?? null,
      createdAt: row.createdAt.toISOString(),
    })
  }
  return records
}

/**
 * One conversation, by thread — the read behind a live card and a deep link.
 *
 * `null` means "not visible", in the same words `findThreadForUser` uses, so a
 * thread id confirms nothing. A General thread of a channel with no agent the
 * viewer can see is null too: that is a room, not a conversation with anyone.
 *
 * Nobody named an agent here, so a General thread keeps the oldest-binding rule
 * and a conversation keeps its own `agentId`.
 */
export const loadConversationRecordForUser = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    threadId: string
    /** The caller's live UOA assertion, when the request carried one. */
    uoaIdentity?: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<AgentConversationRecord | null> => {
  const row = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      ...await buildViewerThreadWhere(input.userId, input.organizationId),
    },
    select: conversationThreadSelect,
  })
  if (!row) return null

  const [record] = await buildConversationRecords(prisma, {
    uoaIdentity: input.uoaIdentity,
    organizationId: input.organizationId,
    rows: [row],
    userId: input.userId,
  })
  return record ?? null
}

/**
 * An agent's conversations, as this person may see them.
 *
 * `null` — not an empty page — when the viewer can see nothing of this agent at
 * all, so the route answers 404 and an id never confirms an agent exists. (The
 * design doc writes the return as `{ data, meta }`; the nullable outcome is
 * what lets "zero rows plus an invisible agent is a 404" live here instead of
 * being restated at every door.)
 */
export const listAgentConversationRecordsForUser = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    /**
     * One room's conversations with this agent — an agent DM's own list, which
     * the Channels sidebar draws under the DM and its home page lists in full.
     * An explicit filter the caller asks for; absent, every room is listed.
     */
    channelId?: string | undefined
    cursor?: string | undefined
    limit?: number | undefined
    organizationId: string
    /**
     * What the reader typed into the list's search, when anything
     * (`buildConversationSearchWhere`). Blank is no filter.
     */
    search?: string | undefined
    /** The caller's live UOA assertion, when the request carried one. */
    uoaIdentity?: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<{ data: AgentConversationRecord[]; meta: PaginationMeta } | null> => {
  // Deliberately NOT `isAgentAccessibleToActor`: that refuses every
  // system-managed agent, which would 404 the Personal Assistant in its own DM.
  // `organizationId: null` is the app-provided global tier, which belongs to no
  // tenant. Written as an OR rather than `{ in: [tenant, null] }` because SQL's
  // `IN` never matches NULL.
  const agent = await prisma.agent.findFirst({
    where: {
      id: input.agentId,
      OR: [{ organizationId: input.organizationId }, { organizationId: null }],
    },
    select: { id: true },
  })
  if (!agent) return null

  // The room and the search each narrow the list, never widen it: every
  // clause is ANDed beside the list rule rather than spread into it, which
  // carries an OR of its own.
  const search = normalizeConversationSearch(input.search)
  const found = await prisma.thread.findMany({
    where: {
      AND: [
        await buildAgentConversationWhere(input),
        ...(input.channelId ? [{ channelId: input.channelId }] : []),
        ...(search ? [buildConversationSearchWhere(search)] : []),
      ],
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: AGENT_CONVERSATION_CANDIDATE_LIMIT,
    select: conversationThreadSelect,
  })

  const lastActivityByThread = await loadLastMessageAtByThread(
    prisma,
    found.map((row) => row.id),
  )
  // A conversation is listed once something has been said in it. "New
  // conversation" opens an empty thread, and one nobody said anything in is a
  // row that reaches nothing: the person standing in it is shown it by their
  // own screen (`AgentConversationList`), and the start door hands the same
  // thread back to them next time (`startAgentConversation` → `reused`), so
  // leaving it is what makes it go. The same fact — any message at all — is
  // what the start door calls empty (`messages: { none: {} }`).
  //
  // A room's own list names the room's General thread by the same rule: it is
  // listed so an agent DM's older messages stay reachable, and an empty one
  // would only be the room's name posing as a conversation. The list across
  // every room keeps a General row regardless, because there it stands for a
  // room the agent works in.
  const candidates = found.filter((row) =>
    lastActivityByThread.has(row.id) || (row.agentId === null && !input.channelId))

  // Nothing to list is an empty page for an agent this person can see — their
  // own assistant's DM before anything is said in it included — and a 404 only
  // for one they cannot.
  if (candidates.length === 0 && !(await isAgentVisibleForConversations(prisma, input))) {
    return null
  }

  // A silent General row — the only row here with no activity — sorts by its
  // own creation. The record still reports `lastActivityAt: null`.
  const sortKeyOf = (row: ConversationThreadRow): number =>
    new Date(lastActivityByThread.get(row.id) ?? row.createdAt.toISOString()).getTime()

  const ordered = [...candidates].sort(
    (left, right) => sortKeyOf(right) - sortKeyOf(left) || right.id.localeCompare(left.id),
  )

  const cursor = decodeKeysetCursor(input.cursor)
  const afterCursor = cursor
    ? ordered.filter((row) => {
      const key = sortKeyOf(row)
      const boundary = cursor.createdAt.getTime()
      return key < boundary || (key === boundary && row.id.localeCompare(cursor.id) < 0)
    })
    : ordered

  const limit = resolvePageLimit(input.limit)
  // `buildPage` cursors on `(createdAt, id)`; here that key is the activity
  // instant the page is ordered by, which is what a client must resume from.
  const page = buildPage({
    hasCursor: Boolean(cursor),
    limit,
    rows: afterCursor
      .slice(0, limit + 1)
      .map((row) => ({ id: row.id, createdAt: new Date(sortKeyOf(row)) })),
  })

  const rowsById = new Map(candidates.map((row) => [row.id, row]))
  return {
    data: await buildConversationRecords(prisma, {
    uoaIdentity: input.uoaIdentity,
      // This is agent X's list, so every row in it is a conversation with X —
      // including the General row of a room X shares with another agent, whose
      // oldest binding may well be somebody else's.
      agentId: input.agentId,
      lastActivityByThread,
      organizationId: input.organizationId,
      rows: page.data.flatMap((row) => {
        const original = rowsById.get(row.id)
        return original ? [original] : []
      }),
      userId: input.userId,
    }),
    meta: page.meta,
  }
}
