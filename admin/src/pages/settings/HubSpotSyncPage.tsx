import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { FormError } from '../../components/shared/FormActions'
import { Select } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { SyncTeamSettings } from '../../components/features/hubspot-sync/SyncTeamSettings'
import { syncFailureKey } from '../../facades/hubspot-sync/errors'
import { syncErrorCode, useHubSpotSyncSettings } from '../../facades/hubspot-sync/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { SuperAdminGate, useIsSuperAdmin } from '../../components/shared/SuperAdminGate'

export const HubSpotSyncPage = () => {
  const isSuperAdmin = useIsSuperAdmin()
  return isSuperAdmin ? <AuthorizedHubSpotSyncPage /> : <SuperAdminGate />
}

const AuthorizedHubSpotSyncPage = () => {
  const { t } = useTranslation('hubspotSync')
  const { t: settingsT } = useTranslation('shell')
  const { t: teamT } = useTranslation('settings')
  const { me } = useAuthSession()
  const viewer = me ? `${me.context.organizationId}:${me.user.id}` : ''
  const settings = useHubSpotSyncSettings(viewer)
  const [params, setParams] = useSearchParams()
  const teams = settings.data?.teams ?? []
  const requestedTeam = params.get('team')
  const team = teams.find((entry) => entry.id === (requestedTeam ?? teams[0]?.id))
  return (
    <SettingsPanel
      eyebrow={settingsT('overhaul.yourSettings')}
      subtitle={t('description')}
      title={t('title')}
    >
      <div className="grid min-w-0 gap-6">
        {settings.isLoading ? <p className="text-sm text-[color:var(--tx2)]">{t('loading')}</p> : null}
        {settings.isError ? <FormError>{t(syncFailureKey(syncErrorCode(settings.error)))}</FormError> : null}
        {!settings.isLoading && settings.data && !teams.length ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('noTeams')}</p>
        ) : null}
        {teams.length ? (
          <FormField label={t('team')}>
            <Select
              onChange={(event) =>
                setParams((current) => {
                  current.set('team', event.target.value)
                  return current
                })
              }
              value={team?.id ?? ''}
            >
              {!team ? <option value="">{t('teamUnavailable')}</option> : null}
              {teams.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name ?? teamT('team.teamNameUnavailable')}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {settings.data && requestedTeam && !team ? <FormError>{t('teamUnavailable')}</FormError> : null}
        {team ? <SyncTeamSettings key={`${viewer}:${team.id}`} team={team} viewer={viewer} /> : null}
      </div>
    </SettingsPanel>
  )
}
