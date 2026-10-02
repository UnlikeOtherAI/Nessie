import { usePrewarm } from '../../../navigation/prewarm'
import { useTranslation } from 'react-i18next'
import type { ExecutorRecordResponse } from '@nessie/schemas'
import { computerStatusSentence } from '../../../lib/status-sentences'
import { Pill } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import { executorProfilesLabel, executorScopeLabel } from './executor-presentation'

type ExecutorsTableProps = {
  emptyMessage: string
  executors: ExecutorRecordResponse[]
  isLoading: boolean
  onOpen: (executorId: string) => void
}

export const ExecutorsTable = ({ emptyMessage, executors, isLoading, onOpen }: ExecutorsTableProps) => {
  const prewarm = usePrewarm()
  const { t, i18n } = useTranslation('executors')
  return <DataTable columns={[
    { key: 'computer', header: t('list.computer'), render: (executor) => (
      <div className="min-w-0">
        <span className="break-words font-medium">{executor.label}</span>
        <span className="block text-xs text-[color:var(--tx3)]">{executorProfilesLabel(executor)}</span>
        <span className="block text-xs text-[color:var(--tx3)] sm:hidden">{executorScopeLabel(executor)}</span>
      </div>
    ) },
    { key: 'status', header: t('list.status'), width: '8rem', render: (executor) => (
      <Pill height="control" tone={computerStatusSentence(executor.status).tone} uppercase={false}>
        {computerStatusSentence(executor.status).label}
      </Pill>
    ) },
    { key: 'scope', header: t('list.scope'), secondary: true, width: '8rem', render: executorScopeLabel },
    { key: 'lastSeen', header: t('list.lastSeen'), secondary: true, width: '11rem', render: (executor) => (
      executor.lastSeenAt ? new Date(executor.lastSeenAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language) : t('list.never')
    ) },
  ]} empty={<p className="py-12 text-center text-sm text-[color:var(--tx3)]">{emptyMessage}</p>}
    expandable={false} label={t('list.table')} layout="fixed" loading={isLoading}
    onRowPrewarm={(executor) => prewarm(`/admin/computers/${executor.id}`)}
    onRowClick={(executor) => onOpen(executor.id)} rowActionLabel={(executor) => t('list.open', { name: executor.label })}
    rowKey={(executor) => executor.id} rows={executors} />
}
