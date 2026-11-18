import type { CommsCapabilityId } from '@nessie/schemas'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCapabilityApproved, useCommsProviders } from '../../../facades/connections/hooks'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { Pill } from '../../primitives/Pill'
import { Switch } from '../../primitives/Switch'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

/** One permission as the picker shows it: the provider's catalog id, its words and its mark. */
export type PickerCapability<Id extends CommsCapabilityId> = {
  id: Id
  label: string
  description: ReactNode
  icon: ReactNode
}

/**
 * The one first-connection permission picker, for every provider with a
 * capability catalog (Google, Microsoft): a switch per capability, a grant-all
 * button and **Grant selected permissions**, both starting the provider's own
 * consent through the shared authorization facade. Microsoft's grant-all asks
 * only for what a person can grant without an administrator.
 */
export const CapabilityPicker = <Id extends CommsCapabilityId>({
  capabilities,
  grantAll,
  initiallySelected,
  provider,
  providerName,
  startFailedLabel,
  footnote,
}: {
  capabilities: readonly PickerCapability<Id>[]
  /** What the primary button requests, and what it says: every capability unless the provider says otherwise. */
  grantAll?: { ids: readonly Id[]; label: string }
  initiallySelected: readonly Id[]
  provider: 'google' | 'microsoft'
  providerName: string
  startFailedLabel: string
  footnote?: ReactNode
}) => {
  const { t } = useTranslation('settingsConnections')
  const providers = useCommsProviders()
  const { isApproved } = useCapabilityApproved(provider)
  const start = useAuthorizeCommsConnection()
  const [selected, setSelected] = useState<Id[]>([...initiallySelected])
  const [error, setError] = useState<string | null>(null)
  const available = providers.data?.providers.some((entry) => entry.provider === provider && entry.available) === true
  // A permission the operator has not approved for this installation's sign-in
  // is shown, but never requested: asking the provider for it would show
  // everyone its unverified-app warning.
  const approvedOnly = (ids: readonly Id[]): Id[] => ids.filter((id) => isApproved(id))

  const connect = async (ids: Id[]) => {
    setError(null)
    try {
      await start.authorize({ capabilities: ids, provider })
    } catch {
      setError(startFailedLabel)
    }
  }

  return (
    <QueryState errorLabel={t('page.accountListError')} loadingLabel={t('page.accountListLoading')} query={providers}>
      {() => <div className="grid gap-4">
        {!available ? <p role="status">{t('integrations.notConfigured', { service: providerName })}</p> : null}
        <SettingsGroup title={t('permissions.title')}>
          {capabilities.map(({ description, icon, id, label }) => (
            <SettingsRow
              description={<span className="flex items-start gap-2">{icon}<span>{description}{isApproved(id) ? null : (
                <span className="mt-1 block text-[color:var(--tx3)]" data-testid={`capability-not-enabled-${id}`}>
                  {t('permissions.notEnabled')}
                </span>
              )}</span></span>}
              key={id}
              title={isApproved(id) ? label : (
                <span className="flex flex-wrap items-center gap-2">{label}
                  <Pill radius="chip" size="sm" tone="muted" uppercase={false}>{t('permissions.notAvailable')}</Pill>
                </span>
              )}
            >
              <Switch
                checked={isApproved(id) && selected.includes(id)}
                disabled={!available || start.isPending || !isApproved(id)}
                label={label}
                onChange={(on) => setSelected((current) => on
                  ? [...current.filter((entry) => entry !== id), id] : current.filter((entry) => entry !== id))}
              />
            </SettingsRow>
          ))}
        </SettingsGroup>
        {footnote}
        <FormError>{error}</FormError>
        <div className="flex flex-wrap gap-2">
          <button
            className="admin-button admin-button-primary"
            disabled={!available || start.isPending}
            onClick={() => void connect(approvedOnly(grantAll ? grantAll.ids : capabilities.map(({ id }) => id)))}
            type="button"
          >{start.isPending ? t('google.opening') : grantAll?.label ?? t('googlePage.grantAll')}</button>
          <button
            className="admin-button admin-button-secondary"
            disabled={!available || start.isPending || approvedOnly(selected).length === 0}
            onClick={() => void connect(approvedOnly(selected))}
            type="button"
          >{t('googlePage.grantSelected')}</button>
        </div>
      </div>}
    </QueryState>
  )
}
