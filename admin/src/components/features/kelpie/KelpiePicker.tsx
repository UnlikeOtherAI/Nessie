import { OpenNativeKelpie } from './OpenNativeKelpie'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { KelpieDeviceList } from './KelpieDeviceList'
import { KelpieActivity } from './KelpieActivity'

export const KelpiePicker = ({ open, onClose, devices, jobs, selectedId, onSelect, onClear, onStop,
  loading = false, failed = false, pending = false, actionError }: {
  open: boolean; onClose: () => void; devices: KelpieAccountDevice[]; jobs: KelpieJobSummary[]
  selectedId: string | null; onSelect: (device: KelpieAccountDevice) => void; onClear: () => void
  onStop: (id: string) => void; loading?: boolean; failed?: boolean; pending?: boolean; actionError?: string
}) => {
  const { t } = useTranslation('kelpie')
  const nativeAvailable = useNativeKelpieAvailable()
  const settingsPath = usePersonalSettingsPath()
  return <Dialog open={open} onClose={onClose} size="lg" title={t('choose')}>
    <div className="space-y-4">
      <p className="text-sm text-[color:var(--tx3)]">{t('choiceHelp')}</p>
      <OpenNativeKelpie />
      {failed ? <FormError>{t('loadFailed')}</FormError> : null}
      {actionError ? <FormError>{actionError}</FormError> : null}
      <KelpieDeviceList emptyMessage={nativeAvailable ? t('nativeEmpty') : undefined} devices={devices} loading={loading} selectedId={selectedId} pending={pending}
        onSelect={device => { onSelect(device); onClose() }} />
      {selectedId ? <button type="button" className="admin-button admin-button-secondary min-h-11"
        style={{ minHeight: 44 }} onClick={onClear} disabled={pending}>{t('clear')}</button> : null}
      <div><h3 className="mb-2 text-sm font-semibold">{t('conversationActivity')}</h3>
        <KelpieActivity jobs={jobs} devices={devices} onStop={onStop} pending={pending} /></div>
      <Link className="inline-flex min-h-11 items-center text-sm text-[color:var(--accent)]"
        to={`${settingsPath('/settings/accounts')}?tab=browsers`} onClick={onClose}>{t('manage')}</Link>
    </div>
  </Dialog>
}
