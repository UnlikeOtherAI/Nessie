import { useComputerNavigation } from '../../../../facades/executors/navigation'
import { monitorAccessDenied, useExecutorMonitors } from '../../../../facades/executors/monitor'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import type { DashboardReading } from './dashboard-model'

/** Share the entitled inventory, foreground demand and access-denial retirement. */
export const useComputerReadings = (computerId?: string): DashboardReading[] => {
  const computers = useComputerNavigation()
  const covered = useOverlayLayerCovered()
  const selected = (computers.data ?? []).filter(computer => !computerId || computer.id === computerId)
  const monitors = useExecutorMonitors(selected.map(computer => computer.id), !covered)
  return selected.map((computer, index) => ({
    computer, snapshot: monitors[index]?.data?.snapshot,
    online: monitors[index]?.data?.online ?? ['online', 'draining'].includes(computer.status),
    stale: (monitors[index]?.data?.stale ?? true) || Boolean(monitors[index]?.isError),
    loading: monitors[index]?.isPending ?? true,
    error: monitors[index]?.isError ?? false,
    accessDenied: monitorAccessDenied(monitors[index]?.error),
    subscriptionsVisible: monitors[index]?.data?.subscriptionsVisible ?? false,
    retry: () => { void monitors[index]?.refetch() },
  }))
}
