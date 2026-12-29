import { OpenNativeKelpie } from './OpenNativeKelpie'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { KelpieAccountDevice } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { KelpieLists, type KelpieListsProps } from './KelpieLists'

export const KelpiePicker = ({
  open, onClose, selectedId, onSelect, onClear, actionError, ...lists
}: KelpieListsProps & {
  open: boolean; onClose: () => void
  selectedId: string | null; onSelect: (device: KelpieAccountDevice) => void; onClear: () => void
  actionError?: string
}) => {
  const { t } = useTranslation('kelpie')
  const nativeAvailable = useNativeKelpieAvailable()
  const settingsPath = usePersonalSettingsPath()
  return <Dialog open={open} onClose={onClose} size="lg" title={t('choose')}>
    <div className="space-y-4">
      <p className="text-sm text-[color:var(--tx3)]">{t('choiceHelp')}</p>
      <OpenNativeKelpie />
      {actionError ? <FormError>{actionError}</FormError> : null}
      <KelpieLists {...lists} nativeAvailable={nativeAvailable} selectedId={selectedId}
        onSelect={device => { onSelect(device); onClose() }}>
        {selectedId ? <button type="button" className="admin-button admin-button-secondary min-h-11"
          style={{ minHeight: 44 }} onClick={onClear} disabled={lists.pending}>{t('clear')}</button> : null}
      </KelpieLists>
      <Link className="inline-flex min-h-11 items-center text-sm text-[color:var(--accent)]"
        to={`${settingsPath('/settings/accounts')}?tab=browsers`} onClick={onClose}>{t('manage')}</Link>
    </div>
  </Dialog>
}
