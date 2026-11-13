import { Skeleton } from '../../components/primitives/Skeleton'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useCurrentOrganization } from '../../facades/organization/hooks'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'

/**
 * One client gate for the organisation's administration pages. Its API
 * counterpart always rechecks before a protected read or write; this only keeps
 * denied viewers from issuing the roster queries in the first place.
 *
 * A gated screen keeps its header while it waits or refuses — the host's name,
 * tab strip and Back when it is one tab of a larger screen — so the page never
 * loses its title or its way out to a refusal.
 */
export const OrganizationAdministrationGate = ({
  children,
  host,
}: {
  children: ReactNode
  host?: SettingsTabHostProps
}) => {
  const { t } = useTranslation('settings')
  const organization = useCurrentOrganization()
  const status = organization.data?.administration.status

  if (organization.isLoading) {
    return (
      <SettingsPanel eyebrow={t('organization.organisation')} host={host} pending title={t('organization.organisation')}>
        <Skeleton label={t('organization.checkingAccess')} variant="detail" />
      </SettingsPanel>
    )
  }

  if (organization.isError) {
    return (
      <SettingsPanel eyebrow={t('organization.organisation')} host={host} title={t('organization.unavailable')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('organization.accessLoadFailed')}
        </p>
      </SettingsPanel>
    )
  }

  if (status === 'unavailable') {
    return (
      <SettingsPanel eyebrow={t('organization.organisation')} host={host} title={t('organization.unavailable')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('organization.accessCheckFailed')}
        </p>
      </SettingsPanel>
    )
  }

  if (status !== 'allowed') {
    return (
      <SettingsPanel eyebrow={t('organization.organisation')} host={host} title={t('organization.organisation')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('organization.adminOnlyPage')}
        </p>
      </SettingsPanel>
    )
  }

  return <>{children}</>
}
