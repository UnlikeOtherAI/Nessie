import { hashKey, type QueryKey } from '@tanstack/react-query'
import {
  AgentConversationRecordSchema,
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

/** Only product-owned menu state is eligible for disk. */
const sidebarReadSchema = (key: QueryKey): z.ZodTypeAny | undefined => {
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

/** Product-owned project/board facts. Identity directories are live in-memory reads. */
const directoryReadSchema = (key: QueryKey): z.ZodTypeAny | undefined => {
  if (same(key, projectKeys.all)) return ProjectRecordSchema.array()
  if (typeof key[1] === 'string' && same(key, projectKeys.boards(key[1]))) {
    return BoardRecordSchema.array()
  }
  if (typeof key[1] === 'string' && typeof key[3] === 'string'
    && same(key, taskKeys.forBoard(key[1], key[3]))) {
    return BoardTasksResponseSchema.transform((board) => ({
      ...board, tasks: board.tasks.map((task) => ({ ...task,
        ownerName: null, assigneeName: task.assigneeUserId ? null : task.assigneeName,
      })),
    }))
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
  baseUrl, me.user.id, me.context.organizationId, me.context.teamId,
])
