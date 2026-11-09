import type { ExecutorMonitorSnapshot } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { processDisplayName, processMemory } from './dashboard/dashboard-model'

/** The full process list belongs to the selected computer; fleet cards show its busiest process. */
export const ComputerProcesses = ({ processes, os, loading = false }: {
  processes: ExecutorMonitorSnapshot['processes']; os?: ExecutorMonitorSnapshot['os']; loading?: boolean
}) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  return <Section title={t('monitor.processes')}>
    <DataTable columns={[
      { header: t('monitor.process'), key: 'name', render: row => <span className="block truncate"
        title={processDisplayName(row.name, os)}>{processDisplayName(row.name, os)}</span> },
      { align: 'right', header: t('monitor.cpu'), key: 'cpu',
        render: row => row.cpu === null ? '—' : `${Math.round(row.cpu)}%` },
      { align: 'right', header: t('monitor.memory'), key: 'memory',
        render: row => row.memoryBytes === null ? '—' : <span className="whitespace-nowrap">{processMemory(row.memoryBytes, locale)}</span> },
    ]} expandable={false} layout="fixed" minWidth="100%" label={t('monitor.processes')}
      loading={loading} rows={processes} rowKey={row => String(row.pid)} />
  </Section>
}
