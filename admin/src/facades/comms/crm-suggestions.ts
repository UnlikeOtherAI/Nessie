import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  CommsCrmSuggestionDecisionResponseSchema,
  CommsCrmSuggestionListResponseSchema,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

/** A personal channel's customers never reach the team's CRM, so there is nothing to ask for them. */
export const useCommsCrmSuggestions = (conversationId: string, enabled = true) => {
  const api = useApiClient()
  const retry = useCommsCrmSuggestionRetry(conversationId)
  const query = useQuery({
    enabled,
    queryKey: customerCommsKeys.crmSuggestions(conversationId),
    queryFn: async () => CommsCrmSuggestionListResponseSchema.parse(await api.get(
      `/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/crm-suggestions`,
    )),
    refetchInterval: 10_000,
  })
  return { ...query, retry }
}

export const useCommsCrmSuggestionRetry = (conversationId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input?: { messageId: string }) => CommsCrmSuggestionListResponseSchema.parse(await api.post(
      `/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/crm-suggestions/retry`,
      input?.messageId ? { messageId: input.messageId } : {},
    )),
    onError: () => undefined, // The conversation shows retry errors beside the affected card.
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: customerCommsKeys.crmSuggestions(conversationId) })
    },
  })
}

export const useCommsCrmSuggestionDecision = (conversationId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: customerCommsKeys.crmSuggestions(conversationId) }),
      client.invalidateQueries({ queryKey: customerCommsKeys.conversation(conversationId) }),
    ])
  }
  return {
    decide: useMutation({
      mutationFn: async ({ id, action, name, target }: { id: string;
        action: 'create' | 'cancel' | 'always'; name?: string;
        target?: { kind: 'person' | 'business'; provider: 'deepcrm' | 'hubspot';
          objectId: string; recordId: string } }) =>
        CommsCrmSuggestionDecisionResponseSchema.parse(await api.post(
          `/api/v1/comms/crm-suggestions/${encodeURIComponent(id)}/decision`,
          { action, ...(name === undefined ? {} : { name }), ...(target ? { target } : {}) },
        )),
      onError: () => undefined, // Each card explains a refused action in place.
      onSettled: refresh,
    }),
    confirm: useMutation({
      mutationFn: async ({ id, continuation }: { id: string; continuation: string }) =>
        CommsCrmSuggestionDecisionResponseSchema.parse(await api.post(
          `/api/v1/comms/crm-suggestions/${encodeURIComponent(id)}/confirm`,
          { continuation, confirmed: true },
        )),
      onError: () => undefined,
      onSettled: refresh,
    }),
    reconcile: useMutation({
      mutationFn: async ({ id, recordId }: { id: string; recordId: string }) =>
        CommsCrmSuggestionDecisionResponseSchema.parse(await api.post(
          `/api/v1/comms/crm-suggestions/${encodeURIComponent(id)}/reconcile`, { recordId },
        )),
      onError: () => undefined,
      onSettled: refresh,
    }),
  }
}
