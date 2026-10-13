import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { CommsSenderDetailSchema, type CommsSenderDetail } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { threadKeys } from '../threads/keys'
import { customerCommsKeys } from './keys'

export const useCommsSender = (anchorId: string, identityId: string, endpointId?: string) => {
  const api = useApiClient()
  const team = useTeamContentContext()
  return useInfiniteQuery({
    queryKey: [...customerCommsKeys.all, 'sender', team.key, identityId, anchorId, endpointId],
    refetchInterval: 10_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CommsSenderDetail) => page.nextCursor,
    queryFn: async ({ pageParam }) => CommsSenderDetailSchema.parse(await api.get(
      `/api/comms/conversations/${encodeURIComponent(anchorId)}/sender?${new URLSearchParams({ identityId,
        ...(endpointId ? { endpointId } : {}), ...(pageParam ? { before: pageParam } : {}) })}`,
    )),
  })
}
export const useRequestCommsSender = (anchorId: string, identityId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { content: string; clientMessageId: string; endpointId?: string; agentEndpointId?: string;
      selection: { kind: 'all' } | { kind: 'selected'; messageIds: string[] } }) =>
      api.post<{ threadId: string; messageId: string }>(
      `/api/comms/conversations/${encodeURIComponent(anchorId)}/sender/request?${new URLSearchParams({ identityId })}`, input,
    ),
    onSuccess: async (result) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: customerCommsKeys.all }),
        client.invalidateQueries({ queryKey: threadKeys.messages(result.threadId) }),
      ])
    },
  })
}
