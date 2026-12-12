import type { OrganizationAdministrationStatus } from '../../facades/organization/hooks'
import i18n from '../../i18n/i18n'
import {
  ORGANISATION_SCOPE,
  teamScopedPath,
  teamScopeValue,
  type AdminScopeOption,
} from '../../lib/admin-scope'
import type { TeamRecord } from '../../lib/api-client'

/**
 * Which scopes each scoped Organisation page offers a viewer, decided by the
 * API gate each scope's reads and writes carry — never by the team the
 * session happens to be in. A scope the viewer could use with more standing
 * is listed disabled with the reason; the page renders the switch, and a team
 * page's doorways read the same answer, so a doorway never opens a refusal.
 *
 * These are render gates only: every route re-resolves the caller's live role.
 */

export type ScopeViewer = {
  /** Owner or admin of the organisation — `requireOrgAdmin` on the API. */
  isOrganizationAdmin: boolean
  isOwner: boolean
}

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

/** The choice a team page's doorway opens, for the one team it shows. */
export const teamScopeOption = (
  options: readonly AdminScopeOption[],
  teamId: string,
): AdminScopeOption | undefined =>
  options.find((option) => option.value === teamScopeValue(teamId))

/** A team page's row: the page it opens, or — greyed — who holds that page. */
export type ScopeDoorway = { href: string } | { reason: string }

/** Where a team page's doorway goes for this viewer, or who holds the page it would open. */
export const teamDoorway = (
  options: readonly AdminScopeOption[],
  path: string,
  teamId: string,
): ScopeDoorway => {
  const reason = teamScopeOption(options, teamId)?.unavailableReason
  return reason ? { reason } : { href: teamScopedPath(path, teamId) }
}

/**
 * The own-computers row opens AI models at the team's scope, but the policy
 * there answers only the organisation-administration standing — the sign-in
 * provider's capability on a bound organisation, which owner or admin alone is
 * not. So the row is a doorway only with that standing and otherwise greyed
 * with the reason: never a live row into a refusal. On an unbound local
 * install the server's answer already allows a local owner or admin.
 */
export const ownComputersDoorway = (
  models: ScopeDoorway,
  administration: OrganizationAdministrationStatus | undefined,
): ScopeDoorway => {
  if ('reason' in models || administration === 'allowed') return models
  if (administration === 'forbidden') {
    return { reason: scopeCopy('onlyOrgAdminPolicy', 'Only an organisation administrator sees or sets this policy.') }
  }
  return administration === 'unavailable'
    ? { reason: scopeCopy('accessCheckFailed', 'Your organisation access could not be checked. Try again in a moment.') }
    : { reason: scopeCopy('checkingPolicy', 'Checking who may see this policy…') }
}

/**
 * AI models. The organisation's catalogue answers its owner only
 * (`GET /api/inference/model-catalog` is `requireOwner`, and so is Test); a
 * team's answers any owner or admin, for every team in the organisation
 * (`/api/teams/:teamId/inference/model-catalog` is `requireOrgAdmin`). An
 * admin therefore sees the organisation disabled, with the reason, and works
 * in a team.
 */
export const modelScopeOptions = (
  viewer: ScopeViewer,
  teams: readonly ScopeTeam[],
): AdminScopeOption[] => [
  organisationOption(
    viewer.isOwner ? undefined : scopeCopy('ownerModels', 'Only the organisation owner chooses the organisation’s models.'),
  ),
  ...teamOptions(
    teams,
    viewer.isOrganizationAdmin ? undefined : scopeCopy('adminsTeamModels', 'Only organisation owners and admins narrow a team’s models.'),
  ),
]

/**
 * Keys. Saving or revoking a key above a person's own is the owner's, at the
 * organisation and at every team alike (`canManageSecretScope`).
 */
export const keyScopeOptions = (
  viewer: ScopeViewer,
  teams: readonly ScopeTeam[],
): AdminScopeOption[] => {
  const reason = viewer.isOwner ? undefined : scopeCopy('ownerKeys', 'Only the organisation owner manages keys.')
  return [organisationOption(reason), ...teamOptions(teams, reason)]
}

/**
 * Company connections. A team's shared mailboxes are managed by any owner or
 * admin (`MANAGER_ROLES` in the mailbox routes), and the lock list at the
 * organisation is read by anyone; the company and team cloud browser accounts
 * are the owner's to connect, which their panel says in place.
 */
export const connectionScopeOptions = (
  viewer: ScopeViewer,
  teams: readonly ScopeTeam[],
): AdminScopeOption[] => {
  const reason = viewer.isOrganizationAdmin
    ? undefined
    : scopeCopy('adminsConnections', 'Only organisation owners and admins manage company connections.')
  return [organisationOption(reason), ...teamOptions(teams, reason)]
}

type PeopleViewer = {
  administration: OrganizationAdministrationStatus | undefined
  /** The organisation is bound to the sign-in provider, whose roster People reads. */
  bound: boolean
  /** An owner or admin of the organisation by local role. */
  isOrganizationAdmin: boolean
  isOwner: boolean
}

/**
 * Why the organisation's roster is not the viewer's, or undefined when it is.
 *
 * Two rosters answer to two gates. On a bound organisation People reads the
 * provider's roster, which answers the organisation-administration standing.
 * On an unbound install it reads the local roster, whose management is the
 * owner's alone — every roster write is `requireOwner` — so it is offered to
 * the owner even though the administration standing there also allows a
 * local admin.
 */
const peopleOrganisationReason = (viewer: PeopleViewer): string | undefined => {
  if (!viewer.bound) {
    return viewer.isOwner ? undefined : scopeCopy('ownerLocalPeople', 'Only the organisation owner manages the people on this install.')
  }
  if (viewer.administration === 'allowed') return undefined
  return viewer.administration === 'forbidden'
    ? scopeCopy('adminsPeople', 'Only organisation administrators see everyone in it.')
    : scopeCopy('accessCheckFailed', 'Your organisation access could not be checked. Try again in a moment.')
}

/**
 * Whether every team's roster is the viewer's to read: the organisation's
 * administrators read everybody (`GET /api/v1/identity/people?team=` — the provider's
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
