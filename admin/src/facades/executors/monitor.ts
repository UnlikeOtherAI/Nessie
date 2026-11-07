import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { EXECUTOR_MONITOR_UPLOAD_INTERVAL_MS, ExecutorMonitorViewSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

const subscribeVisibility = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}
const visible = () => document.visibilityState !== 'hidden'

export const useExecutorMonitor = (executorId: string, enabled = true) => {
  const api = useApiClient()
  const foreground = useSyncExternalStore(subscribeVisibility, visible, () => false)
  return useQuery({
    queryKey: executorKeys.monitor(executorId),
    enabled: enabled && Boolean(executorId) && foreground,
    placeholderData: undefined,
    queryFn: () => api.get(`/api/executors/${executorId}/monitor`, ExecutorMonitorViewSchema),
    refetchInterval: EXECUTOR_MONITOR_UPLOAD_INTERVAL_MS,
    refetchIntervalInBackground: false,
    staleTime: 0,
    gcTime: 0,
  })
}
