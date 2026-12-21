import { useEffect, useMemo } from 'react'
import { focusManager, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { CommsSenderDetailSchema, type CommsSenderDetail } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import { customerCommsKeys } from './keys'
import { createSenderActivityReader } from './sender-activity'

export const useSenderActivityReader = (
  anchorId: string, identityId: string, endpointId: string | undefined, activities?: CommsSenderDetail['activities'],
) => {
  const client = useQueryClient()
  const api = useApiClient()
  const team = useTeamContentContext()
  // One foreground clock for the visible sender. Per-thread timers drift
  // apart and turn the next poll back into one round trip per source.
  useEffect(() => {
    if (!activities?.length) return
    const keys = new Set(activities.map(({ threadId }) => threadId))
    const family = threadKeys.messages()
    const timer = window.setInterval(() => {
      if (!focusManager.isFocused() || team.signal.aborted) return
      void client.refetchQueries({
        type: 'active',
        predicate: ({ queryKey: key }) => key.length === family.length && key[0] === family[0]
          && key[2] === family[2] && typeof key[1] === 'string' && keys.has(key[1]),
      }, { cancelRefetch: false })
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [activities, client, team])
  return useMemo(() => createSenderActivityReader(api, team, anchorId, identityId, endpointId),
    [api, team, anchorId, identityId, endpointId])
}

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
