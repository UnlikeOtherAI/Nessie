import { ApiClientError } from '@nessie/client-core'
import { useQueryClient } from '@tanstack/react-query'
import type { AgentCardPresenter, AgentCardRespondResult } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import { agentCardKeys } from './keys'

export type WaitingCardRef = { cardId: string; messageId: string; rootMessageId: string | null }

export const useWaitingCard = (
  channelId: string,
  threadId: string,
  rootMessageId?: string,
  userId?: string,
  teamId?: string | null,
) =>
  useApiQuery<{ card: WaitingCardRef | null }>({
    enabled: Boolean(userId && teamId),
    path: withQueryParams(`/api/v1/agents/threads/${threadId}/waiting-card`, { channelId, rootMessageId }),
    placeholderData: undefined,
    queryKey: agentCardKeys.waiting(threadId, channelId, rootMessageId, userId, teamId),
    refetchInterval: (query) => (query.state.data?.card ? 30_000 : false),
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
  })

/** The card id is opaque; the server resolves every viewer-scoped fact. */
export const useAgentCard = (cardId: string | undefined) =>
  useApiQuery<AgentCardPresenter | null>({
    enabled: Boolean(cardId),
    placeholderData: undefined,
    queryFn: async (apiClient) => {
      try {
        return await apiClient.get<AgentCardPresenter>(`/api/v1/agents/agent-cards/${cardId}`)
      } catch (error) {
        if (error instanceof ApiClientError && [401, 403, 404, 410].includes(error.status)) return null
        throw error
      }
    },
    queryKey: agentCardKeys.card(cardId),
    refetchInterval: (query) => (query.state.data?.portrait?.outcome === 'pending' ? 3_000 : false),
    retry: false,
  })

export const useRefreshAgentCard = () => {
  const queryClient = useQueryClient()
  return (cardId: string) => {
    void queryClient.invalidateQueries({ queryKey: agentCardKeys.card(cardId) })
  }
}

export type AgentCardSubmittedValue = string | number | boolean | string[]

export type RespondToAgentCardInput = {
  actionKey: string
  cardId: string
  threadId: string
  values?: Record<string, AgentCardSubmittedValue>
  ownAnswers?: Record<string, string>
  secrets?: Record<string, string>
}

export const useRespondToAgentCard = () =>
  useApiMutation<AgentCardRespondResult, RespondToAgentCardInput>({
    invalidateOnSettled: (_result, _error, input) => [
      agentCardKeys.card(input.cardId),
      agentCardKeys.waitingIn(input.threadId),
      threadKeys.messages(input.threadId),
    ],
    mutationFn: (apiClient, input) =>
      apiClient.post<AgentCardRespondResult>(`/api/v1/agents/agent-cards/${input.cardId}/respond`, {
        actionKey: input.actionKey,
        ...(input.values ? { values: input.values } : {}),
        ...(input.ownAnswers && Object.keys(input.ownAnswers).length > 0 ? { ownAnswers: input.ownAnswers } : {}),
        ...(input.secrets ? { secrets: input.secrets } : {}),
      }),
    onError: () => undefined,
  })
