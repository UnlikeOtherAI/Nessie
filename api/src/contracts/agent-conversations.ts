import {
  AgentConversationListFilterFields, ChannelIdSchema, CONVERSATION_SEARCH_MAX_CHARS, MAX_PAGE_LIMIT,
} from '@nessie/schemas'
import { z } from 'zod'

/**
 * The wire shape of the conversation routes that is the API's own.
 *
 * The record, the two bodies and the doorway metadata live in `@nessie/schemas`
 * because the worker and the admin import them too; what stays here is the
 * query string, whose every value arrives as text and has to be coerced before
 * it can be a limit.
 */
export const ListAgentConversationsQuerySchema = AgentConversationListFilterFields.extend({
  /** One room's conversations only (an agent DM's own list); UUID-guarded. */
  channelId: ChannelIdSchema.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).optional(),
  /** Narrows the list to conversations whose name or readable messages hold this text. */
  q: z.string().max(CONVERSATION_SEARCH_MAX_CHARS).optional(),
}).strip().refine(
  // `AgentConversationListFilterSchema`'s rule, on the query string.
  (query) => query.projectId === undefined || query.work !== undefined,
  { message: 'projectId narrows workspace threads; name work with it', path: ['projectId'] },
)
export type ListAgentConversationsQuery = z.infer<typeof ListAgentConversationsQuerySchema>
