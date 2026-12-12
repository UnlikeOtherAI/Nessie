import type { z } from 'zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { ExecutorHostSessionListSchema, ExecutorSessionSharesSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { usePagedList } from '../pagination/usePagedList'
import { executorKeys } from './keys'

export const useExecutorHostSessions = (executorId?: string) => {
  return usePagedList<z.infer<typeof ExecutorHostSessionListSchema>[number]>({ preferenceKey: 'computer-sessions',
    path: '/api/v1/executors/executor-sessions', params: { executorId },
    queryKey: executorKeys.hostSessions(executorId), schema: ExecutorHostSessionListSchema,
    scope: executorId ?? 'all-host-sessions', refetchInterval: 15_000, gcTime: 0,
  })
}

export const useExecutorSessionSharing = (executorId: string, sessionId: string, enabled: boolean) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const path = `/api/v1/executors/${executorId}/coding-sessions/${sessionId}/shares`
  const queryKey = executorKeys.sessionShares(executorId, sessionId)
  const query = useQuery({
    queryKey, enabled, gcTime: 0, queryFn: () => api.get(path, ExecutorSessionSharesSchema),
    // A preceding session's recipients cannot describe this session's access.
    placeholderData: undefined,
  })
  const change = useMutation({
    mutationFn: (input: { email: string } | { userId: string }) => 'email' in input
      ? api.post(path, input) : api.delete(path + '/' + input.userId),
    onSuccess: () => cache.invalidateQueries({ queryKey }),
  })
  return { query, change }
}
