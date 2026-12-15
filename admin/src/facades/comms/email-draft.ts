import { CommsEmailDraftSchema, type CommsEmailDraftInput } from '@nessie/schemas'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

export const useCommsEmailDraft = (conversationId: string) => {
  const context = useTeamContentContext()
  return useApiMutation({
    mutationFn: async (api, input: CommsEmailDraftInput) => {
      const result = await api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/email-draft`, input)
      assertCurrentTeamContent(context)
      return CommsEmailDraftSchema.parse(result)
    },
    onError: (_e, _v, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.conversation(conversationId) }),
  })
}
