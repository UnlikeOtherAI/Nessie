import { useTranslation } from 'react-i18next'
import type { KelpieAccountDevice } from '@nessie/schemas'
import { DataTable } from '../../shared/DataTable'

export const KelpieDeviceList = ({ devices, loading, selectedId, onSelect, onDisconnect, onAllow,
  emptyMessage, pending = false }: {
  devices: KelpieAccountDevice[]; loading?: boolean; selectedId?: string | null; emptyMessage?: string
  onSelect?: (device: KelpieAccountDevice) => void
  onDisconnect?: (device: KelpieAccountDevice) => void; pending?: boolean
  onAllow?: (device: KelpieAccountDevice) => void
}) => {
  const { t } = useTranslation('kelpie')
  return <DataTable expandable={false} label={t('browsers')} rows={devices} loading={loading}
    layout="fixed" rowKey={device => device.id} emptyRow={emptyMessage ?? t('empty')}
    columns={[
      { key: 'browser', header: t('browser'), render: device => <div className="min-w-0 space-y-1">
        <div className="break-words font-medium">{device.label}</div>
        <div className="text-xs text-[color:var(--tx3)]">{t(`platform.${device.platform}`)}</div>
        <div className="text-xs">{t(`status.${device.status}`)} · {t(device.modelReady ? 'aiReady'
          : device.modelInstalled ? 'aiLoading' : 'aiAbsent')}</div>
      </div> },
      { key: 'action', header: t('action'), headerSrOnly: true, width: '136px', compact: true,
        render: device => onSelect ? <button type="button" className="admin-button admin-button-secondary min-h-11 w-full"
          style={{ minHeight: 44 }} disabled={!['standby', 'ready'].includes(device.status) || pending} aria-pressed={device.id === selectedId}
          onClick={() => onSelect(device)} aria-label={t('useNamed', { name: device.label })}>
          {t(device.id === selectedId ? 'selected' : 'use')}
        </button> : onDisconnect ? <button type="button"
          className="admin-button admin-button-secondary min-h-11 w-full" style={{ minHeight: 44 }} disabled={pending}
          aria-label={t(device.status === 'revoked' ? 'allowNamed' : 'disconnectNamed', { name: device.label })}
          onClick={() => device.status === 'revoked' ? onAllow?.(device) : onDisconnect(device)}>
          <span className="whitespace-normal text-center leading-4">
            {t(device.status === 'revoked' ? 'allow' : 'disconnect')}
          </span>
        </button> : null },
    ]} />
}
