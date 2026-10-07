import { GOOGLE_CAPABILITIES, type GoogleCapabilityId } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCommsProviders } from '../../../facades/connections/hooks'
import { FieldLabel } from '../../primitives/FieldLabel'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { GoogleCapabilityIcon } from './GoogleProductIcon'

/** The one first-connection picker, driven by the server's capability catalog. */
export const GoogleConnect = () => {
  const { t } = useTranslation('settingsConnections')
  const providers = useCommsProviders()
  const start = useAuthorizeCommsConnection()
  const [selected, setSelected] = useState<GoogleCapabilityId[]>(GOOGLE_CAPABILITIES.map(({ id }) => id))
  const [error, setError] = useState<string | null>(null)
  const available = providers.data?.providers.some((entry) => entry.provider === 'google' && entry.available) === true

  const connect = async (capabilities: GoogleCapabilityId[]) => {
    setError(null)
    try {
      await start.authorize({ capabilities, provider: 'google' })
    } catch {
      setError(t('google.startFailed'))
    }
  }

  return (
    <QueryState errorLabel={t('page.accountListError')} loadingLabel={t('page.accountListLoading')} query={providers}>
      {() => <div className="grid gap-4">
        {!available ? <p role="status">{t('integrations.notConfigured', { service: 'Google' })}</p> : null}
        <SettingsGroup title={t('permissions.title')}>
          {GOOGLE_CAPABILITIES.map(({ id }) => (
            <SettingsRow
              description={(
                <span className="flex items-start gap-2">
                  <GoogleCapabilityIcon capabilityId={id} />
                  {t(`googleCapability.${id}.description`)}
                </span>
              )}
              key={id}
              title={t(`googleCapability.${id}.label`)}
            >
              <FieldLabel className="sr-only" htmlFor={`google-capability-${id}`}>
                {t(`googleCapability.${id}.label`)}
              </FieldLabel>
              <input
                checked={selected.includes(id)}
                disabled={!available || start.isPending}
                id={`google-capability-${id}`}
                onChange={() => setSelected((current) => current.includes(id)
                  ? current.filter((entry) => entry !== id) : [...current, id])}
                type="checkbox"
              />
            </SettingsRow>
          ))}
        </SettingsGroup>
        <FormError>{error}</FormError>
        <div className="flex flex-wrap gap-2">
          <button
            className="admin-button admin-button-primary"
            disabled={!available || start.isPending}
            onClick={() => void connect(GOOGLE_CAPABILITIES.map(({ id }) => id))}
            type="button"
          >{start.isPending ? t('google.opening') : t('googlePage.grantAll')}</button>
          <button
            className="admin-button admin-button-secondary"
            disabled={!available || start.isPending || selected.length === 0}
            onClick={() => void connect(selected)}
            type="button"
          >{t('googlePage.grantSelected')}</button>
        </div>
      </div>}
    </QueryState>
  )
}
