import { createUoaSubjectAssertion, type UoaDelegatedIdentitySettings, type UoaSubjectAssertionIdentity }
  from './uoa-delegated-identity.js'
export { AGENT_GRANT_REFERENCE_PREFIX, agentGrantReference, isAgentGrantReference, uoaProofClaims }
  from './uoa-proof-claims.js'
import { requestUoaOrganization, UoaOrgRequestRejectedError, type UoaOrgRequestDeps } from './uoa-org-request.js'

/**
 * UOA agent connection grants: what keeps a program a person connected to Nessie working after
 * that person's sign-in proof has ended, for as long as the program is used
 * (docs/plans/2026-11-22-lasting-mcp-connections.md).
 *
 * A grant's handle is kept in the same encrypted custody as a session proof, marked
 * `agent_grant`, and resolves to `agent_grant:<handle>`. UOA's own references are base64url and
 * never contain `:`, so the two can never be confused. Signers put it in the assertion as
 * `agent_grant` instead of `assurance_ref`; UOA admits that only for token exchange and
 * organisation reads, never where a person must be present.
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
  input: { requestId: string; connectionId: string; resource: string },
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
): Promise<UoaAgentGrantIssued> => {
  const subjectToken = await createUoaSubjectAssertion(settings, identity,
    `${settings.authBaseUrl.replace(/\/$/, '')}/auth/agent-grants`)
  const payload = record(await requestUoaOrganization(settings, '/auth/agent-grants', {
    method: 'POST',
    body: { request_id: input.requestId, connection_id: input.connectionId, product: AGENT_GRANT_PRODUCT,
      resource: input.resource, subject_token: subjectToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt' },
  }, deps))
  const handle = text(payload?.grant_handle)
  if (!handle) throw new UoaOrgRequestRejectedError('[uoa] malformed agent grant answer', 502)
  return { handle, idleExpiresAt: date(payload?.idle_expires_at), expiresAt: date(payload?.expires_at) }
}

/**
 * Recheck a grant and read the person's current organisation role. `touch` only when the
 * connected program itself presented its credential: that alone keeps an unused connection
 * from living forever.
 */
export const renewUoaAgentGrant = async (
  settings: Pick<UoaDelegatedIdentitySettings, 'authBaseUrl' | 'clientSecret' | 'configUrl' | 'sourceDomain'>,
  input: { handle: string; requestId: string; touch: boolean },
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
): Promise<UoaAgentGrantRenewal> => {
  const payload = record(await requestUoaOrganization(settings,
    `/auth/agent-grants/${encodeURIComponent(input.handle)}/renew`,
    { method: 'POST', body: { request_id: input.requestId, touch: input.touch } }, deps))
  const org = record(payload?.org)
  const organizationRole = text(org?.org_role)
  if (!organizationRole) throw new UoaOrgRequestRejectedError('[uoa] malformed agent grant answer', 502)
  const teamRoles = Object.fromEntries(Object.entries(record(org?.team_roles) ?? {})
    .flatMap(([teamId, role]) => text(role) ? [[teamId, role as string]] : []))
  const teamIds = Array.isArray(org?.teams) ? org.teams.flatMap((team) => text(team) ? [team as string] : []) : []
  return { idleExpiresAt: date(payload?.idle_expires_at), expiresAt: date(payload?.expires_at),
    organizationRole, teamRoles, teamIds }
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
