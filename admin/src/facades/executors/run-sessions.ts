import { useQuery } from '@tanstack/react-query'
import { ExecutorRunSessionListResponseSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

/**
 * What agents are doing on one computer now: each run's session and its
 * unfinished commands (`GET /api/executors/:id/run-sessions`). Polled while
 * shown, since a command moves from waiting to running without an event.
 */
export const useExecutorRunSessions = (executorId: string) => {
  const api = useApiClient()
  return useQuery({
    queryKey: executorKeys.runSessions(executorId),
    queryFn: () => api.get(`/api/executors/${encodeURIComponent(executorId)}/run-sessions`,
      ExecutorRunSessionListResponseSchema),
    enabled: Boolean(executorId),
    refetchInterval: 5_000,
    // One computer's work never stands in for another's.
    placeholderData: undefined,
    gcTime: 0,
  })
}
