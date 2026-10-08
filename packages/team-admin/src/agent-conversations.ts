import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  canUserReadRunBasis,
  resolveDisclosureViewer,
  viewerSatisfiesBasis,
  type BasisScopeRow,
} from '@nessie/runtime'
import {
  buildPage,
  CONVERSATION_PREVIEW_MAX_CHARS,
  CONVERSATION_PROGRESS_LINE_MAX_CHARS,
  decodeKeysetCursor,
  parseAgentId,
  parseChannelId,
  parseRunId,
  parseThreadId,
  parseUserId,
  resolvePageLimit,
  type ActiveRunStatus,
  type AgentConversationRecord,
  type PaginationMeta,
  type RunOutcome,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import { canReadOrdinaryConversationAgent } from './agent-conversation-agent-access.js'
import { buildConversationSearchWhere, normalizeConversationSearch } from './agent-conversation-search.js'
import { buildAccessibleChannelWhere } from './agent-record.js'
import { canModifyChannel } from './resource-authority.js'
import { boundTypedConversationTitle, deriveConversationTitle } from './conversation-title.js'
import {
  loadLastMessageAtByChannel,
  loadLastMessageAtByThread,
  loadUnreadCountsByThread,
} from './channel-records.js'

/**
 * Conversations with an agent.
 *
 * A conversation **is** a `Thread` — see
 * docs/plans/2026-09-08-agent-conversations.md for why a second container beside
 * it was rejected. This module holds everything both doors (the API routes and
 * the assistant's tools) have to agree on: which threads a person may open,
 * which of them belong in an agent's list, how a title is derived, how one
 * conversation is projected onto the wire, and where a new one may start.
 *
 * Nothing here authors a message, claims a run, or creates a channel or a
 * binding. Those are separate doors with different authorship — a person's
 * send is `createThreadMessage`, the assistant's is `createAgentMessage` with a
 * computed disclosure basis — and folding them in here is exactly what would
 * make the two drift.
 */

/**
 * What an *unnamed* conversation is called when it is read.
 *
 * A projection, never a stored value: `threads.title IS NULL` is the one
 * marker of "nobody has named this yet", so a person who deliberately types
 * "New conversation" owns that name and the first-message rule leaves it
 * alone. Writing the sentinel would make the two indistinguishable, which is
 * exactly the bug this constant used to carry.
 */
export const DEFAULT_CONVERSATION_TITLE = 'New conversation'

/** Every door here reads the same rows inside a transaction or outside one. */
type PrismaLike = PrismaClient | Prisma.TransactionClient

/**
 * How many of a viewer's candidate threads one list read considers.
 *
 * The page is ordered by *activity*, which is `MAX(messages.created_at)` per
 * thread and therefore not a column any index can sort — the same reason the
 * Threads inbox (`listThreadActivity`) orders its candidate set in memory. The
 * cap keeps that honest: one agent's conversations visible to one person is a
 * list of tens, and a deployment that ever exceeds it wants a materialised
 * activity column, not a bigger fetch.
 */
export const AGENT_CONVERSATION_CANDIDATE_LIMIT = 1000

const ACTIVE_RUN_STATUSES = [
  'pending',
  'running',
  'waiting_approval',
  'waiting_input',
] as const satisfies readonly ActiveRunStatus[]

const TERMINAL_RUN_STATUSES = [
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly RunOutcome[]

/**
 * Which threads a person may open, as one predicate.
 *
 * This is exactly what `findThreadForUser`
 * (`api/src/services/message-read-state.ts`) has always applied — the room is
 * the audience and a thread inherits it — extracted so the read-state service,
 * an agent's conversation list, the start door and the `conversation_reference`
 * tool cannot drift apart. `findThreadForUser` is written on top of it.
 */
export const buildViewerThreadWhere = (
  userId: string,
  organizationId: string,
  /** The selected team: a thread follows its room into that room's team. */
  teamId: string,
): Prisma.ThreadWhereInput => ({
  channel: buildAccessibleChannelWhere({ organizationId, teamId, userId }),
})

/**
 * The threads that belong in agent X's list for viewer V.
 *
 * Participation arms, stated once here and nowhere else:
 * - the thread is a conversation *with* X (`agent_id = X`), or
 * - it is the General thread of a room X is bound to — which is what makes the
 *   rooms an agent works in appear as the conversations they are. The
 *   `principalUserId` clause keeps the Personal Assistant's shared-room
 *   presence for one person out of another person's list; or
 * - X sent an explicitly recorded update into the conversation.
 * Delegation-only execution containers belong to the communication projection.
 */
export const buildAgentConversationWhere = (input: {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
}): Prisma.ThreadWhereInput => ({
  ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
  OR: [
    { agentId: input.agentId },
    {
      agentId: null,
      NOT: {
        runs: { some: { delegationInvocationId: { not: null } }, none: { delegationInvocationId: null } },
      },
      channel: {
        agentBindings: {
          some: {
            agentId: input.agentId,
            OR: [{ principalUserId: null }, { principalUserId: input.userId }],
          },
        },
      },
    },
    { messages: { some: {
      agentId: input.agentId, role: 'assistant', deletedAt: null,
      metadata: { path: ['agentConversationDelivery'], not: Prisma.AnyNull },
    } } },
  ],
})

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
      team: { select: { project: { select: { channelRoot: true, name: true } } } },
      agentBindings: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { agentId: true, principalUserId: true },
      },
    },
  },
} satisfies Prisma.ThreadSelect

