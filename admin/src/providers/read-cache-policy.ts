import { Sha256 } from '@aws-crypto/sha256-js'
import { hashKey, type QueryKey } from '@tanstack/react-query'
import {
  AgentConversationSummarySchema, AgentDmNavigationRecordSchema, AgentMenuRecordSchema,
  BoardTasksResponseSchema, ChannelRecordSchema, FavoriteRecordSchema,
  PaginationMetaSchema, ProjectDirectoryEntrySchema, SavedBoardCardsSchema,
  SavedBoardDefinitionSchema, SavedProjectDirectoryEntrySchema, SavedProjectRecordSchema,
  TeamApiRecordSchema, type MeResponse,
} from '@nessie/schemas'
import { z } from 'zod'
import { READ_CACHE_KEY } from '../lib/read-query-cache'
import { scopedContentStorageKey, teamContentKey } from '../lib/team-content-context'
import { agentKeys } from '../facades/agents/keys'
import { channelKeys } from '../facades/channels/keys'
import { favoriteKeys } from '../facades/favorites/keys'
import { projectKeys } from '../facades/projects/keys'
import { taskKeys } from '../facades/tasks/keys'
import { paginationKeys } from '../lib/query-keys'
import { teamKeys } from '../facades/team/keys'

const same = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b)

/** A canonical refusal retires derived records before React effects run. */
export const deniedReadFamilies = (key: QueryKey): QueryKey[] => {
  if (key[0] === agentKeys.all[0]) return [agentKeys.all]
  if (key[0] === channelKeys.all[0]) return [channelKeys.all, agentKeys.all]
  if (key[0] === projectKeys.all[0]) return [projectKeys.all, taskKeys.all]
  if (key[0] === taskKeys.presentedAll[0]) return [taskKeys.presentedAll, taskKeys.all]
  if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.forBoard(key[1], key[3]))) {
    return [taskKeys.forProject(key[1]), taskKeys.forProject(), taskKeys.listedAll, taskKeys.ticketSearchAll]
  }
  return [key]
}

const ConversationPagesSchema = z.object({
  pages: z.array(z.object({
    data: AgentConversationSummarySchema.array(), meta: PaginationMetaSchema.optional(),
  })).min(1),
  pageParams: z.array(z.unknown()),
})
const DirectoryPageSchema = z.object({
  data: SavedProjectDirectoryEntrySchema.array(), meta: PaginationMetaSchema.optional(),
})
const isDirectoryPage = (key: QueryKey): boolean => {
  const [, , params, cursor, direction, limit] = key
  if (typeof params !== 'string' || (cursor !== null && typeof cursor !== 'string')
    || (direction !== 'forward' && direction !== 'backward')
    || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) return false
  return params === JSON.stringify({})
    && same(key, paginationKeys.page(projectKeys.directory, params, cursor ?? undefined, direction, limit))
}

/** Allowlist: persisted reads are schema projected; credentials and message/document bodies stay out. */
export const projectCachedRead = (key: QueryKey, data: unknown): unknown | undefined => {
  if (key[0] === 'agents' && key[2] === 'conversations' && key[3] === 'sidebar') {
    const [, agentId, , , channelId, pageSize] = key
    if (typeof agentId !== 'string' || typeof channelId !== 'string' || typeof pageSize !== 'number'
      || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200
      || !same(key, agentKeys.sidebarConversations(agentId, channelId, pageSize))) return undefined
    const result = ConversationPagesSchema.safeParse(data)
    const first = result.success ? result.data.pages[0] : undefined
    return first ? { pages: [first], pageParams: [undefined] } : undefined
  }
  if (same(key, channelKeys.all)) {
    const result = ChannelRecordSchema.array().safeParse(data)
    // Human DM labels come from the live people directory. Keep their channel
    // IDs out of the saved list too, so a cache can never copy a profile label.
    return result.success ? result.data.filter((channel) => !channel.dmUserId) : undefined
  }
  let schema: z.ZodTypeAny | undefined
  if (same(key, agentKeys.menu('visible')) || same(key, agentKeys.menu('all'))) schema = AgentMenuRecordSchema.array()
  else if (same(key, channelKeys.agentNavigation)) schema = AgentDmNavigationRecordSchema.array()
  else if (same(key, projectKeys.all)) schema = SavedProjectRecordSchema.array()
  else if (same(key, projectKeys.directory)) schema = ProjectDirectoryEntrySchema.array()
  else if (same(key, teamKeys.all)) schema = TeamApiRecordSchema.array()
  else if (same(key, favoriteKeys.all)) schema = FavoriteRecordSchema.array()
  else if (isDirectoryPage(key)) schema = DirectoryPageSchema
  else if (typeof key[1] === 'string' && same(key, projectKeys.boards(key[1]))) schema = SavedBoardDefinitionSchema.array()
  else if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.boardCards(key[1], key[3]))) schema = SavedBoardCardsSchema
  else if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.forBoard(key[1], key[3]))) schema = BoardTasksResponseSchema
  const result = schema?.safeParse(data)
  return result?.success ? result.data : undefined
}

/** The in-memory fingerprint includes live admission; storage gets only its digest. */
export const readCacheScope = (baseUrl: string, me: MeResponse): string => {
  const authority = JSON.stringify([
    baseUrl.replace(/\/$/, ''), me.user.id, me.context.organizationId, me.context.projectId, me.context.teamId,
  ])
  const digest = new Sha256()
  digest.update(authority)
  return Array.from(digest.digestSync(), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Only a positively identified local bootstrap install may retain a disk read snapshot. */
export const readCacheScopeForSession = (baseUrl: string, me: MeResponse): string =>
  me.auth?.providerId === 'local' && me.auth.providerType === 'local-bootstrap'
    ? JSON.stringify(['local-install', readCacheScope(baseUrl, me), [...me.user.roleIds].sort(),
      me.user.superAdmin, me.memberships ?? []]) : ''

const SessionReadHintsSchema = z.object({ sub: z.string().min(1), org: z.string().min(1), team: z.string().min(1) })

/** Structural bearer hints address deletion only; they never admit or activate content. */
export const retireSessionReadSnapshot = (
  storage: () => Pick<Storage, 'removeItem'>, apiOrigin: string,
  expectedToken: string | null, currentToken: string | null,
): void => {
  if (!expectedToken || expectedToken !== currentToken) return
  try {
    const parts = expectedToken.split('.')
    if (parts.length !== 3 || parts.some((part) => !part)) return
    const payload = parts[1]!.replace(/-/g, '+').replace(/_/g, '/')
    const parsed = SessionReadHintsSchema.safeParse(JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(payload), (character) => character.charCodeAt(0)),
    )))
    if (!parsed.success) return
    const key = scopedContentStorageKey(READ_CACHE_KEY, { key: teamContentKey({
      apiOrigin, userId: parsed.data.sub, organizationId: parsed.data.org, teamId: parsed.data.team,
    }) })
    if (key) storage().removeItem(key)
  } catch { /* Optional storage or malformed deletion hints cannot block recovery. */ }
}
