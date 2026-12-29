import { Prisma, type PrismaClient } from '@prisma/client'
import {
  canUserReadRunBasis, resolveDisclosureViewer, viewerSatisfiesBasis, type BasisScopeRow,
  commsActivityChannelWhere, resolveCommsActivityRoomAccess, resolveAgentReadEntitlements,
  liveEntitlementsMatchReader, type LiveEntitlements,
} from '@nessie/runtime'
import {
  CONVERSATION_PREVIEW_MAX_CHARS, CONVERSATION_PROGRESS_LINE_MAX_CHARS,
  agentNoticePreservesContent, readAgentMessageNoticeForMessage, type AgentMessageNotice,
  parseRunId, parseUserId,
  type AuthorizedActionContext, type ActiveRunStatus, type AgentConversationRecord, type RunOutcome,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import { loadLastMessageAtByThread, loadUnreadCountsByThread } from './channel-records.js'
import { buildViewerThreadWhere } from './agent-conversation-access.js'
import { canReadOrdinaryConversationAgent } from './agent-conversation-agent-access.js'
import { findConversationAgent, withConversationHomeLabel } from './agent-conversation-home-label.js'
import { resolveViewerIsOrganizationAdmin } from './agent-conversation-filters.js'
import { loadConversationSourceViews } from './agent-conversation-source-view.js'
import { conversationThreadSelect, projectConversationSummary, resolveGeneralThreadAgentId,
  type ConversationThreadRow } from './agent-conversation-projection.js'
import { admittedTicketWorkspaceOrOtherWhere } from './ticket-workspace-admission.js'
export { DEFAULT_CONVERSATION_TITLE, conversationThreadSelect, type ConversationThreadRow } from './agent-conversation-projection.js'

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
    liveEntitlements?: LiveEntitlements
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<string | null> => {
  if (!(await canUserReadRunBasis(prisma, input))) return null

  // A `message` line is a copy of what a person wrote, which only the thought
  // process dialog shows; the row keeps the run's own newest line instead.
  const chunk = await prisma.runThinkingChunk.findFirst({
    where: { kind: { not: 'message' }, runId: input.runId },
    orderBy: { id: 'desc' },
    select: { content: true },
  })
  if (!chunk) return null

  const line = chunk.content.replace(/\s+/g, ' ').trim()
  return line ? line.slice(0, CONVERSATION_PROGRESS_LINE_MAX_CHARS) : null
}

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

type PreviewRow = { thread_id: string; id: string; content: string; metadata: unknown; role: string }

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
    liveEntitlements?: LiveEntitlements
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<Map<string, { content: string; notice?: AgentMessageNotice }>> => {
  const previews = new Map<string, { content: string; notice?: AgentMessageNotice }>()
  if (input.threadIds.length === 0) return previews

  const rows = await prisma.$queryRaw<PreviewRow[]>(Prisma.sql`
    SELECT DISTINCT ON (m.thread_id)
      m.thread_id AS thread_id,
      m.id AS id,
      m.content AS content,
      m.metadata AS metadata,
      m.role AS role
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
      liveEntitlements: input.liveEntitlements,
      requiredScopes: basisRows,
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
    const notice = readAgentMessageNoticeForMessage(row)
    if (notice) previews.set(row.thread_id, { content: agentNoticePreservesContent(notice) ? preview.slice(0, CONVERSATION_PREVIEW_MAX_CHARS) : '', notice })
    else if (preview) previews.set(row.thread_id, { content: preview.slice(0, CONVERSATION_PREVIEW_MAX_CHARS) })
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
    liveEntitlements?: LiveEntitlements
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
            liveEntitlements: input.liveEntitlements,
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
export const buildConversationRecords = async (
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
    /** Owner or admin, when the caller knows; otherwise read from the entitlement. */
    isOrganizationAdmin?: boolean | undefined
    liveEntitlements?: LiveEntitlements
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
  // A project is named only to a reader who may open it, inside the team the
  // read is for; with no team there is nothing to name it to.
  const teamId = input.teamId
  const projectViewer = teamId === null ? null : {
    isOrganizationAdmin: await resolveViewerIsOrganizationAdmin(prisma, input),
    organizationId: input.organizationId, teamId, userId: input.userId,
  }
  const [lastActivity, unread, previews, activeRuns, outcomes, sourceViews] = await Promise.all([
    input.lastActivityByThread
      ? Promise.resolve(input.lastActivityByThread)
      : loadLastMessageAtByThread(prisma, threadIds),
    loadUnreadCountsByThread(prisma, threadIds, input.userId),
    loadLastMessagePreviews(prisma, {
      liveEntitlements: input.liveEntitlements,
      uoaIdentity: input.uoaIdentity,
      organizationId: input.organizationId,
      teamId: input.teamId,
      threadIds,
      userId: input.userId,
    }),
    loadActiveRuns(prisma, {
      liveEntitlements: input.liveEntitlements,
      uoaIdentity: input.uoaIdentity,
      organizationId: input.organizationId,
      scopes,
      teamId: input.teamId,
      userId: input.userId,
    }),
    loadLastRunOutcomes(prisma, scopes),
    loadConversationSourceViews(prisma, { rows: scoped.map(({ row }) => row), viewer: projectViewer }),
  ])

  const records: AgentConversationRecord[] = []
  for (const { agentId, row } of scoped) {
    records.push({
      ...projectConversationSummary({ agentId, row, sourceView: sourceViews.get(row.id),
        lastActivityAt: lastActivity.get(row.id) ?? null, unreadCount: unread.get(row.id) ?? 0 }),
      startedByUserId: row.startedByUserId ? parseUserId(row.startedByUserId) : null,
      lastMessagePreview: previews.get(row.id)?.content ?? null,
      ...(previews.get(row.id)?.notice ? { lastMessageNotice: previews.get(row.id)!.notice } : {}),
      activeRun: activeRuns.get(row.id) ?? null,
      lastRunOutcome: outcomes.get(row.id) ?? null,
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
    sourceActor?: AuthorizedActionContext
    /** The caller's live UOA assertion, when the request carried one. */
    uoaIdentity?: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<AgentConversationRecord | null> => {
  const liveEntitlements = await resolveAgentReadEntitlements(prisma, input)
  if (!liveEntitlementsMatchReader(liveEntitlements, input.organizationId, input.userId, input.teamId)) return null
  const row = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      OR: [buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
        { channel: commsActivityChannelWhere(input) }],
      // A ticket workspace reads only for whom opening it would (all rooms).
      AND: [await admittedTicketWorkspaceOrOtherWhere(prisma, {
        isOrganizationAdmin: false, organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
      })],
    },
    select: conversationThreadSelect,
  })
  if (!row) return null
  if (row.channel.systemChannelType === 'client_channel'
    && !(await resolveCommsActivityRoomAccess(prisma, { ...input, channelId: row.channel.id }))) return null

  const agentId = row.agentId ?? resolveGeneralThreadAgentId(row, input.userId)
  const viewer = agentId && row.channel.type === 'dm' && !row.channel.slug && !row.channel.systemChannelType
    ? { ...input, agentId, liveEntitlements } : null
  const agent = viewer && await canReadOrdinaryConversationAgent(prisma, viewer)
    ? await findConversationAgent(prisma, viewer) : null
  const [record] = await buildConversationRecords(prisma, {
    liveEntitlements,
    uoaIdentity: input.uoaIdentity,
    organizationId: input.organizationId,
    rows: [agent ? withConversationHomeLabel(row, agent.homes) : row],
    teamId: input.teamId,
    userId: input.userId,
  })
  return record ?? null
}
