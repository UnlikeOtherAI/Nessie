import { useTranslation } from 'react-i18next'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { DataTable } from '../../shared/DataTable'

export const KelpieActivity = ({ jobs, devices, loading, onStop, pending = false }: {
  jobs: KelpieJobSummary[]; devices: KelpieAccountDevice[]; loading?: boolean
  onStop: (id: string) => void; pending?: boolean
}) => {
  const { t } = useTranslation('kelpie')
  return <DataTable expandable={false} label={t('activity')} loading={loading} rows={jobs}
    rowKey={job => job.id} layout="fixed" emptyRow={t('noActivity')}
    columns={[
      { key: 'work', header: t('activity'), render: job => <div className="space-y-1">
        <div>{t(`operation.${job.operation}`)}</div>
        <div className="break-words text-xs text-[color:var(--tx3)]">
          {devices.find(device => device.id === job.deviceId)?.label ?? t('browser')}
        </div>
        <div className="text-xs">{t(job.cancelling && ['queued', 'accepted', 'progress'].includes(job.state)
          ? 'stopping' : `jobState.${job.state}`)}</div>
      </div> },
      { key: 'stop', header: t('action'), headerSrOnly: true, width: '100px', compact: true,
        render: job => ['queued', 'accepted', 'progress'].includes(job.state) ? <button type="button"
          className="admin-button admin-button-secondary min-h-11 w-full" disabled={pending || job.cancelling}
          style={{ minHeight: 44 }} onClick={() => onStop(job.id)}
          aria-label={t('stopNamed', { name: t(`operation.${job.operation}`) })}>
          {t(job.cancelling ? 'stopping' : 'stop')}
        </button> : null },
    ]} />
}
