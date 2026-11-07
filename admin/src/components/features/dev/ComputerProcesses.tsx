import type { ExecutorMonitorSnapshot } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'

/** The full process list belongs to the selected computer; fleet cards show its busiest process. */
export const ComputerProcesses = ({ processes }: { processes: ExecutorMonitorSnapshot['processes'] }) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const gib = (bytes: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024 ** 3)
  return <Section title={t('monitor.processes')}>
    <DataTable columns={[
      { header: t('monitor.process'), key: 'name', render: row => row.name },
      { align: 'right', header: t('monitor.cpu'), key: 'cpu',
        render: row => row.cpu === null ? '—' : `${Math.round(row.cpu)}%` },
      { align: 'right', header: t('monitor.memory'), key: 'memory',
        render: row => row.memoryBytes === null ? '—' : `${gib(row.memoryBytes)} GiB` },
    ]} expandable={false} layout="fixed" minWidth="100%" label={t('monitor.processes')}
      rows={processes} rowKey={row => String(row.pid)} />
  </Section>
}
