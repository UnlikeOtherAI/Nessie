import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CommsConversationTicketsSchema,
  CommsTicketDraftSchema,
  TaskRecordSchema,
  type CommsTicketDraftInput,
  type CreateCommsConversationTicketInput,
} from '@nessie/schemas'

import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from '../tasks/keys'
import { customerCommsKeys } from './keys'

/*
 * A ticket created from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): the model's draft, the
 * create that links it, and the conversation's tickets.
 */

const path = (value: string) => encodeURIComponent(value)

/** Writes nothing; each call is one paid model call, so it never retries by itself. */
export const useDraftConversationTicket = (conversationId: string) => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async (input: CommsTicketDraftInput) => CommsTicketDraftSchema.parse(
      await api.post(`/api/v1/comms/conversations/${path(conversationId)}/ticket-draft`, input)),
    retry: false,
    onError: () => undefined,
  })
}

export const useCreateConversationTicket = (conversationId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: CreateCommsConversationTicketInput) => TaskRecordSchema.parse(
      await api.post(`/api/v1/comms/conversations/${path(conversationId)}/tickets`, input)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: taskKeys.all })
      void client.invalidateQueries({ queryKey: customerCommsKeys.conversationTickets(conversationId) })
    },
    onError: () => undefined,
  })
}

export const useConversationTickets = (conversationId: string) => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.conversationTickets(conversationId),
    queryFn: async () => CommsConversationTicketsSchema.parse(
      await api.get(`/api/v1/comms/conversations/${path(conversationId)}/tickets`)),
  })
}
