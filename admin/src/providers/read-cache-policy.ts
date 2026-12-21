import { DEV_CACHE_KEY } from '../lib/dev-snapshots'
import { sha256Hex } from '../lib/sha256-hex'
import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'
import {
  AgentConversationSummarySchema, AgentDmNavigationRecordSchema,
  FavoriteRecordSchema, PaginationMetaSchema,
  SavedBoardCardsSchema, SavedBoardDefinitionSchema, SavedProjectRecordSchema,
  SavedProjectDirectoryEntrySchema, type MeResponse,
} from '@nessie/schemas'
import { z } from 'zod'
import { READ_CACHE_KEY, type ReadRetirement } from '../lib/read-query-cache'
import { scopedContentStorageKey, teamContentKey } from '../lib/team-content-context'
import { agentKeys } from '../facades/agents/keys'
import { channelKeys } from '../facades/channels/keys'
import { favoriteKeys } from '../facades/favorites/keys'
import { projectKeys } from '../facades/projects/keys'
import { taskKeys } from '../facades/tasks/keys'
import { paginationKeys } from '../lib/query-keys'
import {
  AgentNavigationSchema, ChannelNavigationSchema, ExecutorNavigationSchema, UserNavigationSchema,
} from '../lib/navigation-read-projections'
import { userKeys } from '../facades/users/keys'
import { executorKeys } from '../facades/executors/keys'
import { projectSavedKnowledgeRead } from '../facades/knowledge/navigation-cache'

const same = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b)

/** Known computer doorways survive time-based expiry and ordinary cache pressure. */
export const retainCachedRead = (key: QueryKey): boolean => same(key, executorKeys.navigation)

/**
 * The parts of one agent: the third segment of a key shaped
 * `['agents', <agentId>, <part>, …]`, from `agentKeys` and `agentTodoKeys`.
 * The paged list shares the root (`['agents', <params>, <cursor>, …]`), so a
 * part is recognised by its name rather than by its position.
 */
const PER_AGENT_READS: ReadonlySet<unknown> = new Set([
  'activity', 'children', 'communication', 'communications', 'conversations', 'documents',
  'email-trigger-options', 'messages', 'model-funding', 'run-failures', 'runs', 'skills', 'status',
  'todo-items', 'todo-templates', 'todos', 'trigger-sources', 'triggers',
])

/** `agentKeys.detail(agentId, contentScope)`: the agent's own record. */
const isAgentRecordRead = (key: QueryKey): boolean => {
  const [, agentId, , contentScope] = key
  return typeof agentId === 'string' && key.length === 4
    && (contentScope === null || typeof contentScope === 'string')
    && same(key, agentKeys.detail(agentId, contentScope))
}

/** One part of one agent, which speaks for itself and never for the agent. */
const isAgentPartRead = (key: QueryKey): boolean =>
  key[0] === agentKeys.all[0] && typeof key[1] === 'string' && PER_AGENT_READS.has(key[2])

