import { ApiClientError } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { AgentCardPresenter, AgentCardRespondResult } from '@nessie/schemas'

import { threadKeys } from '../threads/keys'
import { agentCardKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export type WaitingCardRef = { cardId: string; messageId: string; rootMessageId: string | null }

export const useWaitingCard = (
  channelId: string, threadId: string, rootMessageId?: string, userId?: string, teamId?: string | null,
) => {
  const api = useApiClient()
  const params = new URLSearchParams({ channelId })
  if (rootMessageId) params.set('rootMessageId', rootMessageId)
  return useQuery<{ card: WaitingCardRef | null }>({
    enabled: Boolean(userId && teamId),
    placeholderData: undefined,
    queryKey: agentCardKeys.waiting(threadId, channelId, rootMessageId, userId, teamId),
    queryFn: () => api.get(`/api/v1/agents/threads/${threadId}/waiting-card?${params}`),
    // Recover from missed close events and time-based expiry in an open tab.
    refetchInterval: query => query.state.data?.card ? 30_000 : false,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
  })
}

/** The card id is opaque; the server resolves every viewer-scoped fact. */
export const useAgentCard = (cardId: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AgentCardPresenter | null>({
    enabled: Boolean(cardId),
    placeholderData: undefined,
    retry: false,
    queryFn: async () => {
      try {
        return await apiClient.get<AgentCardPresenter>(`/api/v1/agents/agent-cards/${cardId}`)
      } catch (error) {
        // A denial replaces the cached presenter for every mounted reader.
        if (error instanceof ApiClientError && [401, 403, 404, 410].includes(error.status)) return null
        throw error
      }
    },
    queryKey: agentCardKeys.card(cardId),
    refetchInterval: (query) => query.state.data?.portrait?.outcome === 'pending' ? 3_000 : false,
  })
}

/**
 * Re-read one card. An executor review card is closed by the server when its
 * change is confirmed or rejected, which is not a press, so the renderer asks
 * for the card again when the review it opened closes.
 */
export const useRefreshAgentCard = () => {
  const queryClient = useQueryClient()
  return (cardId: string) => {
    void queryClient.invalidateQueries({ queryKey: agentCardKeys.card(cardId) })
  }
}

/** A field's answer; a multiple choice answers with its option values. */
export type AgentCardSubmittedValue = string | number | boolean | string[]

export type RespondToAgentCardInput = {
  actionKey: string
  cardId: string
  threadId: string
  values?: Record<string, AgentCardSubmittedValue>
  /**
   * The person's own words for a choice, by the choice's key. Sent apart from
   * `values` so that what somebody typed is never read as an option's value.
   */
  ownAnswers?: Record<string, string>
  /**
   * Masked field values. Held only in component state and sent only here; the
   * server places them in the encrypted credential store and records that they
   * were provided, never what they were. Never put one in a query cache.
   */
  secrets?: Record<string, string>
}

export const useRespondToAgentCard = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: RespondToAgentCardInput) =>
      apiClient.post<AgentCardRespondResult>(
        `/api/v1/agents/agent-cards/${input.cardId}/respond`,
        {
          actionKey: input.actionKey,
          ...(input.values ? { values: input.values } : {}),
          ...(input.ownAnswers && Object.keys(input.ownAnswers).length > 0
            ? { ownAnswers: input.ownAnswers }
            : {}),
          ...(input.secrets ? { secrets: input.secrets } : {}),
        },
      ),
    // The card says why a press was refused, beside the form the person is
    // correcting; the shell's generic toast must not say it a second time.
    onError: () => undefined,
    // On settle, not on success: a press can fail after the server resolved
    // the card (a dropped connection, or another door winning the claim), and
    // refreshing only on success left a resolved card looking pressable.
    onSettled: (_result, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: agentCardKeys.card(input.cardId) })
      void queryClient.invalidateQueries({ queryKey: agentCardKeys.waitingIn(input.threadId) })
      // An answer wrote a real reply, so the feed and the reply panel refresh
      // through the path they already use for any other message. (A review
      // card's press writes none; the refresh is merely redundant there.)
      void queryClient.invalidateQueries({ queryKey: threadKeys.messages(input.threadId) })
    },
  })
}
