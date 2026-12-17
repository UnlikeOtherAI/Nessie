import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { deliveryStatusSentence, triggerStateSentence } from '../../../lib/status-sentences'
import { TriggerVisibilityPill } from './TriggerVisibilityField'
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
    return row.privateManualStart ? t('detail.privateManualStart')
      : key ? t(key) : row.name ?? (row.type === 'manual' ? t('typeLabels.manual') : getTriggerTypeLabel(row))
  }
  const status = (row: AgentTriggerRecord) => <Pill height="control" tone={row.privateManualStart ? deliveryStatusSentence('delivered').tone : getTriggerTone(row)} uppercase={false}>
    {row.privateManualStart ? deliveryStatusSentence('delivered').label : triggerStateSentence(row).label}
  </Pill>
  const next = (row: AgentTriggerRecord) => row.status === 'active' ? formatRelativeTime(row.nextRunAt) ?? '—' : '—'
  const columns: DataTableColumn<AgentTriggerRecord>[] = [
    { key: 'trigger', header: t('table.trigger'), render: (row) => <>
      <span className="break-words font-medium">
        {row.type === 'ticket_changed' && (!row.enabled || row.status !== 'active')
          ? <Icon className="mr-1.5 inline text-[color:var(--danger-text)]" name="x" size="xs" />
          : null}
        {titleOf(row)}
      </span>
      <span className="block text-xs text-[color:var(--tx3)]">
        {row.privateManualStart
          ? formatTriggerTarget(row, registry)
          : <>{getScheduleSummary(row)} · {formatTriggerTarget(row, registry)}</>}
      </span>
      {row.status === 'error' || row.status === 'needs_reauthorization' || row.scheduledFailures?.lastError ?
        <span className="block text-xs text-[color:var(--danger-text)]">{getTriggerHealthMessage(row)}</span> : null}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        {status(row)}{row.scheduledFailures?.count
          ? <span>{t('circuit.count', { count: row.scheduledFailures.count })}</span> : null}{row.privateManualStart ? null : <TriggerVisibilityPill visibility={row.visibility} />}{row.privateManualStart ? null : <span>{row.type === 'manual' ? t('typeLabels.manual') : getTriggerTypeLabel(row)}</span>}
        {/* A done one-off has no next run; when it ran is what is left to say. */}
        {row.privateManualStart ? <span>{formatTimestamp(row.lastFiredAt)}</span> : row.done
          ? <span data-testid="trigger-last-run">{t('table.lastRan')}: {formatTimestamp(row.lastFiredAt)}</span>
          : <span data-testid="trigger-next-run">{t('table.nextRun')}: {next(row)}</span>}
      </div>
    </> },

  ]
  return <DataTable columns={columns} empty={emptyMessage} expandable={false} label={t('table.ariaLabel')}
    rowActionLabel={(row) => `${t('table.open')} ${titleOf(row)}`}
    layout="fixed" loading={isLoading} rows={triggers} rowKey={(row) => row.id} onRowClick={(row) => onOpen(row.id)} />
}
