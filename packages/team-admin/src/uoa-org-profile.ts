import {
  orgPath,
  requireSettings,
  rosterRequest,
  teamPath,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-request.js'

/**
 * The organisation's own profile on UnlikeOtherAI's `/org/*` API.
 *
 * UOA owns the organisation object exactly as it owns the people in it. A
 * bound organisation rename is a write to UOA, and the current name is read
 * live. Its stable local reference never stores a second name or profile.
 *
 * Authorization is UOA's: `PUT /org/organisations/:orgId` requires the
 * `organisation.manage` capability at ORG scope (owner/admin under the default
 * grant table), re-resolved from live membership behind the caller's
 * short-lived original subject assertion. Nessie checks the caller's live
 * organisation administration capability before sending the mutation.
 */
export const renameUoaOrganization = async (
  organization: Pick<UoaRosterTeam, 'externalOrgId'>,
  name: string,
  deps: UoaRosterDeps = {},
): Promise<string> => {
  const payload = await rosterRequest(
    requireSettings(),
    orgPath(organization),
    { method: 'PUT', body: { name } },
    deps,
  )
  // Return UOA's normalized acknowledgement; callers do not persist it locally.
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null
  const stored = typeof record?.name === 'string' ? record.name.trim() : ''
  return stored.length > 0 ? stored : name
}

/**
 * The team's own name on UnlikeOtherAI's `/org/*` API.
 *
 * A team **is** a UOA team (`docs/standards/team-model.md`), so its
 * name is UOA's exactly as the organisation's is. Relaying lets a person
 * rename it from Nessie while the stable local reference retains no profile.
 *
 * Authorization is UOA's: `PUT /org/organisations/:orgId/teams/:teamId`
 * requires the `teams.manage` capability, re-resolved from live membership
 * behind the caller's short-lived subject assertion. Nessie's own owner/admin
 * check stays the local entitlement gate before the mutation is sent upstream.
 */
export const renameUoaTeam = async (
  team: UoaRosterTeam,
  name: string,
  deps: UoaRosterDeps = {},
): Promise<string> => (await updateUoaTeamIdentity(team, { name }, deps)).name ?? name

/**
 * A team's name and its address, both written where they are owned.
 *
 * The address — UOA's `slug` — is the team's DNS label, the left-most part of
 * `<teamSlug>.<orgSlug>.<base>`. It matters that this is the same `PUT` as the
 * rename rather than a second door: UOA validates the label there
 * (`@unlikeotherai/slug` refuses a bad or reserved one with a reason rather
 * than coercing it), checks it is free inside the organisation, and answers
 * with what it stored. A local write, or a direct edit to UOA's database,
 * would skip every one of those.
 *
 * Both fields are optional and only what is supplied is sent: an omitted field
 * leaves UOA's value alone, and sending a slug equal to the current one is a
 * no-op rather than an error.
 */
export const updateUoaTeamIdentity = async (
  team: UoaRosterTeam,
  changes: { name?: string; slug?: string },
  deps: UoaRosterDeps = {},
): Promise<{ name: string | null; slug: string | null }> => {
  const body: Record<string, string> = {}
  if (changes.name !== undefined) body.name = changes.name
  if (changes.slug !== undefined) body.slug = changes.slug
  const payload = await rosterRequest(
    requireSettings(),
    teamPath(team),
    { method: 'PUT', body },
    deps,
  )
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null
  const trimmed = (value: unknown): string | null => {
    const text = typeof value === 'string' ? value.trim() : ''
    return text.length > 0 ? text : null
  }
  // UOA normalizes what it accepted, so its echo is the authority for both.
  return { name: trimmed(record?.name), slug: trimmed(record?.slug) }
}
