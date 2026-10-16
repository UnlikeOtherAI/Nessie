import { hashKey, type QueryKey } from '@tanstack/react-query'
import {
  AgentConversationRecordSchema,
  BoardRecordSchema,
  BoardTasksResponseSchema,
  FavoriteRecordSchema,
  PaginationMetaSchema,
  PersonalAssistantStateResponseSchema,
  ProjectRecordSchema,
  TeamApiRecordSchema,
  type AgentConversationRecord,
  type MeResponse,
} from '@nessie/schemas'
import { z } from 'zod'
import { agentKeys } from '../facades/agents/keys'
import { channelKeys } from '../facades/channels/keys'
import { favoriteKeys } from '../facades/favorites/keys'
import { organizationKeys } from '../facades/organization/keys'
import { personalAssistantKeys } from '../facades/personal-assistant/keys'
import { projectKeys } from '../facades/projects/keys'
import { taskKeys } from '../facades/tasks/keys'
import { teamKeys } from '../facades/team/keys'
import { userKeys } from '../facades/users/keys'

const same = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b)

/**
 * The reads the Channels sidebar and the rail are drawn from, beside the
 * directories and boards: a reload paints the whole menu from them before the
 * network answers, rather than growing it row by row as each read lands.
 */
const sidebarReadSchema = (key: QueryKey): z.ZodTypeAny | undefined => {
  // People and agent rows can contain live UOA labels, avatars and
  // membership-derived owner state. They must be fetched from the API each
  // session rather than restored from browser storage.
  if (same(key, agentKeys.all) || same(key, agentKeys.allScopes)) return undefined
  if (same(key, favoriteKeys.all)) return FavoriteRecordSchema.array()
  if (same(key, userKeys.all)) return undefined
  if (same(key, personalAssistantKeys.all)) return PersonalAssistantStateResponseSchema.nullable()
  if (same(key, organizationKeys.current)) return undefined
  return undefined
}

const ConversationPagesSchema = z.object({
  pages: z.array(z.object({
    data: AgentConversationRecordSchema.array(),
    meta: PaginationMetaSchema.optional(),
  })).min(1),
  pageParams: z.array(z.unknown()),
})

/**
 * An agent DM's conversations (`agentKeys.roomConversations`): the Channels
 * menu's opening list in Tree, or the first page of the DM home's list.
 *
 * Only the first page is kept, with its page parameter restored as the
 * `undefined` JSON cannot hold, and each row loses what is not a name: the
 * preview is a message body and the active run is live state, so a restored
 * row says neither until its refresh lands.
 */
const projectRoomConversations = (key: QueryKey, data: unknown): unknown | undefined => {
  const [, agentId, , , channelId, pageSize] = key
  if (typeof agentId !== 'string' || typeof channelId !== 'string') return undefined
  if (pageSize !== null && typeof pageSize !== 'number') return undefined
  if (!same(key, agentKeys.roomConversations(agentId, channelId, pageSize))) return undefined
  const parsed = ConversationPagesSchema.safeParse(data)
  if (!parsed.success) return undefined
  const [first] = parsed.data.pages
  if (!first) return undefined
  const redact = (row: AgentConversationRecord): AgentConversationRecord => ({
    ...row,
    activeRun: null,
    lastMessagePreview: null,
  })
  return {
    pages: [{ ...first, data: first.data.map(redact) }],
    pageParams: [undefined],
  }
}

/** Project/channel/team directories, project boards and board cards. */
const directoryReadSchema = (key: QueryKey): z.ZodTypeAny | undefined => {
  // Channel and project labels can contain UOA-owned hierarchy names and
  // project directories can nest live people. Team ownership/provider flags
  // remain useful to cache, but a bound team's live name is redacted.
  if (same(key, channelKeys.all)
    || same(key, projectKeys.directory)) return undefined
  if (same(key, projectKeys.all)) return ProjectRecordSchema.array()
  if (same(key, teamKeys.all)) return z.array(TeamApiRecordSchema).transform((teams) =>
    teams.map((team) => team.externallyManaged ? { ...team, name: null } : team))
  if (typeof key[1] === 'string' && same(key, projectKeys.boards(key[1]))) {
    return BoardRecordSchema.array()
  }
  if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.forBoard(key[1], key[3]))) {
    return BoardTasksResponseSchema
  }
  return undefined
}

/**
 * Deliberate allowlist: no credentials, mail, message/document bodies, live
 * runs or linked external accounts.
 */
export const projectCachedRead = (key: QueryKey, data: unknown): unknown | undefined => {
  if (key[0] === 'agents' && key[2] === 'conversations' && key[3] === 'room') {
    return projectRoomConversations(key, data)
  }
  const result = (sidebarReadSchema(key) ?? directoryReadSchema(key))?.safeParse(data)
  return result?.success ? result.data : undefined
}

/** Only called with the live /me response, before authenticated children render. */
export const readCacheScope = (baseUrl: string, me: MeResponse): string => JSON.stringify([
  baseUrl, me.user.id, me.context.organizationId, me.context.projectId, me.context.teamId,
])

/**
 * Bound identity and entitlement-backed reads are always fetched from UOA/API.
 * Local installations keep entitlement-sensitive disk scopes so a role reduction
 * cannot restore a snapshot written under the prior local grant.
 */
export const readCacheScopeForSession = (baseUrl: string, me: MeResponse): string =>
  me.auth.providerType === 'uoa' ? '' : JSON.stringify([
    readCacheScope(baseUrl, me),
    me.user.roleIds,
    me.user.superAdmin,
    me.memberships ?? [],
  ])