/** A canonical refusal must retire derived records before React effects run. */
export const deniedReadFamilies = (key: QueryKey): QueryKey[] => {
  if (same(key, executorKeys.all)) return [executorKeys.all]
  if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, executorKeys.sessionView(key[1], key[3]))) return [key]
  if (key[0] === agentKeys.all[0]) {
    // Availability is a separate, polled projection. Its 404 cannot revoke
    // conversations that the same reader just fetched successfully.
    if (key[2] === 'availability') return [key]
    // Suggestions require a private agent home. Their refusal says nothing
    // about the conversation lists this reader is allowed to open.
    if (key[2] === 'conversations' && key[3] === 'suggestions') return [key]
    // Telephone voice and the model options are one panel's read beside the
    // agent, keyed under a word of their own (`['agents', 'telephone-voice', …]`,
    // `['agents', 'models', …]`). Falling through to every `['agents', …]`
    // query let a telephone-voice 404 retire the open agent page itself: the
    // Personal Assistant's Settings rendered, then said it could not be found.
    if (key[1] === 'telephone-voice' || key[1] === 'models') return [key]
    // Only the agent's own record can say the agent is gone for this reader.
    // Its refusal retires that agent's reads and nothing of the list's: the
    // list is re-read on its own schedule and drops the row itself if so.
    if (isAgentRecordRead(key)) return [[agentKeys.all[0], key[1]]]
    // A part of an agent — its skills, status, documents, triggers — retires
    // that part and nothing beside it. Two defects came from letting a part
    // speak for more than itself. Jakub, 2026-10-21: "agents disappear right
    // after loading" was one refused status read retiring every
    // `['agents', …]` query, list and menu included. Ondrej, 2026-11-10:
    // "skills and tools are not loading" was `/api/v1/agents/:id/skills`
    // answering 404 for an agent whose record had just loaded; the refusal
    // retired the record with it, so the whole page said the agent could not
    // be found and every other tab went with the one that had failed. The
    // record is asked again instead (`retireDeniedRead`), and its own answer
    // decides.
    if (isAgentPartRead(key)) return [[agentKeys.all[0], key[1], key[2]]]
    return [agentKeys.all]
  }
  if (same(key, channelKeys.all)) return [channelKeys.all, agentKeys.all]
  if (key[0] === channelKeys.all[0]) return [key]
  if (key[0] === projectKeys.all[0]) {
    // A section can be member-only in a project that the reader can still open.
    // Keep canonical project and board list refusals clearing their derived data.
    if (typeof key[1] === 'string' && key.length >= 3 && key[1] !== projectKeys.directory[1]
      && !same(key, projectKeys.boards(key[1])) && !same(key, projectKeys.archivedBoards(key[1]))) return [key]
    return [projectKeys.all, taskKeys.all]
  }
  if (key[0] === taskKeys.presentedAll[0]) return [taskKeys.presentedAll, taskKeys.all]
  // The board endpoint returns 404 for both a missing board and lost project
  // access. Retire that project's task reads and cross-project task arrays;
  // dedicated reads for unrelated projects stay intact.
  if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.forBoard(key[1], key[3]))) return [taskKeys.forProject(key[1]),
    taskKeys.forProject(), taskKeys.listedAll, taskKeys.ticketSearchAll]
  return [key]
}

/**
 * A single room's refusal removes that doorway, without retiring other rooms.
 * A refused part of an agent asks for the agent's record again: if the agent
 * really is gone for this reader, the record's own refusal retires the rest.
 */
export const retireDeniedRead = (client: QueryClient, key: QueryKey): ReadRetirement => {
  if (isAgentPartRead(key)) {
    return { families: [], revisions: [], recheck: [[agentKeys.all[0], key[1], 'detail']] }
  }
  const id = key[2]
  if (typeof id !== 'string' || !same(key, channelKeys.detail(id))) return { families: [], revisions: [] }
  return {
    revisions: [channelKeys.all, channelKeys.navigation, channelKeys.agentNavigation].map(queryKey => ({
      key: queryKey,
      update: (rows: unknown) => Array.isArray(rows) ? rows.filter(row => row.id !== id) : rows,
    })),
    families: client.getQueryCache().getAll().filter(query => query.queryKey[0] === agentKeys.all[0]
      && query.queryKey[2] === 'conversations' && query.queryKey[4] === id).map(query => query.queryKey),
  }
}
const ConversationPagesSchema = z.object({
  pages: z.array(z.object({
    data: AgentConversationSummarySchema.array(),
    meta: PaginationMetaSchema.optional(),
  })).min(1),
  pageParams: z.array(z.unknown()),
})
const DirectoryPageSchema = z.object({
  data: SavedProjectDirectoryEntrySchema.array(),
  meta: PaginationMetaSchema.optional(),
})

/** Match the screen factory, including the whole resolved page identity. */
const isDirectoryPage = (key: QueryKey): boolean => {
  const [, , params, cursor, direction, limit] = key
  if (typeof params !== 'string' || (cursor !== null && typeof cursor !== 'string')
    || (direction !== 'forward' && direction !== 'backward')
    || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) return false
  // The directory currently has no filters. A future search must explicitly
  // review persistence, rather than saving what somebody typed by default.
  return params === JSON.stringify({})
    && same(key, paginationKeys.page(projectKeys.directory, params, cursor ?? undefined, direction, limit))
}

