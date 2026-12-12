import { SkeletonBlock } from '../../../primitives/Skeleton'
import type { DashboardLayout } from './dashboard-model'
import { ComputerProcesses } from '../ComputerProcesses'
import './dashboard.css'

/** Keep the monitor's real responsive grid while its first readings arrive. */
export const MachinePanelSkeleton = ({ layout }: { layout: DashboardLayout }) => (
  <div className="monitor-machine" aria-busy="true" data-skeleton="computer">
    <div className="monitor-identity space-y-2">
      <div className="monitor-computer-link"><SkeletonBlock className="h-6 w-6 shrink-0" />
        <SkeletonBlock className="h-4 w-3/5" /></div>
      <SkeletonBlock className="h-3 w-4/5" />
      <SkeletonBlock className="h-3 w-1/2" />
      <SkeletonBlock className="h-3 w-2/3" />
    </div>
    <div className="monitor-compute">
      {layout === '1a' ? <>{[0, 1].map(key => <SkeletonBlock key={key}
        className="monitor-ring rounded-full" />)}</> : layout === '1b' ? <>{[0, 1].map(key => (
        <div className="monitor-compute-bar" key={key}>
          <div><SkeletonBlock className="h-3 w-10" /><SkeletonBlock className="h-8 w-16" /></div>
          <SkeletonBlock className="h-2.5 w-full" />
        </div>
      ))}</> : <div className="monitor-numerals space-y-2">
        <SkeletonBlock className="h-9 w-1/2" /><SkeletonBlock className="monitor-history" />
        <SkeletonBlock className="h-3 w-3/5" />
      </div>}
    </div>
    <div className="monitor-capacities">
      {[0, 1].map(key => <div className="monitor-capacity" key={key}>
        <SkeletonBlock className="h-3 w-12" /><SkeletonBlock className="h-8 w-16" />
        <SkeletonBlock className="h-3 w-full" />
      </div>)}
    </div>
    {layout === '1b' ? <div className="monitor-top-process"><SkeletonBlock className="h-3 w-2/3" /></div> : null}
  </div>
)

export const QuotaSkeleton = () => (
  <div className="monitor-account" aria-busy="true" data-skeleton="quota">
    <SkeletonBlock className="h-4 w-1/2" /><SkeletonBlock className="h-3 w-3/4" />
    <SkeletonBlock className="h-3 w-1/3" /><SkeletonBlock className="h-8 w-2/3" />
    <SkeletonBlock className="h-2.5 w-full" /><SkeletonBlock className="h-3 w-4/5" />
  </div>
)

export const ComputerDashboardSkeleton = ({ layout = '1a', detail = false }: {
  layout?: DashboardLayout; detail?: boolean
}) => (
  <div className="computers-dashboard" data-layout={layout} aria-busy="true" data-skeleton="computer-dashboard">
    {detail ? <SkeletonBlock className="mb-4 h-4 w-24" /> : null}
    <div className="monitor-toolbar"><SkeletonBlock className="h-11 w-64 max-w-full" /></div>
    <div className="monitor-board">
      <div className="monitor-machines">{Array.from({ length: detail ? 1 : 3 }, (_, key) => (
        <MachinePanelSkeleton layout={layout} key={key} />
      ))}</div>
      <div className="monitor-accounts"><div className="monitor-section-title"><SkeletonBlock className="h-4 w-32" /></div>
        <QuotaSkeleton /><QuotaSkeleton /></div>
    </div>
    {detail ? <div className="mt-6"><ComputerProcesses processes={[]} loading /></div> : null}
  </div>
)
