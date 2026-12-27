import { useTranslation } from 'react-i18next'
import type { UserStatusRecord } from '../../../lib/api-client'
import { Pill } from '../../../components/primitives/Pill'
import { Switch } from '../../../components/primitives/Switch'
import { DataTable } from '../../../components/shared/DataTable'
import { describeStatusPlansBriefly } from '../../../components/features/statuses/status-presentation'

type StatusesTableProps = {
  disabled: boolean
  emptyMessage: string
  isLoading: boolean
  onActivate: (statusId: string) => void
  onClear: () => void
  onOpen: (statusId: string) => void
  statuses: UserStatusRecord[]
}

export const StatusesTable = ({
  disabled, emptyMessage, isLoading, onActivate, onClear, onOpen, statuses,
}: StatusesTableProps) => {
  const { t } = useTranslation('settings')
  const plans = (status: UserStatusRecord) => status.isActive
    ? t('statuses.activeManual')
    : describeStatusPlansBriefly(status.schedules) ?? t('statuses.manualOnly')
  return (
    <DataTable columns={[
      { key: 'status', header: t('statuses.status'), render: (status) => (
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="text-2xl">{status.emoji || '◦'}</span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-words font-semibold">{status.label}</span>
              {status.activeNow ? <Pill height="control" tone="success" uppercase={false}>{t('statuses.active')}</Pill> : null}
            </div>
            <span className="text-xs text-[color:var(--tx2)] sm:hidden">{plans(status)}</span>
          </div>
        </div>
      ) },
      { key: 'schedule', header: t('statuses.schedules'), render: plans, secondary: true },
      // Read and changed in the row: the switch is whether this status is the
      // one people see, and turning one on turns the previous one off.
      { key: 'activate', header: t('statuses.setActive'), width: '6rem', render: (status) => (
        <span className="flex" onClick={(event) => event.stopPropagation()}>
          <Switch
            checked={status.isActive}
            disabled={disabled}
            label={t(status.isActive ? 'statuses.cancel' : 'statuses.activate')}
            onChange={(next) => (next ? onActivate(status.id) : onClear())}
          />
        </span>
      ) },
    ]} empty={emptyMessage}
      expandable={false} label={t('statuses.tableLabel')} layout="fixed" loading={isLoading}
      onRowClick={(status) => onOpen(status.id)} rowActionLabel={(status) => `${t('statuses.open')}: ${status.label}`}
      rowClassName={(status) => status.activeNow ? 'bg-[color:var(--success-soft)]' : undefined}
      rowKey={(status) => status.id} rows={statuses} />
  )
}
