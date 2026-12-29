import type { ExecutorMonitorSnapshot } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { historyPath, metricColor } from './dashboard-model'

export const AllocationBar = ({ allocations, focused, total, actual, external = 0 }: {
  allocations: { id: string; value: number }[]; focused: string | null; total: number; actual: number | null
  external?: number
}) => {
  const width = (value: number) => total > 0 ? Math.min(100, 100 * value / total) + '%' : '0%'
  return <div aria-hidden="true" className="grid gap-0.5 overflow-hidden rounded-sm">
    <div className="flex h-2 overflow-hidden bg-[var(--sep)]">
      {allocations.map(({ id, value }, index) => <span key={id} className="shrink-0 border-r border-[var(--main)]"
        style={{ width: width(value), background: index % 2 ? 'var(--info)' : 'var(--accent)',
          opacity: !focused || focused === id ? 1 : 0.35 }} />)}
      {external > 0 ? <span className="ml-auto shrink-0 border-l border-[var(--main)]"
        style={{ width: width(external), background: 'var(--warning)' }} /> : null}
    </div>
    {actual !== null ? <span className="h-0.5 bg-[var(--success)]" style={{ width: width(actual) }} /> : null}
  </div>
}

export const MonitorPercent = ({ value }: { value: number | null }) => <>
  {value === null ? '—' : Math.round(value)}{value === null ? null : <small>%</small>}
</>

export const MonitorRing = ({ label, value, remaining = false, children }: {
  label: string; value: number | null; remaining?: boolean; children?: ReactNode
}) => (
  <div className="monitor-ring" style={{ color: metricColor(value, remaining) }}>
    <svg aria-hidden="true" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="42" fill="none" stroke="var(--sep)" strokeWidth="7" />
      <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="7"
        strokeDasharray={`${(value ?? 0) * 2.639} 263.9`} transform="rotate(-90 50 50)" />
    </svg>
    <div>{children ?? <><strong><MonitorPercent value={value} /></strong><span>{label}</span></>}</div>
  </div>
)

export const MonitorBar = ({ label, value, remaining = false }: {
  label: string; value: number | null; remaining?: boolean
}) => (
  <div aria-label={label} aria-valuemax={100} aria-valuemin={0}
    aria-valuenow={value ?? undefined} aria-valuetext={value === null ? '—' : undefined}
    className="monitor-bar" role="meter" style={{ color: metricColor(value, remaining) }}>
    <span style={{ width: `${value ?? 0}%` }} />
  </div>
)

/** Used by both the fleet board and a computer's full monitor. */
export const MonitorHistory = ({ history, label }: {
  history: ExecutorMonitorSnapshot['history']; label: string
}) => (
  <svg aria-label={label} className="monitor-history" role="img" viewBox="0 0 300 100" preserveAspectRatio="none">
    {[0, 50, 100].map(value => <line key={value} stroke="var(--sep)" x1="0" x2="300" y1={value} y2={value} />)}
    <path d={historyPath(history, 'gpu')} fill="none" stroke="var(--info)" strokeWidth="2"
      vectorEffect="non-scaling-stroke" />
    <path d={historyPath(history, 'cpu')} fill="none" stroke="var(--success)" strokeWidth="2"
      vectorEffect="non-scaling-stroke" />
  </svg>
)