type ConversationThreadRow = Prisma.ThreadGetPayload<{ select: typeof conversationThreadSelect }>

/**
 * The newest thought-log line of a running run, or nothing.
 *
 * The *gate* is the thinking bubble's own — `canUserReadRunBasis`, the function
 * `loadThreadThinking` uses — because a viewer withheld a run's reply must be
 * withheld what it is thinking, here as there. Only the read differs: the
 * bubble wants a tail to scroll, a conversation row wants one line.
 */
export const loadRunProgressLine = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    runId: string
    /** The request's live UOA assertion; explicit undefined on a no-IdP read. */
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<string | null> => {
  if (!(await canUserReadRunBasis(prisma, input))) return null

  const chunk = await prisma.runThinkingChunk.findFirst({
    where: { runId: input.runId },
    orderBy: { id: 'desc' },
    select: { content: true },
  })
  if (!chunk) return null

  const line = chunk.content.replace(/\s+/g, ' ').trim()
  return line ? line.slice(0, CONVERSATION_PROGRESS_LINE_MAX_CHARS) : null
}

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

const uuidList = (ids: string[]): Prisma.Sql =>
  Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))

/**
 * One row of the list, once its agent is known.
 *
 * A run belongs to an *agent in a thread*, not to a thread: a room bound to two
 * agents holds both their runs in its one General thread, so a row keyed on the
 * thread alone would show one agent's card the other's work — "Running" under a
 * name that is not running anything.
 */
type ConversationScope = { agentId: string; threadId: string }

/** `(thread_id, agent_id)` as one SQL tuple list, so both loads stay one query. */
const scopeTuples = (scopes: ConversationScope[]): Prisma.Sql =>
  Prisma.join(
    scopes.map((scope) => Prisma.sql`(${scope.threadId}::uuid, ${scope.agentId}::uuid)`),
  )

type PreviewRow = { thread_id: string; id: string; content: string }

/**
 * The newest message a viewer may read, at most
 * `CONVERSATION_PREVIEW_MAX_CHARS` of it.
 *
 * The predicate is the one every other message read applies —
 * `resolveDisclosureViewer` + `viewerSatisfiesBasis` (`@nessie/runtime`), what
 * `listThreadMessages` withholds a feed row with and what `canUserReadRunBasis`
 * asks on the run side for `progressLine`. Fail closed on an **unsatisfied**
 * basis, not on the existence of one: the previous rule (any
 * `message_basis_scopes` row at all) hid a reply from the very person who asked
 * for it, because an assistant-started conversation's reply carries the
 * requester's own DM as its lineage.
 *
 * A withheld newest message contributes null rather than an older readable
 * line: reaching past it would tell the list that something newer exists.
 * Grants are deliberately not consulted here — a preview is a quotation in a
 * list, with none of the "readable, but not yours to pass on" framing the
 * conversation itself carries, so a grant-only read stays inside the thread.
 *
 * Two queries, whatever the page size: `DISTINCT ON` for the newest row per
 * thread, then the basis rows for exactly those ids. A page carrying no basis
 * at all resolves no viewer and costs nothing further.
 */
