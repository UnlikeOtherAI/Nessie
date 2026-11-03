import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { MembersRosterPanel } from '../../components/features/settings/MembersRosterPanel'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { useAdminScope } from '../../components/features/settings/useAdminScope'
import { OrganizationWideMarker } from '../../components/shared/OrganizationWideMarker'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import {
  useCurrentOrganization,
  useOrganizationAdministration,
} from '../../facades/organization/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { OrganizationAdministrationGate } from '../settings/OrganizationAdministrationGate'
import { LocalPeopleRoster } from './LocalPeopleRoster'
import { peopleScopeOptions } from '../../facades/admin-scope/entitlements'

// A different scope is a different roster: its status strip, its page and the
// rule a health alert pointed at mean nothing there, so a scope change clears
// them in the same replace.
const SCOPE_OWNED_PARAMS = ['tab', 'cursor', 'direction', 'page', 'automaticMembershipRule'] as const

/**
 * Admin › People: one roster behind the Organisation pages' scope switch — the
 * organisation, for the people who administer it, and a team: any team for
 * them, the teams they are in for anybody else. Both scopes read the people
 * model (`GET /api/people`), which answers for the team the address names, so
 * a team the viewer is not working in is shown as itself.
 *
 * Which roster renders follows the organisation's binding, never the session:
 * a bound organisation's is the sign-in provider's (`MembersRosterPanel`), an
 * unbound install's is its own rows (`LocalPeopleRoster`).
 */
export const PeoplePage = () => {
  const { t } = useTranslation('operations')
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const organization = useCurrentOrganization()
  const administration = useOrganizationAdministration()
  const teams = useTeams()
  // `nameManagedExternally` is the organisation's binding to the provider
  // (`externalOrgId`), which is what decides whose roster this is.
  const bound = organization.data?.nameManagedExternally === true
  const teamsSettled = teams.isFetched && teams.data !== undefined

  // Whose the organisation's roster is — the provider's roster to the
  // administration standing, the local roster to its owner — and which teams
  // are the viewer's to read, are decided in `scope-entitlements.ts`. The
  // organisation's choice needs only the organisation summary, so its roster
  // starts loading without waiting for the team list, which on a bound
  // organisation is a provider read per team; a team's choice waits for it.
  const options = useMemo(
    () => (organization.isFetched
      ? peopleScopeOptions({ administration, bound, isOrganizationAdmin }, teams.data ?? [])
      : null),
    [administration, bound, isOrganizationAdmin, organization.isFetched, teams.data],
  )
  const { resolution, strip } = useAdminScope({
    ariaLabel: t('adminPages.whosePeople'),
    clears: SCOPE_OWNED_PARAMS,
    complete: teamsSettled,
    failed: teams.isError || organization.isError,
    options,
    // With no scope in the address, somebody who does not administer the
    // organisation lands on the team they are working in, and the address then
    // names it.
    preferredTeamId: me?.context.teamId ?? null,
  })
  const host: SettingsTabHostProps = { eyebrow: t('adminPages.organisation'), tabs: strip, title: t('adminPages.people') }

  if (!me) return null

  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={host}
        refusal={t('adminPages.peopleRefusal')}
        resolution={resolution}
        title={t('adminPages.people')}
      />
    )
  }

  const { option, scope } = resolution
  if (scope.kind === 'organisation') {
    return bound ? (
      <OrganizationAdministrationGate host={host}>
        <MembersRosterPanel host={host} scope="organization" />
      </OrganizationAdministrationGate>
    ) : (
      <LocalPeopleRoster host={host} scope="organization" />
    )
  }

  const team = { id: scope.teamId, name: option.label }
  // An organisation-wide team's members are everyone in the organisation, and
  // its owners and admins are the organisation's: there is no roster of its own
  // to read or manage, so the page says who is in it instead.
  if (teams.data?.find((row) => row.id === team.id)?.organizationWide) {
    return (
      <SettingsPanel eyebrow={t('adminPages.organisation')} host={host} title={t('adminPages.people')}>
        <div className="grid gap-2" data-testid="organization-wide-people">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[color:var(--tx)]">{team.name}</span>
            <OrganizationWideMarker />
          </div>
          <p className="text-sm text-[color:var(--tx2)]">
            {t('adminPages.organizationWidePeople', {
              organization: organization.data?.name ?? t('adminPages.organisation'),
            })}
          </p>
        </div>
      </SettingsPanel>
    )
  }
  return bound ? (
    <MembersRosterPanel
      // One roster per team: switching teams starts its strip and dialogs afresh.
      host={host}
      key={team.id}
      scope="team"
      team={{ ...team, workingTeam: team.id === me.context.teamId }}
    />
  ) : (
    <LocalPeopleRoster host={host} key={team.id} scope="team" team={team} />
  )
}
