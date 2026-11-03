import type { PrismaClient } from '@prisma/client'
import {
  buildPage, decodeKeysetCursor, resolvePageLimit,
  type PaginationMeta, type UoaSessionIdentity, type AuthorizedActionContext,
} from '@nessie/schemas'
import { buildConversationSearchWhere, normalizeConversationSearch } from './agent-conversation-search.js'
import { buildAgentConversationWhere, AGENT_CONVERSATION_CANDIDATE_LIMIT } from './agent-conversation-access.js'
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
      && !await isAgentVisibleForConversations(prisma, { ...viewer, agentId: row.agentId }) ? null : row))
  const candidates = reachableRows.filter((row): row is NonNullable<typeof row> => row !== null)
    .filter((row) => lastActivityByThread.has(row.id) || (row.agentId === null && !input.channelId))

  // Nothing to list is an empty page for an agent this person can see — their
  // own assistant's DM before anything is said in it included — and a 404 only
  // for one they cannot.
  if (candidates.length === 0 && !(await isAgentVisibleForConversations(prisma, viewer))) {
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
    rows: page.data.flatMap((row) => {
      const original = rowsById.get(row.id)
      return original ? [original] : []
    }),
    lastActivityByThread,
    liveEntitlements,
    meta: page.meta,
  }
}
