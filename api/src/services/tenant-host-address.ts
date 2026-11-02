/**
 * Where a team lives, for the person asking.
 *
 * `<team>.<org>.<base>` always reaches a team. `<org>.<base>` reaches one too
 * when it is the only team that person belongs to in the organisation: an
 * organisation with a single team is entered by its own name, and the
 * directory of teams appears only for somebody with more than one to choose
 * between (docs/standards/team-hosts.md, "An organisation's address").
 *
 * "Only team" is counted from the person's own directory, never from the
 * organisation. UOA does not say how many teams an organisation has, and must
 * not: the label is guessable, and a tenant's internal structure is not
 * public. For an organisation that really has one team the two counts are the
 * same number.
 */

type DirectoryTeam = { organizationId: string; teamId: string }

/** The one team this directory holds inside an organisation, or null for none or several. */
export const soleTeamInOrganisation = (
  entries: readonly DirectoryTeam[],
  externalOrgId: string,
): { externalOrgId: string; externalTeamId: string } | null => {
  const inOrganisation = entries.filter((entry) => entry.organizationId === externalOrgId)
  const [only] = inOrganisation
  return inOrganisation.length === 1 && only
    ? { externalOrgId: only.organizationId, externalTeamId: only.teamId }
    : null
}

/** Whether a team is the only one its holder has in that team's organisation. */
export const isSoleTeamInItsOrganisation = (
  entries: readonly DirectoryTeam[],
  externalTeamId: string,
): boolean => {
  const entry = entries.find((candidate) => candidate.teamId === externalTeamId)
  if (!entry) return false
  return soleTeamInOrganisation(entries, entry.organizationId)?.externalTeamId === externalTeamId
}

/** A team's origin: the organisation's own address when it is the person's only team there. */
export const tenantTeamOrigin = ({
  baseDomain,
  orgSlug,
  soleInOrganisation,
  teamSlug,
}: {
  baseDomain: string
  orgSlug: string
  soleInOrganisation: boolean
  teamSlug: string
}): string =>
  soleInOrganisation
    ? `https://${orgSlug}.${baseDomain}`
    : `https://${teamSlug}.${orgSlug}.${baseDomain}`

/**
 * The path form: `<org>.<base>/<team>`, which replaces the hostname form above
 * (docs/plans/2026-10-06-team-paths.md). Both are answered while the move is in
 * flight; the hostname form goes when the admin has stopped asking for it.
 *
 * A certificate wildcard covers one label, so a team that is a hostname needs
 * a certificate of its own and a team that is a path segment needs none. On an
 * organisation's address the first segment is always the team, which is why a
 * team called `projects` cannot collide with the Projects screen.
 */

/**
 * Team slugs that cannot be a first path segment, because the admin's own
 * static server answers there before the app is asked: `assets` (the bundle),
 * `healthz`, `licenses`, and `api` (the dev proxy). Every other static file
 * has a dot in its name, which a slug cannot contain — keep it that way, or
 * add the new name here.
 *
 * Such a team has no path address. Browser entry must report the unavailable
 * address until the UOA-owned team slug changes; it cannot open another team.
 */
const UNADDRESSABLE_TEAM_SLUGS: ReadonlySet<string> = new Set([
  'api',
  'assets',
  'admin-assets',
  'healthz',
  'licenses',
])

export const isPathAddressableTeamSlug = (teamSlug: string): boolean =>
  !UNADDRESSABLE_TEAM_SLUGS.has(teamSlug)

/**
 * A team's address in path form, or null for a slug that cannot be a segment.
 *
 * The same for everybody and for the life of the team: it does not depend on
 * how many teams the reader has in the organisation, so it does not change
 * when the organisation gains a second one.
 */
export const tenantTeamPathUrl = ({
  baseDomain,
  orgSlug,
  teamSlug,
}: {
  baseDomain: string
  orgSlug: string
  teamSlug: string
}): string | null =>
  isPathAddressableTeamSlug(teamSlug) ? `https://${orgSlug}.${baseDomain}/${teamSlug}` : null
