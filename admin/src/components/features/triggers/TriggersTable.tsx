import type { AgentTriggerRecord } from '../../../lib/api-client'
import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { Pill } from '../../primitives/Pill'
import { triggerStateSentence } from '../../../lib/status-sentences'
import { formatRelativeTime, formatTimestamp, formatTriggerTarget, getScheduleSummary, getTriggerHealthMessage,
  getTriggerTone, getTriggerTypeLabel, managedTriggerNameKey, type TriggerRegistryMaps } from './trigger-presentation'

type Props = {
  emptyMessage: string; isLoading: boolean; onOpen: (triggerId: string) => void
  registry: TriggerRegistryMaps; triggers: AgentTriggerRecord[]
}

export const TriggersTable = ({ emptyMessage, isLoading, onOpen, registry, triggers }: Props) => {
  const { t } = useTranslation('triggers')
  const titleOf = (row: AgentTriggerRecord) => {
    const key = managedTriggerNameKey(row)
    return key ? t(key) : row.name ?? getTriggerTypeLabel(row)
  }
  const status = (row: AgentTriggerRecord) => <Pill height="control" tone={getTriggerTone(row)} uppercase={false}>
    {triggerStateSentence(row).label}
  </Pill>
  const next = (row: AgentTriggerRecord) => row.status === 'active' ? formatRelativeTime(row.nextRunAt) ?? '—' : '—'
  const columns: DataTableColumn<AgentTriggerRecord>[] = [
    { key: 'trigger', header: t('table.trigger'), render: (row) => <>
      <span className="break-words font-medium">
        {row.type === 'ticket_changed' && (!row.enabled || row.status !== 'active')
          ? <FontAwesomeIcon aria-hidden icon={faXmark} className="mr-1.5 text-[color:var(--danger-text)]" />
          : null}
        {titleOf(row)}
      </span>
      <span className="block text-xs text-[color:var(--tx3)]">
        {getScheduleSummary(row)} · {formatTriggerTarget(row, registry)}
      </span>
      {row.status === 'error' || row.status === 'needs_reauthorization' ?
        <span className="block text-xs text-[color:var(--danger-text)]">{getTriggerHealthMessage(row)}</span> : null}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        {status(row)}<span>{getTriggerTypeLabel(row)}</span>
        {/* A done one-off has no next run; when it ran is what is left to say. */}
        {row.done
          ? <span data-testid="trigger-last-run">{t('table.lastRan')}: {formatTimestamp(row.lastFiredAt)}</span>
          : <span data-testid="trigger-next-run">{t('table.nextRun')}: {next(row)}</span>}
      </div>
    </> },

  ]
  return <DataTable columns={columns} empty={emptyMessage} expandable={false} label={t('table.ariaLabel')}
    rowActionLabel={(row) => `${t('table.open')} ${titleOf(row)}`}
    layout="fixed" loading={isLoading} rows={triggers} rowKey={(row) => row.id} onRowClick={(row) => onOpen(row.id)} />
}
