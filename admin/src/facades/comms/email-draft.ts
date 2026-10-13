import { useMutation } from '@tanstack/react-query'
import { CommsEmailDraftSchema, type CommsEmailDraftInput } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useCommsEmailDraft = (conversationId: string) => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async (input: CommsEmailDraftInput) => CommsEmailDraftSchema.parse(await api.post(
      `/api/comms/conversations/${encodeURIComponent(conversationId)}/email-draft`, input,
    )),
  })
}
