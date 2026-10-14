import { hashKey, type QueryKey } from '@tanstack/react-query'
import {
  AgentConversationRecordSchema,
  AgentRecordSchema,
  BoardRecordSchema,
  BoardTasksResponseSchema,
  FavoriteRecordSchema,
  PaginationMetaSchema,
  ProjectRecordSchema,
  type AgentConversationRecord,
  type MeResponse,
} from '@nessie/schemas'
import { z } from 'zod'
import { agentKeys } from '../facades/agents/keys'
import { favoriteKeys } from '../facades/favorites/keys'
import { projectKeys } from '../facades/projects/keys'
import { taskKeys } from '../facades/tasks/keys'

const same = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b)

/**
 * The reads the Channels sidebar and the rail are drawn from, beside the
 * product directories and boards. Human profiles and UOA organisation/team
 * names and membership reads remain in memory and refresh from the API.
 */
const sidebarReadSchema = (key: QueryKey): z.ZodTypeAny | undefined => {
  if (same(key, agentKeys.all) || same(key, agentKeys.allScopes)) return AgentRecordSchema.omit({ owner: true }).array()
  if (same(key, favoriteKeys.all)) return FavoriteRecordSchema.array()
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

/** Product project directories, boards and cards; never UOA hierarchy. */
const directoryReadSchema = (key: QueryKey): z.ZodTypeAny | undefined => {
  if (same(key, projectKeys.all)) return ProjectRecordSchema.array()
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
 * Deliberate allowlist: no human profiles, UOA organisation/team hierarchy,
 * credentials, mail, message/document bodies, live runs or linked accounts.
 */
export const projectCachedRead = (key: QueryKey, data: unknown): unknown | undefined => {
  if (key[0] === 'agents' && key[2] === 'conversations' && key[3] === 'room') {
    return projectRoomConversations(key, data)
  }
  const result = (sidebarReadSchema(key) ?? directoryReadSchema(key))?.safeParse(data)
  if (!result?.success) return undefined
  if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.forBoard(key[1], key[3]))) {
    const cards = BoardTasksResponseSchema.parse(result.data)
    return { ...cards, tasks: cards.tasks.map((card) => ({
      ...card, ownerName: null, assigneeName: card.assigneeUserId || card.assigneeDelegated ? null : card.assigneeName,
    })) }
  }
  return result.data
}

/** Only called with the live /me response, before authenticated children render. */
export const readCacheScope = (baseUrl: string, me: MeResponse): string => JSON.stringify([
  baseUrl,
  me.user.id,
  me.context.organizationId,
  me.context.projectId,
  me.context.teamId,
  [...me.user.roleIds].sort(),
  me.user.superAdmin,
  (me.memberships ?? []).map((membership) => [
    membership.organizationId,
    membership.role,
    membership.projects.map((project) => [
      project.projectId, project.teams.map((team) => [team.teamId, team.organizationWide ?? false]).sort(),
    ]).sort(),
  ]).sort(),
])
