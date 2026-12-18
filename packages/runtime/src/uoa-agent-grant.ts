import { createUoaSubjectAssertion, type UoaDelegatedIdentitySettings, type UoaSubjectAssertionIdentity }
  from './uoa-delegated-identity.js'
export { AGENT_GRANT_REFERENCE_PREFIX, agentGrantReference, isAgentGrantReference, uoaProofClaims }
  from './uoa-proof-claims.js'
import { requestUoaOrganization, UoaOrgRequestRejectedError, type UoaOrgRequestDeps } from './uoa-org-request.js'
import { splitUoaTeamsByRole, UOA_GUEST_ROLE } from '@nessie/schemas'

/**
 * UOA agent connection grants: what keeps a program a person connected to Nessie working after
 * that person's sign-in proof has ended, for as long as the program is used
 * (docs/plans/2026-11-22-lasting-mcp-connections.md).
 *
 * A grant's handle is kept in the same encrypted custody as a session proof, marked
 * `agent_grant`, and resolves to `agent_grant:<handle>`. UOA's own references are base64url and
 * never contain `:`, so the two can never be confused. Signers put it in the assertion as
 * `agent_grant` instead of `assurance_ref`; UOA admits that only for token exchange and
 * organisation reads, plus the exact team avatar PUT if that grant has explicit consent.
 */

export const AGENT_GRANT_PRODUCT = 'nessie'

/** The resource a Nessie grant is issued for: this deployment's MCP endpoint. */
export const agentGrantResource = (apiPublicOrigin: string): string =>
  `${new URL(apiPublicOrigin).origin}/mcp`

export type UoaAgentGrantIssued = { handle: string; idleExpiresAt: Date; expiresAt: Date }
export type UoaAgentGrantRenewal = {
  idleExpiresAt: Date
  expiresAt: Date
  organizationRole: string
  teamRoles: Record<string, string>
  teams?: { organizationId: string; teamId: string; name: string }[]
  teamIds: string[]
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const date = (value: unknown): Date => {
  const parsed = new Date(text(value) ?? '')
  if (Number.isNaN(parsed.getTime())) throw new UoaOrgRequestRejectedError('[uoa] malformed agent grant answer', 502)
  return parsed
}

/**
 * Issue (or, for the same `requestId`, recover) one grant from the approver's live session proof
 * for that exact team. `identity` must name the session custody, not a grant.
 */
export const issueUoaAgentGrant = async (
  settings: UoaDelegatedIdentitySettings,
  identity: UoaSubjectAssertionIdentity,
  input: { requestId: string; connectionId: string; resource: string; allTeams?: boolean; teamAvatarUpload?: boolean },
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
): Promise<UoaAgentGrantIssued> => {
  if (input.teamAvatarUpload && input.allTeams) {
    throw new UoaOrgRequestRejectedError('[uoa] team avatar consent requires an exact team', 400)
  }
  const subjectToken = await createUoaSubjectAssertion(settings, identity,
    `${settings.authBaseUrl.replace(/\/$/, '')}/auth/agent-grants`)
  const payload = record(await requestUoaOrganization(settings, '/auth/agent-grants', {
    method: 'POST',
    body: { ...(input.teamAvatarUpload ? { all_teams: false, team_avatar_upload: true }
      : input.allTeams ? { all_teams: true } : {}), request_id: input.requestId,
      connection_id: input.connectionId, product: AGENT_GRANT_PRODUCT,
      resource: input.resource, subject_token: subjectToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt' },
  }, deps))
  const handle = text(payload?.grant_handle)
  if (!handle || (input.allTeams && payload?.all_teams !== true)) throw new UoaOrgRequestRejectedError('[uoa] malformed agent grant answer', 502)
  if (input.teamAvatarUpload && (payload?.team_avatar_upload !== true || payload?.all_teams === true)) {
    throw new UoaOrgRequestRejectedError('[uoa] team avatar upload consent was not confirmed', 403)
  }
  return { handle, idleExpiresAt: date(payload?.idle_expires_at), expiresAt: date(payload?.expires_at) }
}

/**
 * Recheck a grant and read the person's current organisation role. `touch` only when the
 * connected program itself presented its credential: that alone keeps an unused connection
 * from living forever.
 */
export const renewUoaAgentGrant = async (
  settings: Pick<UoaDelegatedIdentitySettings, 'authBaseUrl' | 'clientSecret' | 'configUrl' | 'sourceDomain'>,
  input: { handle: string; requestId: string; touch: boolean; connectionOnly?: boolean;
    listTeams?: boolean; target?: { organizationId: string; teamId: string } },
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
): Promise<UoaAgentGrantRenewal> => {
  const payload = record(await requestUoaOrganization(settings,
    `/auth/agent-grants/${encodeURIComponent(input.handle)}/renew`,
    { method: 'POST', body: {
      request_id: input.requestId, touch: input.touch,
      ...(input.connectionOnly ? { connection_only: true } : {}),
      ...(input.listTeams ? { list_teams: true } : {}),
      ...(input.target ? { target: { org_id: input.target.organizationId, team_id: input.target.teamId } } : {}),
    } }, deps))
  const org = record(payload?.org)
  const organizationRole = text(org?.org_role)
  if (!organizationRole && !input.listTeams && !input.connectionOnly) throw new UoaOrgRequestRejectedError('[uoa] malformed agent grant answer', 502)
  const listedRoles = Object.fromEntries(Object.entries(record(org?.team_roles) ?? {})
    .flatMap(([teamId, role]) => text(role) ? [[teamId, role as string]] : []))
  const listedTeams = Array.isArray(org?.teams) ? org.teams.flatMap((team) => text(team) ? [team as string] : []) : []
  // A team whose role this deployment does not model counts for nothing. A
  // guest's team is listed as one: Nessie admits it on their own set-up
  // (docs/standards/project-guests.md).
  const { memberTeamIds, memberTeamRoles, guestTeamIds } = splitUoaTeamsByRole(listedTeams, listedRoles)
  const teamIds = [...memberTeamIds, ...guestTeamIds]
  const teamRoles = { ...memberTeamRoles, ...Object.fromEntries(guestTeamIds.map(id => [id, UOA_GUEST_ROLE])) }
  if (input.target && (org?.org_id !== input.target.organizationId || !teamIds.includes(input.target.teamId))) {
    throw new UoaOrgRequestRejectedError('UOA did not admit the target team', 403)
  }
  const teams = Array.isArray(payload?.teams) ? payload.teams.flatMap(entry => {
    const team = record(entry)
    return typeof team?.org_id === 'string' && typeof team.team_id === 'string' && typeof team.name === 'string'
      ? [{ organizationId: team.org_id, teamId: team.team_id, name: team.name }] : []
  }) : undefined
  return { idleExpiresAt: date(payload?.idle_expires_at), expiresAt: date(payload?.expires_at), teams,
    organizationRole: organizationRole ?? '', teamRoles, teamIds }
}

/** Idempotent; UOA needs no current membership to end what Nessie holds. */
export const revokeUoaAgentGrant = async (
  settings: Pick<UoaDelegatedIdentitySettings, 'authBaseUrl' | 'clientSecret' | 'configUrl' | 'sourceDomain'>,
  input: { handle: string; requestId: string },
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
): Promise<void> => {
  await requestUoaOrganization(settings, `/auth/agent-grants/${encodeURIComponent(input.handle)}/revoke`,
    { method: 'POST', body: { request_id: input.requestId } }, deps)
}
