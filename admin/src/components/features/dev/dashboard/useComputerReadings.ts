import { useExecutors } from '../../../../facades/executors/hooks'
import { useComputerNavigation } from '../../../../facades/executors/navigation'
import { monitorAccessDenied, useExecutorMonitors } from '../../../../facades/executors/monitor'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import type { DashboardReading } from './dashboard-model'

/** Share the entitled inventory, foreground demand and access-denial retirement. */
export const useComputerReadings = (computerId?: string): DashboardReading[] => {
  const computers = useComputerNavigation()
  const covered = useOverlayLayerCovered()
  const selected = (computers.data ?? []).filter(computer => !computerId || computer.id === computerId)
    .map(computer => ({ computer, id: computer.id, live: ['online', 'draining'].includes(computer.status) }))
  const monitors = useExecutorMonitors(selected, !covered)
  return selected.map(({ computer, live }, index) => ({
    computer, snapshot: monitors[index]?.data?.snapshot,
    online: monitors[index]?.data?.online ?? live,
    stale: (monitors[index]?.data?.stale ?? true) || Boolean(monitors[index]?.isError),
    loading: monitors[index]?.isPending ?? true,
    error: monitors[index]?.isError ?? false,
    accessDenied: monitorAccessDenied(monitors[index]?.error),
    subscriptionsVisible: monitors[index]?.data?.subscriptionsVisible ?? false,
    retry: () => { void monitors[index]?.refetch() },
  }))
}

/**
 * True once the inventory has answered and holds no computer this reader can
 * reach. Dev then has nothing to show, and says how to connect one.
 */
export const useNoComputersYet = (): boolean => {
  const computers = useComputerNavigation()
  const inventory = useExecutors()
  return !computers.isPending && !inventory.isError && (computers.data ?? []).length === 0
}
