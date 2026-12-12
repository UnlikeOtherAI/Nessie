import { useMutation } from '../../providers/useContentMutation'
import { useQueryClient } from '@tanstack/react-query'
import { CommsEmailDraftSchema, type CommsEmailDraftInput } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { customerCommsKeys } from './keys'

export const useCommsEmailDraft = (conversationId: string) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: CommsEmailDraftInput) => {
      const result = await api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/email-draft`, input)
      assertCurrentTeamContent(context)
      return CommsEmailDraftSchema.parse(result)
    },
    onError: () => client.invalidateQueries({ queryKey: customerCommsKeys.conversation(conversationId) }),
  })
}
