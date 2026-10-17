import {
  orgPath,
  requireSettings,
  rosterRequest,
  teamPath,
  UoaRosterUnavailableError,
  type UoaSessionIdentity,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-request.js'
import { withUoaRosterSubjectAssertion } from './uoa-org-roster.js'
import { withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'

/** Read the hierarchy label from UOA for a backend-owned organization display. */
export const readUoaOrganizationName = async (
  externalOrgId: string,
  deps: UoaRosterDeps = {},
): Promise<string> => {
  const payload = await rosterRequest(
    requireSettings(),
    orgPath({ externalOrgId }),
    { method: 'GET' },
    deps,
  )
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null
  const id = typeof record?.id === 'string' ? record.id : null
  const name = typeof record?.name === 'string' ? record.name.trim() : ''
  if (id !== externalOrgId || name.length === 0) {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid organization profile.')
  }
  return name
}

/** Read an organization label under the signed-in subject's live org authority. */
export const readUoaOrganizationNameForSubject = async (
  externalOrgId: string,
  identity: UoaSessionIdentity,
  deps: UoaRosterDeps = {},
): Promise<string> => {
  const payload = await rosterRequest(
    requireSettings(),
    orgPath({ externalOrgId }),
    { method: 'GET' },
    withUoaOrgRosterSubjectAssertion(externalOrgId, identity, deps),
  )
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null
  const id = typeof record?.id === 'string' ? record.id : null
  const name = typeof record?.name === 'string' ? record.name.trim() : ''
  if (id !== externalOrgId || name.length === 0) {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid organization profile.')
  }
  return name
}

/** Read a team's current hierarchy label as the signed-in UOA subject. */
export const readUoaTeamName = async (
  team: UoaRosterTeam,
  identity: UoaSessionIdentity,
  deps: UoaRosterDeps = {},
): Promise<string | null> => {
  const payload = await rosterRequest(
    requireSettings(),
    teamPath(team),
    { method: 'GET' },
    withUoaRosterSubjectAssertion(team, identity, deps),
  )
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null
  if (record?.id !== team.externalTeamId) {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid team profile.')
  }
  if (record.name !== undefined && record.name !== null && typeof record.name !== 'string') {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid team profile.')
  }
  if (record.name === undefined || record.name === null) return null
  const name = record.name.trim()
  if (name.length === 0) {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid team profile.')
  }
  return name
}

/**
 * Rename the organisation through UOA. Its name is not copied into Nessie's
 * durable organization profile; readers resolve the current label from UOA.
 *
 * Authorization is UOA's: `PUT /org/organisations/:orgId` requires the
 * `organisation.manage` capability at ORG scope (owner/admin under the default
 * grant table), re-resolved from live membership behind the caller's
 * short-lived subject assertion. Nessie's own owner/admin gate stays the local
 * entitlement check before the mutation is sent upstream.
 */
export const renameUoaOrganization = async (
  team: UoaRosterTeam,
  name: string,
  deps: UoaRosterDeps = {},
): Promise<string> => {
  const payload = await rosterRequest(
    requireSettings(),
    orgPath(team),
    { method: 'PUT', body: { name } },
    deps,
  )
  // UOA's normalized response is the immediate result; it is not persisted
  // into Nessie's organization profile.
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null
  const stored = typeof record?.name === 'string' ? record.name.trim() : ''
  return stored.length > 0 ? stored : name
}

/**
 * Rename the team through UOA. Its name is not copied into Nessie's durable
 * team profile; readers resolve the current label from UOA.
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
