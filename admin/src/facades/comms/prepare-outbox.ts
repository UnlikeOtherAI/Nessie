import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import type { OutboxFollowupInput } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from './keys'

export const usePrepareOutbox = (conversationId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: OutboxFollowupInput) => z.object({ id: z.string().uuid() }).parse(
      await api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/outbox-drafts`, input)),
    onSuccess: () => { void client.invalidateQueries({ queryKey: customerCommsKeys.outbox }) },
    onError: () => { void client.invalidateQueries({ queryKey: customerCommsKeys.conversation(conversationId) }) },
  })
}
