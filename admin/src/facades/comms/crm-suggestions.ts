import type { QueryClient } from '@tanstack/react-query'
import {
  CommsCrmSuggestionDecisionResponseSchema,
  CommsCrmSuggestionListResponseSchema,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const quiet = () => undefined

export const useCommsCrmSuggestions = (conversationId: string, enabled = true) => {
  const retry = useCommsCrmSuggestionRetry(conversationId)
  const query = useApiQuery({
    enabled,
    queryFn: async (api) =>
      CommsCrmSuggestionListResponseSchema.parse(
        await api.get(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/crm-suggestions`),
      ),
    queryKey: customerCommsKeys.crmSuggestions(conversationId),
    refetchInterval: 10_000,
  })
  return { ...query, retry }
}

export const useCommsCrmSuggestionRetry = (conversationId: string) =>
  useApiMutation({
    mutationFn: async (api, input?: { messageId: string }) =>
      CommsCrmSuggestionListResponseSchema.parse(
        await api.post(
          `/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/crm-suggestions/retry`,
          input?.messageId ? { messageId: input.messageId } : {},
        ),
      ),
    onError: quiet,
    onSettled: async (_d, _e, _v, { queryClient }) => {
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.crmSuggestions(conversationId) })
    },
  })

export const useCommsCrmSuggestionDecision = (conversationId: string) => {
  const onSettled = async (
    _d: unknown, _e: Error | null,
    _v: unknown, { queryClient }: { queryClient: QueryClient }
  ) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.crmSuggestions(conversationId) }),
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.conversation(conversationId) }),
    ])
  }
  return {
    decide: useApiMutation({
      mutationFn: async (
        api,
        { id, action, name, target }: {
          id: string
          action: 'create' | 'cancel' | 'always'
          name?: string
          target?: { kind: 'person' | 'business'; provider: 'deepcrm' | 'hubspot'; objectId: string; recordId: string }
        },
      ) =>
        CommsCrmSuggestionDecisionResponseSchema.parse(
          await api.post(`/api/v1/comms/crm-suggestions/${encodeURIComponent(id)}/decision`, {
            action,
            ...(name === undefined ? {} : { name }),
            ...(target ? { target } : {}),
          }),
        ),
      onError: quiet,
      onSettled,
    }),
    confirm: useApiMutation({
      mutationFn: async (api, { id, continuation }: { id: string; continuation: string }) =>
        CommsCrmSuggestionDecisionResponseSchema.parse(
          await api.post(`/api/v1/comms/crm-suggestions/${encodeURIComponent(id)}/confirm`, { continuation, confirmed: true }),
        ),
      onError: quiet,
      onSettled,
    }),
    reconcile: useApiMutation({
      mutationFn: async (api, { id, recordId }: { id: string; recordId: string }) =>
        CommsCrmSuggestionDecisionResponseSchema.parse(
          await api.post(`/api/v1/comms/crm-suggestions/${encodeURIComponent(id)}/reconcile`, { recordId }),
        ),
      onError: quiet,
      onSettled,
    }),
  }
}
