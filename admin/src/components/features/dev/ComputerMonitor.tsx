import { useTranslation } from 'react-i18next'

import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import type { ExecutorMonitorSnapshot } from '@nessie/schemas'

const gib = (bytes: number): string => String(Math.round(bytes / (1024 ** 3) * 10) / 10)

const History = ({ label, values }: { label: string; values: { at: string; value: number | null }[] }) => {
  const end = Date.parse(values.at(-1)?.at ?? '')
  let connected = false
  const path = values.map(({ at, value }) => {
    if (value === null) { connected = false; return '' }
    const command = connected ? 'L' : 'M'
    connected = true
    return `${command}${Math.max(0, 300 * (Date.parse(at) - end + 60_000) / 60_000)},${100 - value}`
  }).join(' ')
  return (
    <svg aria-label={label} className="h-24 w-full text-[color:var(--accent)]" role="img" viewBox="0 0 300 100"
      preserveAspectRatio="none">
      {[0, 50, 100].map((value) => (
        <line key={value} stroke="var(--sep)" x1="0" x2="300" y1={value} y2={value} />
      ))}
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const Capacity = ({ label, used, total }: { label: string; used: number | null; total: number | null }) => {
  const { t } = useTranslation('dev')
  if (used === null || total === null) return <Section title={label}><p>{t('monitor.noReading')}</p></Section>
  return (
    <Section title={label}>
      <p className="font-mono text-2xl text-[color:var(--tx)]">{Math.round(100 * used / total)}%</p>
      <meter aria-label={label} className="h-3 w-full" max={total} min={0} value={used} />
      <p className="text-sm text-[color:var(--tx2)]">{t('monitor.capacity', { total: gib(total), used: gib(used) })}</p>
    </Section>
  )
}

/** SysMon's machine readings, using Nessie's page and table primitives. */
export const ComputerMonitor = ({ snapshot, stale = false }: {
  snapshot: ExecutorMonitorSnapshot; stale?: boolean
}) => {
  const { t } = useTranslation('dev')
  return (
    <div className="grid gap-8">
      <p className="text-sm text-[color:var(--tx2)]">
        {snapshot.processor} · {t('monitor.uptime', { count: Math.floor(snapshot.uptimeSeconds / 3600) })}
      </p>
      <div className="grid gap-8 sm:grid-cols-2">
        <Section title={t('monitor.cpu')}>
          <p className="font-mono text-4xl text-[color:var(--tx)]">{snapshot.cpu === null ? '—' : `${Math.round(snapshot.cpu)}%`}</p>
          <History label={t('monitor.cpuHistory')} values={snapshot.history.map((sample) => ({ at: sample.at, value: sample.cpu }))} />
          <p className="text-xs text-[color:var(--tx3)]">{t(stale ? 'monitor.historyStale' : 'monitor.history')}</p>
        </Section>
        <Section title={t('monitor.gpu')}>
          <p className="font-mono text-4xl text-[color:var(--tx)]">{snapshot.gpu === null ? '—' : `${Math.round(snapshot.gpu)}%`}</p>
          {snapshot.gpu === null ? <p>{t('monitor.noGpu')}</p> : (
            <>
              <History label={t('monitor.gpuHistory')} values={snapshot.history.map((sample) => ({ at: sample.at, value: sample.gpu }))} />
              <p className="text-xs text-[color:var(--tx3)]">{t('monitor.history')}</p>
            </>
          )}
        </Section>
        <Capacity label={t('monitor.memory')} total={snapshot.memoryTotalBytes} used={snapshot.memoryUsedBytes} />
        <Capacity label={t('monitor.disk')} total={snapshot.diskTotalBytes} used={snapshot.diskUsedBytes} />
      </div>
      <Section title={t('monitor.processes')}>
        <DataTable columns={[
          { header: t('monitor.process'), key: 'name', render: (row) => row.name },
          { align: 'right', header: t('monitor.cpu'), key: 'cpu', render: (row) => row.cpu === null ? '—' : `${Math.round(row.cpu)}%` },
          { align: 'right', header: t('monitor.memory'), key: 'memory', render: (row) => row.memoryBytes === null ? '—' : `${gib(row.memoryBytes)} GiB` },
        ]} expandable={false} layout="fixed" minWidth="100%" label={t('monitor.processes')}
          rows={snapshot.processes} rowKey={(row) => String(row.pid)} />
      </Section>
    </div>
  )
}
