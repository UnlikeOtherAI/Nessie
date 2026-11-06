import { useQuery } from '@tanstack/react-query'
import { ExecutorMonitorViewSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

export const useExecutorMonitor = (executorId: string, enabled = true) => {
  const api = useApiClient()
  return useQuery({
    queryKey: [...executorKeys.detail(executorId), 'monitor'],
    enabled: enabled && Boolean(executorId),
    placeholderData: undefined,
    queryFn: () => api.get(`/api/executors/${executorId}/monitor`, ExecutorMonitorViewSchema),
    refetchInterval: 5_000,
    gcTime: 0,
  })
}