const loadLastMessagePreviews = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null
    threadIds: string[]
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<Map<string, string>> => {
  const previews = new Map<string, string>()
  if (input.threadIds.length === 0) return previews

  const rows = await prisma.$queryRaw<PreviewRow[]>(Prisma.sql`
    SELECT DISTINCT ON (m.thread_id)
      m.thread_id AS thread_id,
      m.id AS id,
      m.content AS content
    FROM "messages" m
    WHERE m.thread_id IN (${uuidList(input.threadIds)})
      AND m.deleted_at IS NULL
      AND m.role::text <> 'system'
    ORDER BY m.thread_id, m.created_at DESC, m.id DESC
  `)
  if (rows.length === 0) return previews

  const basisRows = await prisma.messageBasisScope.findMany({
    where: { messageId: { in: rows.map((row) => row.id) } },
    select: { messageId: true, scopeId: true, scopeType: true },
  })
  const basisByMessage = new Map<string, BasisScopeRow[]>()
  for (const row of basisRows) {
    const basis = basisByMessage.get(row.messageId) ?? []
    basis.push({ scopeId: row.scopeId, scopeType: row.scopeType })
    basisByMessage.set(row.messageId, basis)
  }
  // Resolved once for the whole page, never once per row.
  const viewer = basisRows.length > 0
    ? await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
      teamId: input.teamId,
      uoaIdentity: input.uoaIdentity,
    })
    : null

  for (const row of rows) {
    const basis = basisByMessage.get(row.id)
    if (basis && !(viewer && viewerSatisfiesBasis(basis, viewer))) continue
    // One line, always: a row and a card each give this a single line, and a
    // preview that carried the message's own newlines would either be clipped
    // by CSS or push the row's height around.
    const preview = row.content.replace(/\s+/g, ' ').trim()
    if (preview) previews.set(row.thread_id, preview.slice(0, CONVERSATION_PREVIEW_MAX_CHARS))
  }
  return previews
}

type ActiveRunRow = {
  thread_id: string
  id: string
  status: ActiveRunStatus
  started_at: Date | null
}

const loadActiveRuns = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    scopes: ConversationScope[]
    /** The reader's selected team, for a run's progress line. */
    teamId: string | null
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<Map<string, NonNullable<AgentConversationRecord['activeRun']>>> => {
  const active = new Map<string, NonNullable<AgentConversationRecord['activeRun']>>()
  if (input.scopes.length === 0) return active

  const rows = await prisma.$queryRaw<ActiveRunRow[]>(Prisma.sql`
    SELECT DISTINCT ON (r.thread_id)
      r.thread_id AS thread_id,
      r.id AS id,
      r.status AS status,
      r.started_at AS started_at
    FROM "runs" r
    WHERE (r.thread_id, r.agent_id) IN (${scopeTuples(input.scopes)})
      AND r.status::text IN (${Prisma.join(ACTIVE_RUN_STATUSES.map((status) => Prisma.sql`${status}`))})
    ORDER BY r.thread_id, r.created_at DESC, r.id DESC
  `)

  for (const row of rows) {
    active.set(row.thread_id, {
      id: parseRunId(row.id),
      status: row.status,
      startedAt: row.started_at?.toISOString() ?? null,
      // Only a *running* run is doing something now; a queued one has written
      // nothing and a waiting one is waiting on a person, not on itself.
      progressLine:
        row.status === 'running'
          ? await loadRunProgressLine(prisma, {
            organizationId: input.organizationId,
            runId: row.id,
            uoaIdentity: input.uoaIdentity,
            userId: input.userId,
          })
          : null,
    })
  }
  return active
}

type OutcomeRow = { thread_id: string; status: RunOutcome }

