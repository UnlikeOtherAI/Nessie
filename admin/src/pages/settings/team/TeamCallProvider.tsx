import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { TeamRecord } from '../../../lib/api-client'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { callProviderLabel } from '../../../facades/calls/call-presentation'
import { useUpdateTeamCallProvider } from '../../../facades/projects/hooks'
import { FormError } from '../../../components/shared/FormActions'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'

type CallProvider = TeamRecord['callProvider']

export const CALL_PROVIDERS: readonly CallProvider[] = [
  'google_meet',
  'jitsi',
  'microsoft_teams',
]

export const callProviderUnavailableReason = (
  provider: CallProvider,
  translate: TFunction<'settings'>,
): string => translate('organization.providerUnavailable', { provider: callProviderLabel(provider) })

type CallProviderSelectProps = {
  disabled: boolean
  onChange: (provider: CallProvider) => void
  team: TeamRecord
}

/** One team's configured call-link provider, including deployment availability. */
export const CallProviderSelect = ({ disabled, onChange, team }: CallProviderSelectProps) => {
  const { t } = useTranslation('settings')
  const hasConfiguredProvider = CALL_PROVIDERS.some(
    (provider) => team.callProviderAvailability[provider],
  )
  const unavailableProviders = CALL_PROVIDERS.filter(
    (provider) => !team.callProviderAvailability[provider],
  )

  return (
    <div className="grid max-w-sm gap-1">
      <select
        aria-label={t('organization.callProviderFor', { team: team.name })}
        className="admin-input"
        disabled={disabled || !hasConfiguredProvider}
        onChange={(event) => onChange(event.target.value as CallProvider)}
        value={team.callProvider}
      >
        {CALL_PROVIDERS.map((provider) => {
          const available = team.callProviderAvailability[provider]
          return (
            <option disabled={!available} key={provider} value={provider}>
              {callProviderLabel(provider)}{available ? '' : ` — ${callProviderUnavailableReason(provider, t)}`}
            </option>
          )
        })}
      </select>
      {!hasConfiguredProvider ? (
        <p className="text-xs text-[color:var(--danger-text)]" role="status">
          {t('organization.noCallProviders')}
        </p>
      ) : (
        unavailableProviders.map((provider) => (
          <p className="text-xs text-[color:var(--tx3)]" key={provider}>
            {callProviderUnavailableReason(provider, t)}
          </p>
        ))
      )}
    </div>
  )
}

/**
 * The team's call provider, on the team's own page: a call started in this
 * team creates a link with it. It used to be one row of an organisation-wide
 * list of every team; the setting is the team's, so its home is too.
 */
export const useTeamCallProvider = (team: TeamRecord) => {
  const { t } = useTranslation('settings')
  const updateProvider = useUpdateTeamCallProvider()
  const [error, setError] = useState<string | null>(null)

  const changeProvider = async (callProvider: CallProvider) => {
    setError(null)
    try {
      await updateProvider.mutateAsync({ callProvider, teamId: team.id })
    } catch (caught) {
      setError(formErrorMessage(caught, t('organization.providerSaveFailed')))
    }
  }

  return { t, changeProvider, updateProvider, error }
}

export const TeamCallProvider = ({ team }: { team: TeamRecord }) => {
  const { t, changeProvider, updateProvider, error } = useTeamCallProvider(team)
  const description = team.callProviderAvailability[team.callProvider]
    ? t('organization.callsCreateLink', { provider: callProviderLabel(team.callProvider) })
    : undefined
  return (
    <SettingsGroup title={t('organization.calls')}>
      <SettingsRow description={description} title={t('organization.calls')}>
        <CallProviderSelect
          disabled={updateProvider.isPending}
          onChange={(provider) => void changeProvider(provider)}
          team={team}
        />
        <FormError className="mt-2">{error}</FormError>
      </SettingsRow>
    </SettingsGroup>
  )
}
