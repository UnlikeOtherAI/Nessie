import { useInfiniteQuery } from '@tanstack/react-query'
import { CommsSenderDetailSchema, type CommsSenderDetail } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import { customerCommsKeys } from './keys'

export const useCommsSender = (anchorId: string, identityId: string, endpointId?: string) => {
  const api = useApiClient()
  const team = useTeamContentContext()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.sender(team.key, identityId, anchorId, endpointId),
    refetchInterval: 10_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CommsSenderDetail) => page.nextCursor,
    queryFn: async ({ pageParam }) =>
      CommsSenderDetailSchema.parse(
        await api.get(
          withQueryParams(`/api/v1/comms/conversations/${encodeURIComponent(anchorId)}/sender`, {
            identityId,
            endpointId,
            before: pageParam,
          }),
        ),
      ),
  })
}

export const useRequestCommsSender = (anchorId: string, identityId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    mutationFn: (
      api,
      input: {
        content: string
        clientMessageId: string
        endpointId?: string
        agentEndpointId?: string
        selection: { kind: 'all' } | { kind: 'selected'; messageIds: string[] }
      },
    ) =>
      api.post<{ threadId: string; messageId: string }>(
        withQueryParams(`/api/v1/comms/conversations/${encodeURIComponent(anchorId)}/sender/request`, { identityId }),
        input,
      ),
    invalidate: (result) => [customerCommsKeys.all, threadKeys.messages(result.threadId)],
  })
