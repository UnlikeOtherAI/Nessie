import { z } from 'zod'
import type { OutboxFollowupInput } from '@nessie/schemas'
import { useApiMutation } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

export const usePrepareOutbox = (conversationId: string) =>
  useApiMutation({
    invalidate: [customerCommsKeys.outbox],
    mutationFn: async (api, input: OutboxFollowupInput) =>
      z.object({ id: z.string().uuid() }).parse(
        await api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/outbox-drafts`, input),
      ),
    onError: (_e, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: customerCommsKeys.conversation(conversationId) })
    },
  })
