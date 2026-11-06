import { useTranslation } from 'react-i18next'

import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import type { ComputerMonitorSnapshot } from './computer-monitor'

const History = ({ label, values }: { label: string; values: number[] }) => (
  <svg aria-label={label} className="h-24 w-full text-[color:var(--accent)]" role="img" viewBox="0 0 300 100"
    preserveAspectRatio="none">
    {[0, 50, 100].map((value) => (
      <line key={value} stroke="var(--sep)" x1="0" x2="300" y1={value} y2={value} />
    ))}
    <polyline fill="none" points={values.map((value, index) =>
      `${index * 300 / Math.max(1, values.length - 1)},${100 - value}`).join(' ')}
      stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
  </svg>
)

const Capacity = ({ label, used, total }: { label: string; used: number; total: number }) => {
  const { t } = useTranslation('dev')
  return (
    <Section title={label}>
      <p className="font-mono text-2xl text-[color:var(--tx)]">{Math.round(100 * used / total)}%</p>
      <meter aria-label={label} className="h-3 w-full" max={total} min={0} value={used} />
      <p className="text-sm text-[color:var(--tx2)]">{t('monitor.capacity', { total, used })}</p>
    </Section>
  )
}

/** SysMon's machine readings, using Nessie's page and table primitives. */
export const ComputerMonitor = ({ snapshot }: { snapshot: ComputerMonitorSnapshot }) => {
  const { t } = useTranslation('dev')
  return (
    <div className="grid gap-8">
      <p className="text-sm text-[color:var(--tx2)]">
        {snapshot.processor} · {t('monitor.uptime', { count: snapshot.uptimeHours })}
      </p>
      <div className="grid gap-8 sm:grid-cols-2">
        <Section title={t('monitor.cpu')}>
          <p className="font-mono text-4xl text-[color:var(--tx)]">{snapshot.cpu}%</p>
          <History label={t('monitor.cpuHistory')} values={snapshot.cpuHistory} />
          <p className="text-xs text-[color:var(--tx3)]">{t('monitor.history')}</p>
        </Section>
        <Section title={t('monitor.gpu')}>
          <p className="font-mono text-4xl text-[color:var(--tx)]">{snapshot.gpu === null ? '—' : `${snapshot.gpu}%`}</p>
          {snapshot.gpu === null ? <p>{t('monitor.unavailable')}</p> : (
            <>
              <History label={t('monitor.gpuHistory')} values={snapshot.gpuHistory} />
              <p className="text-xs text-[color:var(--tx3)]">{t('monitor.history')}</p>
            </>
          )}
        </Section>
        <Capacity label={t('monitor.memory')} total={snapshot.memoryTotalGb} used={snapshot.memoryUsedGb} />
        <Capacity label={t('monitor.disk')} total={snapshot.diskTotalGb} used={snapshot.diskUsedGb} />
      </div>
      <Section title={t('monitor.processes')}>
        <DataTable columns={[
          { header: t('monitor.process'), key: 'name', render: (row) => row.name },
          { align: 'right', header: t('monitor.cpu'), key: 'cpu', render: (row) => `${row.cpu}%` },
          { align: 'right', header: t('monitor.memory'), key: 'memory', render: (row) => `${row.memoryGb} GB` },
        ]} expandable={false} layout="fixed" minWidth="100%" label={t('monitor.processes')}
          rows={snapshot.processes} rowKey={(row) => String(row.pid)} />
      </Section>
    </div>
  )
}
