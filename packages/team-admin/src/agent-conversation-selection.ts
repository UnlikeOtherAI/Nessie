import type { Prisma, PrismaClient } from '@prisma/client'
import {
  buildPage, decodeKeysetCursor, resolvePageLimit,
  type AgentConversationListFilter, type PaginationMeta, type UoaSessionIdentity, type AuthorizedActionContext,
} from '@nessie/schemas'
import { buildConversationSearchWhere, normalizeConversationSearch } from './agent-conversation-search.js'
import {
  boundProjectSearchWhere, conversationListFilterWhere, resolveViewerIsOrganizationAdmin,
} from './agent-conversation-filters.js'
import { afterUpdatedWhere, readAdmittedInBatches } from './feed-visible-message.js'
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
    /**
     * What the list narrows to (`AgentConversationListFilter`): Ongoing or
     * chats, or one kind of workspace. Absent, workspace threads are left out.
     */
    filter?: AgentConversationListFilter | undefined
    /** Owner or admin, when the caller knows; otherwise read from the entitlement. */
    isOrganizationAdmin?: boolean | undefined
    /** The caller's live UOA assertion, when the request carried one. */
    uoaIdentity?: UoaSessionIdentity | undefined
    userId: string
}

export type AgentConversationSelection = {
  rows: ConversationThreadRow[]
  /** The reader the page was chosen for, as the record's project names need it. */
  isOrganizationAdmin: boolean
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
  const isOrganizationAdmin = await resolveViewerIsOrganizationAdmin(prisma, { ...input, liveEntitlements })
  const projectViewer = {
    isOrganizationAdmin, organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
  }
  const search = normalizeConversationSearch(input.search)
  // A project conversation is found by its project's name only when the list
  // would show that name: the reader's own membership, as the source loader
  // reads it, never the organisation-admin shortcut.
  const [projectSearch, filters] = await Promise.all([
    search && !input.publicSearchOnly
      ? boundProjectSearchWhere(prisma, { search, viewer: { ...projectViewer, isOrganizationAdmin: false } })
      : null,
    conversationListFilterWhere(prisma, {
      agentId: input.agentId, filter: input.filter ?? {}, viewer: projectViewer,
    }),
  ])
  const narrowing: Prisma.ThreadWhereInput[] = [
    ...(input.channelId ? [{ channelId: input.channelId }] : []),
    ...filters,
    ...(search ? [buildConversationSearchWhere(search, projectSearch ? [projectSearch] : [])] : []),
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

  // A conversation is a candidate once something visible has been said in it
  // (the feed-visible rule, asked on its partial index by
  // `readAdmittedInBatches`), decided here, before the candidate limit, so
  // threads nobody has spoken in — a bound conversation whose source has not
  // reported yet, a silent check's hidden kickoff, an empty "New conversation"
  // — can neither crowd the window nor be listed. The person standing in an
  // empty one of their own is shown it by their own screen
  // (`AgentConversationList`), as before. The list across every room keeps a
  // General row regardless, because there it stands for a room the agent
  // works in; a room's own list names its General thread by the same rule as
  // any other.
  const keepsSilentGeneral = !input.channelId && !input.filter?.work
  type Candidate = { id: string; agentId: string | null; createdAt: Date; updatedAt: Date }
  const arms = await Promise.all(buildAgentConversationArms(input).map((arm) =>
    readAdmittedInBatches<Candidate>(prisma, {
      read: (after, take) => prisma.thread.findMany({
        where: { AND: [viewerWhere, arm, ...narrowing, afterUpdatedWhere(after)] },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take,
        select: { id: true, agentId: true, createdAt: true, updatedAt: true },
      }),
      admit: (row, spoken) => spoken || (keepsSilentGeneral && row.agentId === null),
      take: AGENT_CONVERSATION_CANDIDATE_LIMIT,
    })))
  const found = newestCandidates(arms.flat())

  const [lastActivityByThread, visible] = await Promise.all([
    loadLastMessageAtByThread(prisma, found.map((row) => row.id)),
    filterVisibleConversationAgents(prisma, viewer, found),
  ])
  // Activity is the newest visible message (`loadLastMessageAtByThread`), the
  // same rule the arms admitted by, so a silent sweep never lifts a row; the
  // filter below only drops a row whose visible messages were deleted between
  // the two reads.
  // A conversation with another agent is listed only when that agent is
  // visible to this person: asked once per distinct agent, not once per row.
  const candidates = visible
    .filter((row) => lastActivityByThread.has(row.id) || (keepsSilentGeneral && row.agentId === null))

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
  const pageRows = page.data.length === 0 ? [] : await prisma.thread.findMany({
    where: { id: { in: page.data.map((row) => row.id) },
      AND: [viewerWhere, { OR: buildAgentConversationArms(input) }, ...narrowing] },
    select: conversationThreadSelect,
  })
  if (!(await isAgentVisibleForConversations(prisma, viewer))) return null
  const visibleRows = await filterVisibleConversationAgents(prisma, viewer, pageRows)
  const rowsById = new Map(visibleRows.map((row) => [row.id, row]))
  return {
    isOrganizationAdmin,
    rows: page.data.flatMap((row) => {
      const original = rowsById.get(row.id)
      return original ? [original] : []
    }),
    lastActivityByThread,
    liveEntitlements,
    meta: page.meta,
  }
}
