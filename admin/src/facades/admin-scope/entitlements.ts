import type { OrganizationAdministrationStatus } from '../organization/hooks'
import i18n from '../../i18n/i18n'
import {
  ORGANISATION_SCOPE,
  teamScopeValue,
  type AdminScopeOption,
} from '../../lib/admin-scope'
import type { TeamRecord } from '../../lib/api-client'

/**
 * Which scopes People offers a viewer, decided by the API gate each scope's
 * reads and writes carry — never by the team the session happens to be in. A
 * scope the viewer could use with more standing is listed disabled with the
 * reason.
 *
 * These are render gates only: every route re-resolves the caller's live role.
 */

type ScopeTeam = Pick<TeamRecord, 'id' | 'name' | 'viewerIsMember'>

const scopeCopy = (key: string, fallback: string): string =>
  i18n.isInitialized ? i18n.t(`adminScope.${key}`, { ns: 'settings' }) : fallback

const organisationOption = (unavailableReason?: string): AdminScopeOption => ({
  label: 'Organisation',
  value: ORGANISATION_SCOPE,
  ...(unavailableReason ? { unavailableReason } : {}),
})

const teamOptions = (
  teams: readonly ScopeTeam[],
  unavailableReason?: string,
): AdminScopeOption[] =>
  teams.map((team) => ({
    label: team.name,
    value: teamScopeValue(team.id),
    ...(unavailableReason ? { unavailableReason } : {}),
  }))

type PeopleViewer = {
  administration: OrganizationAdministrationStatus | undefined
  /** The organisation is bound to the sign-in provider, whose roster People reads. */
  bound: boolean
  /** An owner or admin of the organisation by local role. */
  isOrganizationAdmin: boolean
}

/** UOA governs its roster; unbound installations use the owner-or-admin management gate. */
const peopleOrganisationReason = (viewer: PeopleViewer): string | undefined => {
  if (!viewer.bound) {
    return viewer.isOrganizationAdmin ? undefined : scopeCopy('ownerLocalPeople', 'Only the organisation owner or admin manages the people on this install.')
  }
  if (viewer.administration === 'allowed') return undefined
  return viewer.administration === 'forbidden'
    ? scopeCopy('adminsPeople', 'Only organisation administrators see everyone in it.')
    : scopeCopy('accessCheckFailed', 'Your organisation access could not be checked. Try again in a moment.')
}

/**
 * Whether every team's roster is the viewer's to read: the organisation's
 * administrators read everybody (`GET /api/people?team=` — the provider's
 * standing on a bound organisation, a local owner or admin on an unbound one).
 */
const readsEveryTeam = (viewer: PeopleViewer): boolean =>
  viewer.bound ? viewer.administration === 'allowed' : viewer.isOrganizationAdmin

/**
 * People. The organisation's roster is answered to the people who manage it
 * (`peopleOrganisationReason`). A team's roster is any team for them, and a
 * team the viewer is in for anybody else — never the team the session happens
 * to be working in, which the address, not the session, decides.
 */
export const peopleScopeOptions = (
  viewer: PeopleViewer,
  teams: readonly ScopeTeam[],
): AdminScopeOption[] => [
  organisationOption(peopleOrganisationReason(viewer)),
  ...teamOptions(readsEveryTeam(viewer) ? teams : teams.filter((team) => team.viewerIsMember)),
]
