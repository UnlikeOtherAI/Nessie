import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../components/primitives/Button'
import { Notice } from '../../components/primitives/Notice'
import { Skeleton } from '../../components/primitives/Skeleton'
import { OrganizationWideMarker } from '../../components/shared/OrganizationWideMarker'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const MembersRosterPanel = lazyDoorway(() =>
  import('../../components/features/settings/MembersRosterPanel').then((m) => m.MembersRosterPanel))
const LocalPeopleRoster = lazyDoorway(() => import('./LocalPeopleRoster').then((m) => m.LocalPeopleRoster))

/**
 * Admin › People: the people in the team the viewer is working in, on one
 * page for everybody. There is no choice of whose roster to show — another
 * team's is reached by switching team. Whoever administers the organisation
 * also gets its whole roster, as one more tab of the same page.
 *
 * Which roster renders follows the organisation's binding, never the session:
 * a bound organisation's is the sign-in provider's (`MembersRosterPanel`), an
 * unbound install's is its own rows (`LocalPeopleRoster`). Both read the
 * people model (`GET /api/v1/identity/people`).
 */
export function usePeoplePage() {
  const { t } = useTranslation('operations')
  const { t: common } = useTranslation('common')
  const { t: settingsT } = useTranslation('settings')
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const organization = useCurrentOrganization()
  const teams = useTeams()
  const teamId = me?.context.teamId ?? null
  const settled = organization.isFetched && (teamId === null || teams.isFetched)
  // `nameManagedExternally` is the organisation's binding to the provider
  // (`externalOrgId`), which is what decides whose roster this is.
  const bound = organization.data?.nameManagedExternally === true
  // The organisation's roster is the provider's to the administration
  // standing, and a local install's to its owner or admin.
  const organisation = bound ? organization.data?.administration.status === 'allowed' : isOrganizationAdmin
  const record = teams.data?.find((row) => row.id === teamId)
  // An organisation-wide team's members are everyone in the organisation, and
  // its owners and admins are the organisation's: it has no roster of its own.
  const team = record && !record.organizationWide ? { id: record.id, name: record.name } : undefined

  return { t, settingsT, me, organization, teams, teamId, settled, bound, organisation, record, team }
}

export const PeoplePage = () => {
  const { t, settingsT, me, organization, teams, teamId, settled, bound, organisation, record, team } = usePeoplePage()
  const host: SettingsTabHostProps = { eyebrow: t('adminPages.organisation'), title: t('adminPages.people') }

  if (!me) return null

  const failed = organization.isError ? organization : teamId !== null && teams.isError ? teams : null
  if (!settled || failed) {
    return (
      <SettingsPanel eyebrow={t('adminPages.organisation')} host={host} pending={!settled} title={t('adminPages.people')}>
        {settled && failed ? (
          <Notice tone="danger" role="alert" className="flex flex-wrap items-center justify-between gap-3">
            {settingsT(organization.isError ? 'organization.accessLoadFailed' : 'organization.teamsLoadFailed')}
            <Button disabled={failed.isFetching} onClick={() => void failed.refetch()}>
              {common('retry')}
            </Button>
          </Notice>
        ) : null}
      </SettingsPanel>
    )
  }

  if (!team && !organisation) {
    return (
      <SettingsPanel eyebrow={t('adminPages.organisation')} host={host} title={t('adminPages.people')}>
        {record?.organizationWide ? (
          <div className="grid gap-2" data-testid="organization-wide-people">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-[color:var(--tx)]">{record.name}</span>
              <OrganizationWideMarker />
            </div>
            <p className="text-sm text-[color:var(--tx2)]">
              {t('adminPages.organizationWidePeople', {
                organization: organization.data?.name ?? t('adminPages.organisation'),
              })}
            </p>
          </div>
        ) : (
          <div className="text-sm text-[color:var(--tx2)]">{t('adminPages.peopleRefusal')}</div>
        )}
      </SettingsPanel>
    )
  }

  // One roster per team: switching team starts its strip and dialogs afresh.
  const key = team?.id ?? 'organisation'
  return (
    <Suspense fallback={<Skeleton className="p-6" variant="list" />}>
      {bound
        ? <MembersRosterPanel host={host} key={key} organisation={organisation} {...(team ? { team } : {})} />
        : <LocalPeopleRoster host={host} key={key} organisation={organisation} {...(team ? { team } : {})} />}
    </Suspense>
  )
}