/** Product schemas strip unknown fields at every nested boundary. */
export const projectCachedRead = (key: QueryKey, data: unknown): unknown | undefined => {
  if (key[0] === 'agents' && key[2] === 'conversations' && key[3] === 'sidebar') {
    // `bound` is the half of the DM's list (Ongoing or the chats), never typed text.
    const [, agentId, , , channelId, pageSize, bound] = key
    if (typeof agentId !== 'string' || typeof channelId !== 'string'
      || typeof pageSize !== 'number' || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200
      || (bound !== '' && bound !== 'only' && bound !== 'exclude')
      || !same(key, agentKeys.sidebarConversations(agentId, channelId, pageSize, bound))) return undefined
    const result = ConversationPagesSchema.safeParse(data)
    const first = result.success ? result.data.pages[0] : undefined
    return first ? { pages: [first], pageParams: [undefined] } : undefined
  }
  let schema: z.ZodTypeAny | undefined
  if (same(key, agentKeys.menu('visible')) || same(key, agentKeys.menu('all'))) schema = AgentNavigationSchema.array()
  else if (same(key, channelKeys.agentNavigation)) schema = AgentDmNavigationRecordSchema.array()
  else if (same(key, channelKeys.navigation)) schema = ChannelNavigationSchema.array()
  else if (same(key, userKeys.navigation)) schema = UserNavigationSchema.array()
  else if (same(key, executorKeys.navigation)) schema = ExecutorNavigationSchema.array()
  else if (same(key, favoriteKeys.all)) schema = FavoriteRecordSchema.array()
  else if (same(key, projectKeys.all)) schema = SavedProjectRecordSchema.array()
  else if (isDirectoryPage(key)) schema = DirectoryPageSchema
  else if (typeof key[1] === 'string' && same(key, projectKeys.boards(key[1]))) schema = SavedBoardDefinitionSchema.array()
  else if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.boardCards(key[1], key[3]))) schema = SavedBoardCardsSchema
  const result = schema?.safeParse(data)
  return result?.success ? result.data : projectSavedKnowledgeRead(key, data)
}

/** Live admission determines the binding; the stored scope never carries authority fields. */
export const readCacheScope = (baseUrl: string, me: MeResponse): string => {
  const authority = JSON.stringify([
    baseUrl.replace(/\/$/, ''), me.user.id, me.context.organizationId, me.context.projectId, me.context.teamId,
    [...me.user.roleIds].sort(), me.user.superAdmin, me.context.allowedSections?.slice().sort(),
    (me.memberships ?? []).map((membership) => [
      membership.organizationId, membership.role,
      membership.projects.map((project) => [project.projectId,
        project.teams.map((team) => [team.teamId, team.organizationWide ?? false]).sort(),
      ]).sort(),
    ]).sort(),
  ])
  return sha256Hex(authority)
}

const SessionReadHintsSchema = z.object({
  sub: z.string().min(1), org: z.string().min(1), team: z.string().min(1),
})

/** Structural bearer hints address deletion only; they never admit or activate content. */
export const retireSessionReadSnapshot = (
  storage: () => Pick<Storage, 'removeItem'>,
  apiOrigin: string,
  expectedToken: string | null,
  currentToken: string | null,
): void => {
  if (!expectedToken || expectedToken !== currentToken) return
  try {
    const parts = expectedToken.split('.')
    if (parts.length !== 3 || parts.some((part) => !part)) return
    const payload = parts[1]!.replace(/-/g, '+').replace(/_/g, '/')
    const padded = payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), '=')
    const parsed = SessionReadHintsSchema.safeParse(JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(padded), (character) => character.charCodeAt(0)),
    )))
    if (!parsed.success) return
    const key = scopedContentStorageKey(READ_CACHE_KEY, { key: teamContentKey({
      apiOrigin, userId: parsed.data.sub, organizationId: parsed.data.org, teamId: parsed.data.team,
    }) })
    if (key) {
      storage().removeItem(key)
      storage().removeItem(key.slice(0, -READ_CACHE_KEY.length) + DEV_CACHE_KEY)
    }
  } catch { /* Optional storage or malformed deletion hints cannot block session recovery. */ }
}
