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
