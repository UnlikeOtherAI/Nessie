import type { Prisma, PrismaClient } from '@prisma/client'
import {
  buildPage, decodeKeysetCursor, resolvePageLimit,
  type PaginationMeta, type UoaSessionIdentity, type AuthorizedActionContext,
} from '@nessie/schemas'
import { buildConversationSearchWhere, normalizeConversationSearch } from './agent-conversation-search.js'
import {
  buildAgentConversationArms, buildViewerThreadWhere, AGENT_CONVERSATION_CANDIDATE_LIMIT,
} from './agent-conversation-access.js'
import {
  conversationThreadSelect, type ConversationThreadRow,
} from './agent-conversation-projection.js'
import { isAgentVisibleForConversations } from './agent-conversation-rooms.js'
import { loadLastMessageAtByThread } from './channel-records.js'
import { resolveAgentReadEntitlements, type LiveEntitlements, type ResolveLiveEntitlementsDeps,
  type UoaOrgMeRequestScope } from '@nessie/runtime'

/** Shared selection: the sidebar and full browser use identical reachability, ordering and cursors. */
export type AgentConversationListInput = {
    agentId: string
    sourceActor?: AuthorizedActionContext
    uoaReadScope?: UoaOrgMeRequestScope
    /** The admitting request's UOA transport, including its assurance resolver. */
    uoaReadDeps?: ResolveLiveEntitlementsDeps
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
}

export type AgentConversationSelection = {
  rows: ConversationThreadRow[]
  lastActivityByThread: Map<string, string>
  liveEntitlements: LiveEntitlements
  meta: PaginationMeta
}

/**
 * The first `AGENT_CONVERSATION_CANDIDATE_LIMIT` of the arms' union in the
 * order each arm was read: `updated_at` descending, then id descending. A
 * thread on two arms is one candidate. Ids compare by code unit, which for a
 * lowercase uuid is Postgres's own uuid order.
 */
const newestCandidates = <Row extends { id: string; updatedAt: Date }>(rows: Row[]): Row[] =>
  [...new Map(rows.map((row) => [row.id, row])).values()]
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime()
      || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0))
    .slice(0, AGENT_CONVERSATION_CANDIDATE_LIMIT)

/** Foreign-agent visibility is checked on candidate keys and again on the hydrated page. */
const filterVisibleConversationAgents = async <Row extends { agentId: string | null }>(
  prisma: PrismaClient,
  viewer: AgentConversationListInput & { liveEntitlements: LiveEntitlements },
  rows: Row[],
): Promise<Row[]> => {
  const foreignIds = [...new Set(rows.flatMap(row =>
    row.agentId && row.agentId !== viewer.agentId ? [row.agentId] : []))]
  const visible = new Set((await Promise.all(foreignIds.map(async agentId =>
    await isAgentVisibleForConversations(prisma, { ...viewer, agentId }) ? agentId : null)))
    .filter((agentId): agentId is string => agentId !== null))
  return rows.filter(row => !row.agentId || row.agentId === viewer.agentId || visible.has(row.agentId))
}

export const selectAgentConversationPage = async (
  prisma: PrismaClient,
  input: AgentConversationListInput,
): Promise<AgentConversationSelection | null> => {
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
  const liveEntitlements = await resolveAgentReadEntitlements(prisma, input, input.uoaReadDeps)
  const viewer = { ...input, liveEntitlements }
  if (!await isAgentVisibleForConversations(prisma, viewer)) return null

  // The room and the search each narrow the list, never widen it: every
  // clause is ANDed beside the list rule rather than spread into it, which
  // carries an OR of its own.
  const search = normalizeConversationSearch(input.search)
  const narrowing: Prisma.ThreadWhereInput[] = [
    ...(input.channelId ? [{ channelId: input.channelId }] : []),
    ...(search ? [buildConversationSearchWhere(search)] : []),
    ...(search && input.publicSearchOnly ? [{ channel: {
      systemChannelType: null, type: 'standard' as const, visibility: 'public' as const,
    } }] : []),
  ]
  // `buildAgentConversationWhere` is the viewer predicate AND an OR of three
  // participation arms. One OR across a column, a binding and a JSON-path
  // EXISTS cannot walk any index in `updated_at` order, so each arm is read on
  // its own — the agent arm on `threads_agent_updated_idx` — and the union's
  // newest candidates are the newest of each arm's newest.
  const viewerWhere = buildViewerThreadWhere(input.userId, input.organizationId, input.teamId)
  const participationArms = buildAgentConversationArms(input)
  const arms = await Promise.all(participationArms.map((arm) => prisma.thread.findMany({
    where: { AND: [viewerWhere, arm, ...narrowing] },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: AGENT_CONVERSATION_CANDIDATE_LIMIT,
    select: { id: true, agentId: true, createdAt: true, updatedAt: true },
  })))
  const found = newestCandidates(arms.flat())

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
  // A conversation with another agent is listed only when that agent is
  // visible to this person: asked once per distinct agent, not once per row.
  const candidates = (await filterVisibleConversationAgents(prisma, viewer, found))
    .filter((row) => lastActivityByThread.has(row.id) || (row.agentId === null && !input.channelId))

  // A silent General row — the only row here with no activity — sorts by its
  // own creation. The record still reports `lastActivityAt: null`.
  const sortKeyOf = (row: { id: string; createdAt: Date }): number =>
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

  // The candidates were chosen on their keys alone; only the page's rows carry
  // their room, bindings and project into the record. Keys grant no access:
  // repeat the complete resource predicate in case the room changed meanwhile.
  const pageRows = await prisma.thread.findMany({
    where: { id: { in: page.data.map((row) => row.id) },
      AND: [viewerWhere, { OR: participationArms }, ...narrowing] },
    select: conversationThreadSelect,
  })
  if (!(await isAgentVisibleForConversations(prisma, viewer))) return null
  const visibleRows = await filterVisibleConversationAgents(prisma, viewer, pageRows)
  const rowsById = new Map(visibleRows.map((row) => [row.id, row]))
  return {
    rows: page.data.flatMap((row) => {
      const original = rowsById.get(row.id)
      return original ? [original] : []
    }),
    lastActivityByThread,
    liveEntitlements,
    meta: page.meta,
  }
}
