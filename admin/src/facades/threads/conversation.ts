import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { AgentConversationRecord, RenameThreadBody } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { useApiMutation } from '../shared/api-hooks'
import { threadKeys } from './keys'

// Kept apart from `hooks.ts`, which owns the SSE stream and reads
// `import.meta.env` at module scope: a conversation list asks for the record
// of the conversation on screen, and must not drag the stream in with it.

export const useRenameThread = () =>
  useApiMutation<AgentConversationRecord, { threadId: string } & RenameThreadBody>({
    mutationFn: (apiClient, { threadId, ...body }) =>
      apiClient.patch<AgentConversationRecord>(`/api/v1/agents/threads/${encodeURIComponent(threadId)}`, body),
    onSuccess: (conversation, _input, { queryClient }) => {
      queryClient.setQueryData(threadKeys.conversation(conversation.id), conversation)
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(conversation.agentId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
  })

/**
 * One thread read as a conversation with an agent.
 *
 * The read behind a conversation card and behind the conversation header's
 * title. It carries no state of its own: the card renders whatever this says
 * right now, which is why a status is never stored in the message metadata
 * that pointed at it. A 404 is the honest answer for a thread this viewer
 * cannot see, and the card renders the withheld idiom for it rather than
 * retrying.
 */
export const useConversation = (
  threadId?: string,
  options: {
    enabled?: boolean
    /**
     * A number, or a function of the record so far: a card watches a running
     * conversation closely and a finished one slowly, and deriving that from
     * the answer keeps it one query rather than two observers arguing about
     * the cadence of one key.
     */
    refetchInterval?:
      | number
      | ((record: AgentConversationRecord | undefined, error: unknown) => number | false)
  } = {},
) => {
  const apiClient = useApiClient()
  const { refetchInterval } = options

  return useQuery<AgentConversationRecord>({
    enabled: Boolean(threadId) && (options.enabled ?? true),
    placeholderData: keepPreviousData,
    queryKey: threadKeys.conversation(threadId),
    queryFn: () =>
      apiClient.get(`/api/v1/agents/threads/${encodeURIComponent(threadId ?? '')}/conversation`),
    ...(refetchInterval === undefined
      ? {}
      : {
          refetchInterval: typeof refetchInterval === 'function'
            ? (query: { state: { data?: AgentConversationRecord; error?: unknown } }) =>
                refetchInterval(query.state.data, query.state.error)
            : refetchInterval,
        }),
  })
}