const loadLastRunOutcomes = async (
  prisma: PrismaClient,
  scopes: ConversationScope[],
): Promise<Map<string, RunOutcome>> => {
  const outcomes = new Map<string, RunOutcome>()
  if (scopes.length === 0) return outcomes

  const rows = await prisma.$queryRaw<OutcomeRow[]>(Prisma.sql`
    SELECT DISTINCT ON (r.thread_id)
      r.thread_id AS thread_id,
      r.status AS status
    FROM "runs" r
    WHERE (r.thread_id, r.agent_id) IN (${scopeTuples(scopes)})
      AND r.status::text IN (${Prisma.join(TERMINAL_RUN_STATUSES.map((status) => Prisma.sql`${status}`))})
    ORDER BY r.thread_id, r.finished_at DESC NULLS LAST, r.created_at DESC, r.id DESC
  `)

  for (const row of rows) outcomes.set(row.thread_id, row.status)
  return outcomes
}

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
    teamId: string | null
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
      teamId: input.teamId,
      threadIds,
      userId: input.userId,
    }),
    loadActiveRuns(prisma, {
      uoaIdentity: input.uoaIdentity,
      organizationId: input.organizationId,
      scopes,
      teamId: input.teamId,
      userId: input.userId,
    }),
    loadLastRunOutcomes(prisma, scopes),
  ])

  const records: AgentConversationRecord[] = []
  for (const { agentId, row } of scoped) {
    const isGeneral = row.agentId === null
    const project = row.channel.team.project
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
    teamId: string
    threadId: string
    /** The caller's live UOA assertion, when the request carried one. */
    uoaIdentity?: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<AgentConversationRecord | null> => {
  const row = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
    },
    select: conversationThreadSelect,
  })
  if (!row) return null

  const [record] = await buildConversationRecords(prisma, {
    uoaIdentity: input.uoaIdentity,
    organizationId: input.organizationId,
    rows: [row],
    teamId: input.teamId,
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
    /** Agent tool search cannot expose matches from untraceable private titles. */
    publicSearchOnly?: boolean | undefined
    /** The selected team: rooms of another team are not listed. */
    teamId: string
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
  if (!agent || !await isAgentVisibleForConversations(prisma, input)) return null

  // The room and the search each narrow the list, never widen it: every
  // clause is ANDed beside the list rule rather than spread into it, which
  // carries an OR of its own.
  const search = normalizeConversationSearch(input.search)
  const found = await prisma.thread.findMany({
    where: {
      AND: [
        buildAgentConversationWhere(input),
        ...(input.channelId ? [{ channelId: input.channelId }] : []),
        ...(search ? [buildConversationSearchWhere(search)] : []),
        ...(search && input.publicSearchOnly ? [{ channel: {
          systemChannelType: null, type: 'standard' as const, visibility: 'public' as const,
        } }] : []),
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
  const reachableRows = await Promise.all(found.map(async (row) =>
    row.agentId && row.agentId !== input.agentId
      && !await isAgentVisibleForConversations(prisma, { ...input, agentId: row.agentId }) ? null : row))
  const candidates = reachableRows.filter((row): row is NonNullable<typeof row> => row !== null)
    .filter((row) => lastActivityByThread.has(row.id) || (row.agentId === null && !input.channelId))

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
      teamId: input.teamId,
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

export type StartAgentConversationOutcome =
  | { kind: 'created'; thread: { id: string; channelId: string; title: string } }
  /**
   * The unnamed conversation this person already has here, still empty. A
   * bare start is answered with it instead of stacking a second empty thread,
   * and the caller says so rather than going quiet: the reader lands in it,
   * its row blinks and a notice explains (`useAgentConversationStart`). The
   * list shows an empty conversation only to the person standing in it, so
   * that row is on screen by the time it blinks.
   */
  | { kind: 'reused'; thread: { id: string; channelId: string; title: string } }
  | { kind: 'agent_not_found' }
  /** No channel the caller may post in has this agent. An answer, not a fallback. */
  | { kind: 'no_room' }
  /** The named channel: not visible, archived, or the agent is not bound to it. */
  | { kind: 'channel_not_allowed' }

/** A room the caller can see, can still post in, and that this agent works in. */
const roomWhere = (input: {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
}): Prisma.ChannelWhereInput => ({
  ...buildAccessibleChannelWhere({
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
  }),
  archivedAt: null,
  // A system channel is admitted only for its own agent, which this clause
  // already says: `bindAgentToChannel` refuses every system channel, so the
  // only agent bound to one is the agent it was provisioned for.
  agentBindings: {
    some: {
      agentId: input.agentId,
      OR: [{ principalUserId: null }, { principalUserId: input.userId }],
    },
  },
})

const resolveNamedRoom = async (
  prisma: PrismaLike,
  input: {
    agentId: string
    channelId: string
    organizationId: string
    startedByUserId: string
    teamId: string
  },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: {
      id: input.channelId,
      ...roomWhere({
        agentId: input.agentId,
        organizationId: input.organizationId,
        teamId: input.teamId,
        userId: input.startedByUserId,
      }),
    },
    select: { id: true },
  })
  return channel?.id ?? null
}

/**
 * The caller's own DM with this agent, whatever `dmKey` shape provisioned it
 * (`pa:`, `gagent:`, `agent:`, `extagent:`, the shared-agent key).
 *
 * Keying on the *bindings* rather than on the key's spelling keeps this one
 * rule instead of five: a DM the caller belongs to whose only bound agent is
 * this one is the conversation they already have. It is also the second half of
 * "can this person see this agent at all" — `buildVisibleAgentWhere` does not
 * admit a system-managed agent, and a person's Personal Assistant is one.
 */
const resolveCallerHomeDm = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; startedByUserId: string; teamId: string },
): Promise<string | null> => {
  const dm = await prisma.channel.findFirst({
    where: {
      AND: [
        roomWhere({
          agentId: input.agentId,
          organizationId: input.organizationId,
          teamId: input.teamId,
          userId: input.startedByUserId,
        }),
        { agentBindings: { every: { agentId: input.agentId } } },
      ],
      type: 'dm',
      members: { some: { userId: input.startedByUserId } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  return dm?.id ?? null
}

/**
 * Whether a conversation door may confirm this agent exists to this person:
 * the agent list's own predicate, or the caller's home DM with it. The list
 * and the start door ask this one question, so a GET and a POST can never
 * disagree about an agent — and the Personal Assistant, which the predicate
 * alone refuses, is found in its own DM before anything has been said there.
 */
export const isAgentVisibleForConversations = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<boolean> => {
  if (await canReadOrdinaryConversationAgent(prisma, input)) return true
  const systemAgent = await prisma.agent.findFirst({
    where: { id: input.agentId, systemManaged: true, deletedAt: null,
      OR: [{ organizationId: input.organizationId }, { organizationId: null }] },
    select: { id: true },
  })
  if (!systemAgent) return false
  return await resolveCallerHomeDm(prisma, {
    agentId: input.agentId, organizationId: input.organizationId,
    startedByUserId: input.userId, teamId: input.teamId,
  }) !== null
}

/**
 * Where a conversation goes when the caller named no room, in order: their own
 * DM with this agent, else the room they may post in that has been active most
 * recently.
 */
const resolveDefaultRoom = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; startedByUserId: string; teamId: string },
): Promise<string | null> => {
  const dm = await resolveCallerHomeDm(prisma, input)
  if (dm) return dm

  const candidates = await prisma.channel.findMany({
    where: roomWhere({
      agentId: input.agentId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.startedByUserId,
    }),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: AGENT_CONVERSATION_CANDIDATE_LIMIT,
    select: { createdAt: true, id: true },
  })
  if (candidates.length === 0) return null

  // One grouped query for the whole candidate set. Selecting each candidate's
  // threads to score them instead would fetch a set bounded by nothing — every
  // thread of up to `AGENT_CONVERSATION_CANDIDATE_LIMIT` rooms, and a busy room
  // now holds one thread per conversation ever opened in it.
  const lastActivity = await loadLastMessageAtByChannel(
    prisma,
    candidates.map((channel) => channel.id),
  )
  // ISO-8601 strings compare lexicographically in instant order, which is why
  // `loadLastMessageAtByChannel` can hand them straight to a sort. A room
  // nobody has said anything in yet has no instant at all and sorts last; ties
  // (including a set of silent rooms) fall back to the newest room.
  const scored = [...candidates].sort((left, right) => {
    const byActivity = (lastActivity.get(right.id) ?? '').localeCompare(
      lastActivity.get(left.id) ?? '',
    )
    if (byActivity !== 0) return byActivity
    return (
      right.createdAt.getTime() - left.createdAt.getTime()
      || right.id.localeCompare(left.id)
    )
  })
  return scored[0]?.id ?? null
}

/**
 * Open a conversation with an agent.
 *
 * Writes the `Thread` and nothing else — no message, no run, no channel, no
 * binding. `no_room` is the honest answer to "this agent is nowhere you can
 * talk to it"; creating a room to make the call succeed would be placement,
 * which is owner-gated and is a different decision entirely.
 *
 * A bare start — no opener, no title — returns `reused` when this person's
 * previous one here is still empty, so a room can never fill with rows nobody
 * has said anything in. See the condition below for why an opener or a name
 * always opens its own.
 *
 * Takes a transaction client as readily as the base one, because a caller that
 * writes the opener and claims the run in one transaction must be able to put
 * the thread inside it too — otherwise a failure there leaves an orphan
 * conversation behind (`agent_conversation_start`, worker).
 */
export const startAgentConversation = async (
  prisma: PrismaLike,
  input: {
    agentId: string
    channelId?: string | undefined
    /**
     * Used only to derive a title when none was given; never written as a
     * message. The design doc leaves it off this signature, but the title rule
     * lives here and both doors would otherwise re-implement it.
     */
    message?: string | undefined
    organizationId: string
    startedByUserId: string
    /** The selected team: only its rooms can hold the conversation. */
    teamId: string
    title?: string | undefined
  },
): Promise<StartAgentConversationOutcome> => {
  const agent = await prisma.agent.findFirst({
    where: {
      id: input.agentId,
      OR: [{ organizationId: input.organizationId }, { organizationId: null }],
    },
    select: { id: true },
  })
  if (!agent) return { kind: 'agent_not_found' }

  const channelId = input.channelId
    ? await resolveNamedRoom(prisma, { ...input, channelId: input.channelId })
    : await resolveDefaultRoom(prisma, input)
  if (!channelId) {
    // A POST must never confirm what a GET would 404. The tenant lookup above
    // is not visibility: for an agent this person cannot see, `no_room` and
    // `channel_not_allowed` both say "that agent exists", which is exactly the
    // thing `listAgentConversationsForUser` refuses to say. Visible is the
    // list's own question, so a person with a DM with the assistant keeps the
    // room-shaped answer for a room-shaped mistake.
    const visible = await isAgentVisibleForConversations(prisma, {
      agentId: input.agentId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.startedByUserId,
    })

    if (!visible) return { kind: 'agent_not_found' }
    return input.channelId ? { kind: 'channel_not_allowed' } : { kind: 'no_room' }
  }

  // `null`, never the sentinel: an unnamed conversation is one the first
  // message may still name, and a person who typed "New conversation" is not.
  const title = deriveConversationTitle({ message: input.message, title: input.title })

  // One empty conversation at a time. A start that brings neither an opener nor
  // a name is the "New conversation" button and nothing else — and pressing it
  // while a conversation this person opened here is *still* empty asks for the
  // conversation they already have, not a second empty thread beside the
  // first. `messages: { none: {} }` is the same structural fact the list leaves
  // a conversation out by (`lastActivityAt`, `MAX(messages.created_at)`), so
  // the button and the list can never disagree about which are empty.
  //
  // A start that carries a job (`agent_conversation_start`, worker) or a typed
  // title never reuses anything: the opener belongs in its own context, and a
  // name is a decision this would quietly drop.
  if (!input.message && title === null) {
    const empty = await prisma.thread.findFirst({
      where: {
        agentId: input.agentId,
        channelId,
        messages: { none: {} },
        startedByUserId: input.startedByUserId,
        title: null,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, channelId: true },
    })
    if (empty) return { kind: 'reused', thread: { ...empty, title: DEFAULT_CONVERSATION_TITLE } }
  }

  const thread = await prisma.thread.create({
    data: {
      agentId: input.agentId,
      channelId,
      startedByUserId: input.startedByUserId,
      title,
    },
    select: { id: true, channelId: true },
  })
  // The outcome carries the *displayed* name, the same projection the record
  // makes, so a caller announcing what it just opened need not know the marker.
  return { kind: 'created', thread: { ...thread, title: title ?? DEFAULT_CONVERSATION_TITLE } }
}

export type RenameThreadOutcome =
  | { kind: 'renamed'; threadId: string }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  /** The room's own thread carries the room's name; there is nothing to rename. */
  | { kind: 'title_fixed' }

/**
 * Rename a conversation.
 *
 * Whoever started it, or anyone who can manage the room it lives in. A General
 * thread is refused in words rather than silently ignored: its name is the
 * channel's, and renaming a channel is a different door with a different
 * authority (`updateChannel`).
 */
export const renameThreadForUser = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
    threadId: string
    title: string
    userId: string
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
  },
): Promise<RenameThreadOutcome> => {
  const thread = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
    },
    select: { id: true, agentId: true, channelId: true, startedByUserId: true },
  })
  if (!thread) return { kind: 'not_found' }
  if (thread.agentId === null) return { kind: 'title_fixed' }

  if (thread.startedByUserId !== input.userId) {
    const manage = await canModifyChannel(prisma, {
      channelId: thread.channelId,
      isOrganizationAdmin: input.isOrganizationAdmin,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
    })
    if (!manage) return { kind: 'forbidden' }
  }

  await prisma.thread.update({
    where: { id: thread.id },
    data: { title: boundTypedConversationTitle(input.title.trim()) },
  })
  return { kind: 'renamed', threadId: thread.id }
}
