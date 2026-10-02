import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { Pill } from '../../primitives/Pill'
import { triggerStatusSentence } from '../../../lib/status-sentences'
import { formatRelativeTime, formatTriggerTarget, getScheduleSummary, getTriggerHealthMessage,
  getTriggerTone, getTriggerTypeLabel, type TriggerRegistryMaps } from './trigger-presentation'

type Props = {
  emptyMessage: string; isLoading: boolean; onOpen: (triggerId: string) => void
  registry: TriggerRegistryMaps; triggers: AgentTriggerRecord[]
}

export const TriggersTable = ({ emptyMessage, isLoading, onOpen, registry, triggers }: Props) => {
  const { t } = useTranslation('triggers')
  const status = (row: AgentTriggerRecord) => <Pill height="control" tone={getTriggerTone(row.status)} uppercase={false}>
    {triggerStatusSentence(row.status).label}
  </Pill>
  const next = (row: AgentTriggerRecord) => row.status === 'active' ? formatRelativeTime(row.nextRunAt) ?? '—' : '—'
  const columns: DataTableColumn<AgentTriggerRecord>[] = [
    { key: 'trigger', header: t('table.trigger'), render: (row) => <>
      <span className="break-words font-medium">{row.name ?? getTriggerTypeLabel(row)}</span>
      <span className="block text-xs text-[color:var(--tx3)]">
        {getScheduleSummary(row)} · {formatTriggerTarget(row, registry)}
      </span>
      {row.status === 'error' || row.status === 'needs_reauthorization' ?
        <span className="block text-xs text-[color:var(--danger-text)]">{getTriggerHealthMessage(row)}</span> : null}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs sm:hidden">
        {status(row)}<span>{getTriggerTypeLabel(row)} · {next(row)}</span>
      </div>
    </> },
    { key: 'status', header: t('table.status'), render: status, secondary: true, width: '10rem' },
    { key: 'type', header: t('table.type'), render: getTriggerTypeLabel, secondary: true, width: '8rem' },
    { key: 'next', header: t('table.nextRun'), render: next, secondary: true, width: '8rem' },
  ]
  return <DataTable columns={columns} empty={emptyMessage} expandable={false} label={t('table.ariaLabel')}
    rowActionLabel={(row) => `${t('table.open')} ${row.name ?? getTriggerTypeLabel(row)}`}
    layout="fixed" loading={isLoading} rows={triggers} rowKey={(row) => row.id} onRowClick={(row) => onOpen(row.id)} />
}
