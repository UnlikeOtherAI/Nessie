import {
  CommsConversationTicketsSchema,
  CommsTicketDraftSchema,
  TaskRecordSchema,
  type CommsTicketDraftInput,
  type CreateCommsConversationTicketInput,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { customerCommsKeys } from './keys'

const path = (value: string) => encodeURIComponent(value)

/** Writes nothing; each call is one paid model call, so it never retries by itself. */
export const useDraftConversationTicket = (conversationId: string) => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async (input: CommsTicketDraftInput) =>
      CommsTicketDraftSchema.parse(await api.post(`/api/v1/comms/conversations/${path(conversationId)}/ticket-draft`, input)),
    retry: false,
    onError: () => undefined,
  })
}

export const useCreateConversationTicket = (conversationId: string) =>
  useApiMutation({
    invalidate: [taskKeys.all, customerCommsKeys.conversationTickets(conversationId)],
    mutationFn: async (api, input: CreateCommsConversationTicketInput) =>
      TaskRecordSchema.parse(await api.post(`/api/v1/comms/conversations/${path(conversationId)}/tickets`, input)),
    onError: () => undefined,
  })

export const useConversationTickets = (conversationId: string) =>
  useApiQuery({
    queryFn: async (api) =>
      CommsConversationTicketsSchema.parse(await api.get(`/api/v1/comms/conversations/${path(conversationId)}/tickets`)),
    queryKey: customerCommsKeys.conversationTickets(conversationId),
  })
