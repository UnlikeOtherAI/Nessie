import { userDisplayLabel } from '../../lib/user-display-label'
import { useOpenRoute } from '../../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import i18n from '../../i18n/i18n'
import { useAuthProviders } from '../../facades/auth/hooks'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useStatuses } from '../../facades/statuses/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { AvatarPanel } from '../../components/features/settings/AvatarPanel'
import { PersonSettingsSection } from '../../components/features/person-settings/PersonSettingsSection'
import { NotificationsSection } from './NotificationsPage'
import { StatusesSection } from './StatusesPage'
import { MySignatureDetails } from '../../components/features/email-signatures/MySignatureDetails'
import { Notice } from '../../components/primitives/Notice'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { TelephoneProfileSection } from './TelephoneProfileSection'
import { ProductUsagePanel } from '../../components/features/settings/ProductUsagePanel'

// Friendly names for the authenticator a user signed in through. Keyed by the
// provider *type* so the brand shows even when the configured label is a login
// call-to-action ("Login / Register") rather than the product name.
const PROVIDER_DISPLAY_KEYS: Record<string, string> = {
  uoa: 'profileProvider.unlikeOtherAuthenticator',
  oidc: 'profileProvider.openIdConnect',
  saml: 'profileProvider.saml',
  'local-bootstrap': 'profileProvider.localAccount',
  custom: 'profileProvider.custom',
}

// Who you are here. The session this device holds is Security's (This
// device), beside the other sessions and the programs signed in as you.
export const useSettingsProfile = () => {
  const navigate = useOpenRoute()
  const { me, logout } = useAuthSession()
  const writesToClients = useSectionFeatures().enabled('comms')
  const statusesQuery = useStatuses()
  const organizationQuery = useCurrentOrganization()
  const teamsQuery = useTeams()
  const providersQuery = useAuthProviders()
  const statuses = statusesQuery.data ?? []
  const organization = organizationQuery.data
  const teams = teamsQuery.data
  const providers = providersQuery.data
  const activeStatus = statuses.find((status) => status.activeNow)

  // A failed read here must not render as if the account simply had no
  // organization, team, or provider — the person reading this page cannot
  // tell "unset" from "the fetch failed" unless the two are shown differently.
  const hasLoadError =
    statusesQuery.isError
    || organizationQuery.isError
    || teamsQuery.isError
    || providersQuery.isError

  if (!me) return null

  const organizationName = organization?.name ?? me.context.organizationId
  const teamName =
    teams?.find((team) => team.id === me.context.teamId)?.name ?? me.context.teamId
  const providerDescriptor = providers?.find(
    (provider) => provider.providerId === me.auth.providerId,
  )
  const providerDisplayKey = PROVIDER_DISPLAY_KEYS[me.auth.providerType]
  const providerName = me.auth.providerType === 'uoa'
    ? 'UnlikeOtherAuthenticator'
    : (providerDisplayKey
      ? i18n.t(providerDisplayKey, { ns: 'settingsConnections' })
      : undefined) ??
    providerDescriptor?.label ??
    me.auth.providerId
  const providerUrl = providerDescriptor?.url

  const retry = () => {
    void statusesQuery.refetch()
    void organizationQuery.refetch()
    void teamsQuery.refetch()
    void providersQuery.refetch()
  }
  const signOut = () => void logout().then((outcome) =>
    navigate(outcome === 'switched' ? '/channels' : '/login', { replace: true }))
  return { me, writesToClients, activeStatus, hasLoadError, retry, signOut,
    organizationName, teamName, providerName, providerUrl }
}

export const SettingsProfilePage = () => {
  const { t } = useTranslation('settings')
  const profile = useSettingsProfile()
  if (!profile) {
    return (
      <SettingsPanel eyebrow={t('security.yourSettings')} pending title={t('profile.title')}>
        {null}
      </SettingsPanel>
    )
  }

  const { me, writesToClients, activeStatus, hasLoadError, retry, signOut,
    organizationName, teamName, providerName, providerUrl } = profile
  return (
    <SettingsPanel
      eyebrow={t('security.yourSettings')}
      title={t('profile.title')}
    >
      {hasLoadError && (
        <Notice className="mb-4" role="alert" tone="danger">
          {t('profile.loadFailed')}{' '}
          <button
            className="underline"
            onClick={retry}
            type="button"
          >
            {t('common.retry')}
          </button>
        </Notice>
      )}

      <div className="settings-content-stack">
        <AvatarPanel />
        {/* What people see beside the name comes straight after the picture. */}
        <StatusesSection />
        {/* How the person stands out among others and what agents call them. */}
        <PersonSettingsSection />
        <SettingsGroup title={t('profile.detailsGroup')}>
          <SettingsRow description={activeStatus?.label ?? me.user.email} title={userDisplayLabel(me.user.displayName)}>
            {activeStatus?.emoji ? <span aria-label={activeStatus.label}>{activeStatus.emoji}</span> : null}
          </SettingsRow>
          <SettingsRow layout="compact-action" title={t('profile.organisation')}>{organizationName}</SettingsRow>
          <SettingsRow layout="compact-action" title={t('profile.team')}>{teamName}</SettingsRow>
          <SettingsRow description={providerUrl} layout="compact-action" title={t('profile.provider')}>{providerName}</SettingsRow>
          <SettingsRow layout="compact-action" title={t('profile.session')}>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={signOut}
              type="button"
            >
              {t('profile.signOut')}
            </button>
          </SettingsRow>
        </SettingsGroup>
        {me.context.standing !== 'guest' ? <TelephoneProfileSection /> : null}
        {/* The company signature's questions, only once admins defined some. */}
        {writesToClients ? <MySignatureDetails /> : null}
        {/* Notifications are part of this page, each group under its own
            heading, rather than a page to open from here. */}
        <NotificationsSection />
        <ProductUsagePanel />
      </div>
    </SettingsPanel>
  )
}
