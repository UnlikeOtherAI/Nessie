import {
  ConversationSourceRecordSchema,
  MoveConversationUpdatesResultSchema,
  type ConversationSourceRecord,
  type MoveConversationUpdatesResult,
} from '@nessie/schemas'

import { useApiMutation, useApiQuery } from '../../shared/api-hooks'
import { threadKeys } from '../../threads/keys'
import { triggerKeys } from '../../triggers/keys'
import { agentKeys } from '../keys'

/**
 * What reports into a conversation of a person's agent DM, and moving it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). Both
 * answer only the DM's own person; anybody else reads a missing thread.
 */

const threadPath = (threadId: string) => `/api/v1/agents/threads/${encodeURIComponent(threadId)}`

/**
 * The conversation's sources, for its Triggers tab. A source the reader did
 * not set up, or may not read, comes with its kind and `name: null`. Keyed
 * under the conversation's own record, so `conversation.updated` (which
 * refetches that record) refreshes it too.
 */
export const useConversationSources = (threadId: string | undefined, enabled = true) =>
  useApiQuery<ConversationSourceRecord[]>({
    enabled: Boolean(threadId) && enabled,
    path: threadId ? `${threadPath(threadId)}/sources` : undefined,
    queryKey: threadKeys.conversationSources(threadId),
    schema: ConversationSourceRecordSchema.array(),
  })

export type MoveConversationUpdatesInput = {
  agentId: string
  /** One per press of the menu item; a retry of that press sends the same one. */
  clientRequestId: string
  threadId: string
}

/**
 * Moves everything that reports into the conversation to a new one. The same
 * `clientRequestId` with the same body answers `repeated: true` with the first
 * result, so a retry after a lost answer opens no second conversation.
 */
export const useMoveConversationUpdates = () =>
  useApiMutation<MoveConversationUpdatesResult, MoveConversationUpdatesInput>({
    invalidate: (result, input) => [
      agentKeys.conversations(input.agentId),
      agentKeys.triggers(input.agentId),
      triggerKeys.all,
      threadKeys.conversation(input.threadId),
      threadKeys.conversation(result.threadId),
    ],
    mutationFn: (apiClient, { clientRequestId, threadId }) =>
      apiClient.post(`${threadPath(threadId)}/move-updates`, { clientRequestId, to: 'new' }, undefined,
        MoveConversationUpdatesResultSchema),
  })
