import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useStartCommsConnection } from '../../../facades/connections/hooks'
import { Dialog } from '../../../components/shared/Dialog'
import { FormError } from '../../../components/shared/FormActions'
import {
  GOOGLE_WORKSPACE_CAPABILITIES,
  googleWorkspaceStartInput,
} from './google-workspace-connect'
import type { GoogleCapabilityId } from '../../../lib/api-client'

export const GoogleWorkspaceConnectDialog = ({ onClose, open }: { onClose: () => void; open: boolean }) => {
  const { t } = useTranslation('settingsConnections')
  const start = useStartCommsConnection()
  const [selected, setSelected] = useState<GoogleCapabilityId[]>(['calendar.read'])
  const [error, setError] = useState<string | null>(null)

  const toggle = (capability: GoogleCapabilityId) => {
    setSelected((current) => current.includes(capability)
      ? current.filter((entry) => entry !== capability)
      : [...current, capability])
  }

  const connect = async () => {
    setError(null)
    try {
      const result = await start.mutateAsync(googleWorkspaceStartInput(selected))
      window.location.assign(result.authorizeUrl)
    } catch {
      setError(t('google.startFailed'))
    }
  }

  return (
    <Dialog
      description={t('google.dialogDescription')}
      dismissDisabled={start.isPending}
      onClose={onClose}
      open={open}
      title={t('google.dialogTitle')}
    >
      <div className="grid gap-3 p-4">
        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold text-[color:var(--tx)]">{t('permissions.title')}</legend>
          {GOOGLE_WORKSPACE_CAPABILITIES.map((capability) => (
            <label className="flex gap-3 rounded border border-[color:var(--sep)] p-3" key={capability.id}>
              <input checked={selected.includes(capability.id)} onChange={() => toggle(capability.id)} type="checkbox" />
              <span>
                <span className="block text-sm font-medium text-[color:var(--tx)]">{t(`google.${capability.labelKey}`)}</span>
                <span className="mt-1 block text-xs text-[color:var(--tx2)]">{t(`google.${capability.descriptionKey}`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <FormError>{error}</FormError>
        <div className="flex justify-end">
          <button
            className="admin-button admin-button-primary"
            data-testid="connect-google-calendar-meet"
            disabled={selected.length === 0 || start.isPending}
            onClick={() => void connect()}
            type="button"
          >
            {start.isPending ? t('google.opening') : t('google.continue')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
