import { devSnapshot } from '../../lib/dev-snapshots'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { EXECUTOR_MONITOR_UPLOAD_INTERVAL_MS, ExecutorMonitorViewSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

const subscribeVisibility = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}
const visible = () => document.visibilityState !== 'hidden'
const useMonitorForeground = () => useSyncExternalStore(subscribeVisibility, visible, () => false)
const OFFLINE_MONITOR_RECHECK_MS = 60_000

/** Network outages retain last readings; an authoritative access denial retires them immediately. */
export const monitorAccessDenied = (error: unknown): boolean =>
  error instanceof ApiClientError && [401, 403, 404].includes(error.status)
export const monitorDataAfterError = (
  data: ReturnType<typeof ExecutorMonitorViewSchema.parse> | undefined, error: unknown,
) => monitorAccessDenied(error) ? undefined : data

/** One query contract for the fleet board and the individual computer page. */
const monitorOptions = (
  api: ReturnType<typeof useApiClient>, executorId: string, enabled: boolean, live = true,
) => ({
    queryKey: executorKeys.monitor(executorId),
    enabled: enabled && Boolean(executorId),
    placeholderData: undefined,
    queryFn: () => api.get(`/api/v1/executors/${executorId}/monitor`, ExecutorMonitorViewSchema),
    refetchInterval: live ? EXECUTOR_MONITOR_UPLOAD_INTERVAL_MS : OFFLINE_MONITOR_RECHECK_MS,
    refetchIntervalInBackground: false,
    staleTime: 0,
    ...devSnapshot(executorKeys.monitor(executorId), ExecutorMonitorViewSchema, row => ({ ...row, stale: true })),
})

export const useExecutorMonitor = (executorId: string, enabled = true) => {
  const api = useApiClient()
  const foreground = useMonitorForeground()
  const query = useQuery(monitorOptions(api, executorId, enabled && foreground))
  return { ...query, data: monitorDataAfterError(query.data, query.error) }
}

export const monitorIsLive = (status: string) => status === 'online' || status === 'draining'

export const useExecutorMonitors = (computers: readonly { id: string; status: string }[], enabled = true) => {
  const api = useApiClient()
  const foreground = useMonitorForeground()
  // Inventory presence restores the live cadence. A slower offline check keeps
  // last readings and access current if a presence event is missed.
  return useQueries({ queries: computers.map(({ id, status }) =>
    monitorOptions(api, id, enabled && foreground, monitorIsLive(status))) })
    .map(query => ({ ...query, data: monitorDataAfterError(query.data, query.error) }))
}
